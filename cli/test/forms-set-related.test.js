import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { formsCmd } from '../src/commands/forms.js';
import { isMutationCommand } from '../src/mutations.js';
import '../src/command-families.js';
import { makeApp } from './support/app-test-helpers.js';
import { captureCommands, findHandler, wrapHandler } from './support/command-test-helpers.js';

const handler = findHandler(captureCommands(formsCmd(wrapHandler)), 'set-related');
const REL = 'c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0';
const tables = [
  { sys_id: 't1', name: 'incident', super_class: 't2' },
  { sys_id: 't2', name: 'task', super_class: '' },
  { sys_id: 't3', name: 'task_sla', super_class: '' },
  { sys_id: 't4', name: 'sys_user_grmember', super_class: '' },
];
const dictionary = [
  { name: 'task_sla', element: 'task', reference: 'task' },
  { name: 'incident', element: 'parent_incident', reference: 'incident' },
  { name: 'sys_user_grmember', element: 'user', reference: 'sys_user' },
];

// container: the incident Default view sys_ui_related_list, or null; entries: its rows; dropWrites leaves the table unchanged.
function fakeApp({ container = 'C1', entries = ['incident.parent_incident', 'task_sla.task'], filter = '', orderBy = '', hide = false, dropWrites = false } = {}) {
  const calls = [];
  const writes = [];
  let rows = entries.map((related_list, position) => ({ sys_id: `e${position}`, list_id: container, related_list, position: String(position), filter: position === 0 ? filter : '', order_by: position === 0 ? orderBy : '' }));
  const app = makeApp({ sdk: {
    listStrict: async (table, params) => {
      const query = params.get('sysparm_query');
      calls.push([table, query]);
      if (table === 'sys_ui_view') return [{ sys_id: 'Default view', name: '', title: 'Default view' }];
      if (table === 'sys_db_object') return tables.filter(t => query === `name=${t.name}` || query === `sys_id=${t.sys_id}`);
      if (table === 'sys_dictionary') {
        const [, names, element] = query.match(/^nameIN([^^]+)\^element=(\w+)$/);
        return dictionary.filter(d => names.split(',').includes(d.name) && d.element === element);
      }
      if (table === 'sys_relationship') return query === `sys_idIN${REL}` ? [{ sys_id: REL, name: 'Sibling incidents', basic_apply_to: 'incident' }] : [];
      if (table === 'sys_ui_related_list') return container && query === 'name=incident^view=Default view^sys_userISEMPTY' ? [{ sys_id: container, sys_scope: 'global' }] : [];
      if (table === 'sys_ui_related_list_entry') return rows.filter(r => query === `list_id=${r.list_id}^ORDERBYposition`).map(({ filter: f, ...r }) => hide ? r : { ...r, filter: f });
      return [];
    },
    create: async (table, body) => {
      writes.push(['create', table, body]);
      const sysId = table === 'sys_ui_related_list' ? 'C2' : `n${writes.length}`;
      if (!dropWrites && table === 'sys_ui_related_list_entry') rows.push({ sys_id: sysId, ...body, position: String(body.position) });
      return { sys_id: sysId };
    },
    delete: async (table, id) => {
      writes.push(['delete', table, id]);
      if (!dropWrites) rows = rows.filter(r => r.sys_id !== id);
    },
  } });
  return { app, calls, writes };
}

afterEach(() => { process.exitCode = undefined; });

describe('forms set-related', () => {
  it('previews before and after and writes nothing, then --yes inserts the new order before deleting the old rows and reads it back', async () => {
    const preview = fakeApp();
    await handler({ app: preview.app, table: 'incident', lists: `task_sla.task,REL:${REL}`, view: 'Default view', yes: false });
    assert.deepEqual(preview.writes, []);
    const data = preview.app.lastOk.data;
    assert.equal(data.dry_run, true);
    assert.deepEqual(data.before, ['incident.parent_incident', 'task_sla.task']);
    assert.deepEqual(data.after, ['task_sla.task', `REL:${REL}`]);
    assert.match(data.rerun, /jsn forms set-related incident --view 'Default view' --lists task_sla\.task,REL:c0c0/);

    const { app, writes } = fakeApp();
    await handler({ app, table: 'incident', lists: `task_sla.task,REL:${REL}`, view: 'Default view', yes: true });
    assert.deepEqual(writes, [
      ['create', 'sys_ui_related_list_entry', { list_id: 'C1', related_list: 'task_sla.task', position: 0 }],
      ['create', 'sys_ui_related_list_entry', { list_id: 'C1', related_list: `REL:${REL}`, position: 1 }],
      ['delete', 'sys_ui_related_list_entry', 'e0'],
      ['delete', 'sys_ui_related_list_entry', 'e1'],
    ]);
    assert.equal(app.lastOk.data.verified, true);
    assert.notEqual(process.exitCode, 1);
  });

  it('creates the view\'s sys_ui_related_list first when the form has none', async () => {
    const { app, writes } = fakeApp({ container: null, entries: [] });
    await handler({ app, table: 'incident', lists: 'incident.parent_incident', view: 'Default view', yes: true });
    assert.match(app.lastOk.data.note ?? '', /no related list layout of its own/);
    assert.deepEqual(writes, [
      ['create', 'sys_ui_related_list', { name: 'incident', view: 'Default view' }],
      ['create', 'sys_ui_related_list_entry', { list_id: 'C2', related_list: 'incident.parent_incident', position: 0 }],
    ]);
    assert.equal(app.lastOk.data.verified, true);
  });

  it('refuses before any write: a list that does not point at the form\'s table, an unknown field or relationship, a repeat, a malformed name, and a filter it would drop', async () => {
    const { app, calls, writes } = fakeApp();
    await assert.rejects(handler({ app, table: 'incident', lists: 'sys_user_grmember.user,task_sla.nosuch,REL:dddddddddddddddddddddddddddddddd', view: 'Default view', yes: true }),
      /sys_user_grmember\.user, task_sla\.nosuch, REL:d{32}.*No related lists were written/s);
    await assert.rejects(handler({ app, table: 'incident', lists: 'task_sla.task,task_sla.task', view: 'Default view', yes: true }), /more than once/);
    for (const options of [{ filter: 'active=true' }, { orderBy: 'number' }, { hide: true }]) {
      const kept = fakeApp(options);
      await assert.rejects(handler({ app: kept.app, table: 'incident', lists: 'task_sla.task', view: 'Default view', yes: true }), /filter or sort order/);
      assert.deepEqual(kept.writes, []);
    }
    assert.deepEqual(writes, []);
    calls.length = 0;
    await assert.rejects(handler({ app, table: 'incident', lists: 'task_sla.task^ORactive=true', view: 'Default view', yes: true }), /not a related list name/);
    assert.deepEqual(calls, []);
  });

  it('exits nonzero when the read-back does not show the new order', async () => {
    const { app } = fakeApp({ dropWrites: true });
    await handler({ app, table: 'incident', lists: 'task_sla.task', view: 'Default view', yes: true });
    assert.equal(app.lastOk.data.verified, false);
    assert.equal(process.exitCode, 1);
  });

  it('is a mutation, so read-only profiles and the capture guard cover it', () => {
    assert.equal(isMutationCommand({ _: ['forms', 'set-related'] }), true);
  });
});
