import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { aclsCmd } from '../src/commands/acls.js';
import { isMutationCommand } from '../src/mutations.js';
import '../src/command-families.js';
import { makeApp } from './support/app-test-helpers.js';
import { captureCommands, findHandler, wrapHandler } from './support/command-test-helpers.js';

const handler = name => findHandler(captureCommands(aclsCmd(wrapHandler)), name);
const ACL = 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1';
const ACL_WRITE = 'a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2';
const READER = 'b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1';
const WRITER = 'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2';
const acls = [
  { sys_id: ACL, name: 'x_app_case', operation: { value: 'o1', display_value: 'read' }, type: { value: 'record', display_value: 'record' } },
  { sys_id: ACL_WRITE, name: 'x_app_case', operation: { value: 'o2', display_value: 'write' }, type: { value: 'record', display_value: 'record' } },
];
const roles = [{ sys_id: READER, name: 'x_app.reader' }, { sys_id: WRITER, name: 'x_app.writer' }];

// links: [acl, role, sys_id] rows of sys_security_acl_role; dropWrites leaves the table unchanged after a write.
function fakeApp({ links = [[ACL, WRITER, 'l1']], dropWrites = false } = {}) {
  const calls = [];
  const writes = [];
  let rows = links.map(([acl, role, id]) => ({ sys_id: id, sys_security_acl: acl, sys_user_role: role }));
  const app = makeApp({ sdk: {
    list: async (table, params) => {
      calls.push(['list', table, params.get('sysparm_query')]);
      const query = params.get('sysparm_query');
      return table === 'sys_user_role' ? roles.filter(r => query === `name=${r.name}` || query === `sys_id=${r.sys_id}`) : [];
    },
    listStrict: async (table, params) => {
      const query = params.get('sysparm_query');
      calls.push(['listStrict', table, query]);
      if (table === 'sys_security_acl') {
        const [, name, op] = query.match(/^(?:sys_id|name)=([^^]+)(?:\^operation\.name=(.+))?$/) || [];
        return acls.filter(a => (a.sys_id === name || a.name === name) && (!op || a.operation.display_value === op)).slice(0, Number(params.get('sysparm_limit')));
      }
      const [, acl, role] = query.match(/^sys_security_acl=(\w+)(?:\^sys_user_role=(\w+))?/) || [];
      return rows.filter(r => r.sys_security_acl === acl && (!role || r.sys_user_role === role))
        .map(r => ({ ...r, sys_user_role: { value: r.sys_user_role, display_value: roles.find(x => x.sys_id === r.sys_user_role)?.name } }));
    },
    create: async (table, data) => {
      writes.push(['create', table, data]);
      if (!dropWrites) rows.push({ sys_id: 'l9', ...data });
      return { sys_id: 'l9' };
    },
    delete: async (table, id) => {
      writes.push(['delete', table, id]);
      if (!dropWrites) rows = rows.filter(r => r.sys_id !== id);
    },
  } });
  return { app, calls, writes };
}

afterEach(() => { process.exitCode = undefined; });

describe('acls add-role and remove-role', () => {
  it('add-role previews with the current roles and writes nothing, then --yes writes raw sys_ids and reads the row back', async () => {
    const preview = fakeApp();
    await handler('add-role')({ app: preview.app, acl: 'x_app_case', role: 'x_app.reader', operation: 'read', yes: false });
    assert.deepEqual(preview.writes, []);
    const data = preview.app.lastOk.data;
    assert.equal(data.dry_run, true);
    assert.deepEqual(data.roles_before.map(r => r.name), ['x_app.writer']);
    assert.match(data._formatted, /Would add x_app\.reader to the read ACL x_app_case/);
    assert.match(data.rerun, /acls add-role x_app_case x_app\.reader --operation read --yes/);

    const { app, writes } = fakeApp();
    await handler('add-role')({ app, acl: 'x_app_case', role: 'x_app.reader', operation: 'read', yes: true });
    assert.deepEqual(writes, [['create', 'sys_security_acl_role', { sys_security_acl: ACL, sys_user_role: READER }]]);
    assert.equal(app.lastOk.data.verified, true);
    assert.notEqual(process.exitCode, 1);
  });

  it('remove-role refuses to take away the last role unless --allow-no-roles, then deletes the link row', async () => {
    const refused = fakeApp();
    await assert.rejects(handler('remove-role')({ app: refused.app, acl: ACL, role: 'x_app.writer', yes: true }), /last role.*--allow-no-roles/s);
    assert.deepEqual(refused.writes, []);

    const { app, writes } = fakeApp();
    await handler('remove-role')({ app, acl: ACL, role: 'x_app.writer', yes: true, 'allow-no-roles': true });
    assert.deepEqual(writes, [['delete', 'sys_security_acl_role', 'l1']]);
    assert.equal(app.lastOk.data.verified, true);

    const two = fakeApp({ links: [[ACL, WRITER, 'l1'], [ACL, READER, 'l2']] });
    await handler('remove-role')({ app: two.app, acl: ACL, role: 'x_app.reader', yes: true });
    assert.deepEqual(two.writes, [['delete', 'sys_security_acl_role', 'l2']]);
  });

  it('refuses before any write: a role already there or not there, a name matching two ACLs, and an unsafe name before any request', async () => {
    const { app, calls, writes } = fakeApp();
    await assert.rejects(handler('add-role')({ app, acl: ACL, role: 'x_app.writer', yes: true }), /already requires x_app\.writer/);
    await assert.rejects(handler('remove-role')({ app, acl: ACL, role: 'x_app.reader', yes: true }), /does not require x_app\.reader/);
    await assert.rejects(handler('add-role')({ app, acl: 'x_app_case', role: 'x_app.reader', yes: true }), /More than one ACL.*--operation/s);
    await assert.rejects(handler('add-role')({ app, acl: ACL_WRITE, role: 'x_app.reader', operation: 'read', yes: true }), /write ACL x_app_case, not read/);
    await assert.rejects(handler('add-role')({ app, acl: 'incident.*', role: 'x_app.reader', yes: true }), /Wildcard ACL names/);
    assert.deepEqual(writes, []);
    calls.length = 0;
    await assert.rejects(handler('add-role')({ app, acl: 'x_app_case', role: 'x^ORname=admin', yes: true }));
    await assert.rejects(handler('add-role')({ app, acl: ' ', role: 'x_app.reader', yes: true }), /Nothing was written/);
    assert.deepEqual(calls, []);
  });

  it('exits nonzero when the read-back does not show the write', async () => {
    const { app, writes } = fakeApp({ dropWrites: true });
    await handler('add-role')({ app, acl: ACL, role: 'x_app.reader', yes: true });
    assert.equal(writes.length, 1);
    assert.equal(app.lastOk.data.verified, false);
    assert.equal(process.exitCode, 1);
  });

  it('declares both verbs as mutations, so read-only profiles and the capture guard cover them', () => {
    assert.equal(isMutationCommand({ _: ['acls', 'add-role'] }), true);
    assert.equal(isMutationCommand({ _: ['acls', 'remove-role'] }), true);
  });
});
