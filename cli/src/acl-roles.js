import { errNotFound, errUsage, errUsageHint } from './errors.js';
import { assertSafeExactMatch } from './helpers.js';
import { isSysId, resolveRecord, unwrapSysId } from './resolve-record.js';

// add-role writes one sys_security_acl_role row (the ACL's Requires role list) and remove-role deletes it.
// A user passes the role check holding any one listed role, and passes it with none listed.
const TABLE = 'sys_security_acl_role';
const ADD = 'add-role';
const raw = value => value && typeof value === 'object' ? String(value.value ?? '') : String(value ?? '');
const shown = value => value && typeof value === 'object' ? String(value.display_value ?? value.value ?? '') : String(value ?? '');
const malformed = (table, detail) => Object.assign(new Error(`Malformed ${table} response: ${detail}`), { code: 'malformed_response' });

// ACL names repeat across operations (incident read, incident write), so a name may need --operation.
async function resolveAcl(sdk, identifier, operation) {
  const query = isSysId(identifier) ? `sys_id=${identifier}` : `name=${identifier}${operation ? `^operation.name=${operation}` : ''}`;
  const rows = await sdk.listStrict('sys_security_acl', new URLSearchParams({ sysparm_query: query,
    sysparm_fields: 'sys_id,name,operation,type', sysparm_limit: '2', sysparm_display_value: 'all' }));
  for (const row of rows) if (!row || typeof row !== 'object' || !unwrapSysId(row)) throw malformed('sys_security_acl', 'a row has no sys_id');
  if (!rows.length) throw errNotFound('ACL', operation ? `${identifier} (${operation})` : identifier);
  if (rows.length > 1) throw errUsageHint(`More than one ACL matches ${identifier}${operation ? ` for ${operation}` : ''}. Nothing was written.`,
    operation ? 'Give the ACL sys_id instead.' : 'Give --operation (read, write, create, delete ...) or the ACL sys_id.');
  const [row] = rows;
  const found = { sys_id: unwrapSysId(row), name: shown(row.name), operation: shown(row.operation), type: shown(row.type) };
  if (isSysId(identifier) ? found.sys_id !== identifier : raw(row.name) !== identifier) throw malformed('sys_security_acl', 'the reply is a different ACL');
  if (operation && found.operation !== operation) throw errUsage(`ACL ${identifier} is the ${found.operation} ACL ${found.name}, not ${operation}. Nothing was written.`);
  return found;
}

async function resolveRole(sdk, identifier) {
  const record = await resolveRecord(sdk, { table: 'sys_user_role', identifier, matchField: 'name', resource: 'Role', fields: ['name'], partial: false });
  const sysId = unwrapSysId(record);
  if (!sysId) throw malformed('sys_user_role', 'the role has no sys_id in the reply');
  return { sys_id: sysId, name: raw(record.name) };
}

// Every role row on the ACL, read before the write and again after it.
async function readLinks(sdk, acl) {
  const rows = await sdk.listStrict(TABLE, new URLSearchParams({ sysparm_query: `sys_security_acl=${acl.sys_id}`,
    sysparm_fields: 'sys_id,sys_security_acl,sys_user_role', sysparm_limit: '100', sysparm_display_value: 'all' }));
  for (const row of rows) {
    if (!row || typeof row !== 'object' || !unwrapSysId(row) || raw(row.sys_security_acl) !== acl.sys_id || !raw(row.sys_user_role)) throw malformed(TABLE, 'a row does not belong to this ACL');
  }
  return rows.map(row => ({ link: unwrapSysId(row), sys_id: raw(row.sys_user_role), name: shown(row.sys_user_role) }));
}

export async function changeAclRole(sdk, { action, acl, role, operation, allowNoRoles = false, yes = false }) {
  // Every identifier is checked before the first request.
  for (const value of [acl, role]) {
    if (typeof value !== 'string' || !value.trim()) throw errUsage(`acls ${action} needs the ACL (name or sys_id) and the role (name or sys_id). Nothing was written.`);
  }
  if (acl.includes('*')) throw errUsageHint(`Wildcard ACL names such as ${acl} cannot be matched exactly. Nothing was written.`, 'Give the ACL sys_id; jsn acls list finds it.');
  for (const value of [acl, role]) assertSafeExactMatch(value);
  if (operation !== undefined) assertSafeExactMatch(operation);
  const adding = action === ADD;
  const target = await resolveAcl(sdk, acl, operation);
  const wanted = await resolveRole(sdk, role);
  const before = await readLinks(sdk, target);
  const matching = before.filter(r => r.sys_id === wanted.sys_id);
  const what = `the ${target.operation} ACL ${target.name}`;
  const show = `jsn acls show ${target.sys_id} lists its roles.`;
  if (adding && matching.length) throw errUsageHint(`${what} already requires ${wanted.name}. Nothing was written.`, show);
  if (!adding && !matching.length) throw errUsageHint(`${what} does not require ${wanted.name}. Nothing was written.`, show);
  const remaining = before.filter(r => r.sys_id !== wanted.sys_id);
  if (!adding && !remaining.length && !allowNoRoles) {
    throw errUsageHint(`${wanted.name} is the last role on ${what}; with no role listed, its role check passes for every user. Nothing was written.`,
      'Add the replacement role first, or pass --allow-no-roles when the ACL\'s condition or script restricts it.');
  }
  const base = { action, acl: target, role: wanted, roles_before: before.map(({ sys_id, name }) => ({ sys_id, name })) };
  if (!yes) return { ...base, dry_run: true, rerun: ['acls', action, acl, role, ...(operation ? ['--operation', operation] : []), ...(allowNoRoles ? ['--allow-no-roles'] : []), '--yes'] };
  if (adding) await sdk.create(TABLE, { sys_security_acl: target.sys_id, sys_user_role: wanted.sys_id });
  else for (const row of matching) await sdk.delete(TABLE, row.link);
  // The read-back decides: a write that returned without error counts only if the rows say so.
  const after = await readLinks(sdk, target);
  const has = after.some(r => r.sys_id === wanted.sys_id);
  return { ...base, dry_run: false, roles_after: after.map(({ sys_id, name }) => ({ sys_id, name })), verified: adding ? has : !has };
}

const names = list => list.length ? list.map(r => r.name || r.sys_id).join(', ') : 'no role';
const describeAcl = acl => `the ${acl.operation} ACL ${acl.name}`;

export function formatAclRole(data) {
  const [a, r] = [describeAcl(data.acl), data.role.name];
  const adding = data.action === ADD;
  if (!data.dry_run) {
    if (data.verified) return `${adding ? `Added ${r} to` : `Removed ${r} from`} ${a}. It now requires ${names(data.roles_after)}.`;
    return `The write ran, but the read-back says ${a} ${adding ? 'still does not require' : 'still requires'} ${r}.`;
  }
  const left = data.roles_before.filter(x => x.sys_id !== data.role.sys_id);
  return [adding ? `Would add ${r} to ${a}.` : `Would remove ${r} from ${a}.`,
    `It requires ${names(data.roles_before)} now; a user needs any one listed role.`,
    ...(!adding && !left.length ? ['With no role listed, its role check would pass for every user.'] : []),
    '', `Run: ${data.rerun}`].join('\n');
}

export function aclRoleSummary(data) {
  const [a, r] = [describeAcl(data.acl), data.role.name];
  const adding = data.action === ADD;
  if (data.dry_run) return `Dry run: would ${adding ? `add ${r} to` : `remove ${r} from`} ${a}; nothing written`;
  if (!data.verified) return `${adding ? 'Adding' : 'Removing'} ${r} ${adding ? 'to' : 'from'} ${a} not confirmed on read-back`;
  return `${adding ? `Added ${r} to` : `Removed ${r} from`} ${a}`;
}
