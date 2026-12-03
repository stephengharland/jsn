import { buildProfileCommand } from '../record-profiles.js';
import { buildRerunCommand } from '../helpers.js';
import { aclRoleSummary, changeAclRole, formatAclRole } from '../acl-roles.js';

const roleCommand = (wrap, action) => ({
  command: `${action} <acl> <role>`,
  describe: action === 'add-role'
    ? 'Add a role to an ACL\'s Requires role list; previews without --yes'
    : 'Remove a role from an ACL\'s Requires role list; previews without --yes',
  builder: y => {
    y.strict()
      .positional('acl', { type: 'string', describe: 'The ACL: sys_id, or name with --operation when the name repeats' })
      .positional('role', { type: 'string', describe: 'The role: name or sys_id' })
      .option('operation', { type: 'string', describe: 'The ACL operation (read, write, create, delete ...) when its name matches more than one ACL' })
      .option('yes', { type: 'boolean', default: false, describe: 'Write the change; without it, show the ACL\'s roles and what would change' });
    if (action === 'remove-role') y.option('allow-no-roles', { type: 'boolean', default: false, describe: 'Allow removing the last role, leaving the role check open to every user' });
    return y.epilogue('Writes or deletes the sys_security_acl_role row, reads the ACL\'s roles back, and exits nonzero unless the read-back agrees.\n'
      + 'The row is an application file, so the write needs a capture context like any customization write.');
  },
  handler: wrap(async (argv, app) => {
    app.requireInstance();
    const data = await changeAclRole(app.sdk, { action, acl: argv.acl, role: argv.role, operation: argv.operation, allowNoRoles: argv['allow-no-roles'], yes: argv.yes });
    // The preview already needed the capture context, so the rerun carries it.
    const context = [['--expect-scope', argv.expectScope], ['--expect-update-set', argv.expectUpdateSet]].filter(([, value]) => value).flat();
    if (data.rerun) data.rerun = buildRerunCommand(argv, { rerun: [...data.rerun, ...context] });
    if (data.verified === false) process.exitCode = 1;
    Object.defineProperty(data, '_formatted', { value: formatAclRole(data), enumerable: false });
    app.ok(data, { summary: aclRoleSummary(data) });
  }),
});

export const aclsCmd = wrap => {
  const command = buildProfileCommand('acls', wrap, {
    extraSubcommands: [{ name: 'add-role', description: 'Add a role to an ACL, previewed first' },
      { name: 'remove-role', description: 'Remove a role from an ACL, previewed first' }],
  });
  const baseBuilder = command.builder;
  command.builder = yargs => baseBuilder(yargs).command(roleCommand(wrap, 'add-role')).command(roleCommand(wrap, 'remove-role'));
  return command;
};
