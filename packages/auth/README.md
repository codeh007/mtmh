# Account access for DeepSeek Harness Web

`@mtmh/auth` adds password sign-in and invitation-only registration to a DSH Web Host. Members set their own passwords. The administrator can invite members, revoke invitations, and disable or re-enable accounts.

![Account management and the invitation form](docs/preview.png)

## Install

Use DSH Web 0.4.x starting at `0.4.0-rc.2` on Node.js 26. In **Plugins → Add plugin**, select the public npm registry, enter `@mtmh/auth`, then install and enable it. Alternatively, run `dsh plugin --profile web add @mtmh/auth`.

To install from an mtmh checkout instead, run these commands from its root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/auth pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-auth-0.1.1.tgz"
```

Restart `dsh web` and open the normal DSH launch URL as the Host owner. While accounts are inactive, open **Settings → Access control** (or `/auth/manage`) to create the first administrator. Once activated, `/auth/login` is the sign-in page.

## Invite members and manage access

1. Open `/auth/manage` as the administrator, enter the member’s email and choose **Create invitation**. Copy the code now; it is shown only once. Send it privately to the intended recipient. The code works once for 24 hours. It does not verify email ownership or recover an existing account.
2. The recipient opens `/auth/login`, chooses **Use an invitation**, and enters the code and a unique password of 12–128 characters. On subsequent visits, sign in with the invited email and password.
3. In `/auth/manage`, **Sign out** ends this login only. **Change password** requires your current password and signs you out on every device. There is no forgotten-password recovery. Disabling an account ends all its logins without deleting data; re-enabling requires a fresh sign-in.

On upgrade, existing administrator accounts keep their identity. Members whose initial passwords were set by an administrator are locked; neither their passwords nor their old sessions grant access. Their emails remain reserved.

On stock DSH, members can browse model and provider catalogs, follow workspaces and list commands. They cannot create or use DSH sessions or approve actions. Private workspaces require a host that provides them; the plugin alone does not create isolation.

## Remove

Remove the plugin with:

```sh
dsh plugin --profile web remove @mtmh/auth
```

On stock DSH, removal restores native access and keeps the account records in the profile. Embedded hosts may prevent removal of the only active authentication provider.
