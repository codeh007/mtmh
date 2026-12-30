# Account access for DeepSeek Harness Web

`@mtmh/auth` adds password sign-in, first administrator setup, and account management to a DSH Web Host. Administrators can add members, disable or re-enable accounts, and reset passwords. Members currently have no per-session role and cannot create or use DSH sessions; their granted capabilities are limited to browsing the model and provider catalog, following workspaces, and listing commands.

![Account management and the form for adding a member](docs/preview.png)

## Install

Use DSH Web `0.4.0-rc.1` on Node.js 26. After publication, run `dsh plugin --profile web add @mtmh/auth@0.1.0-rc.1`. Alternatively, from an mtmh checkout, build and install the packed plugin:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/auth pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-auth-0.1.0-rc.1.tgz"
```

Restart `dsh web` and open the normal DSH launch URL as the Host owner. While accounts are inactive, open **Settings → Access control** (or `/auth/manage`) to create the first administrator. Once activated, `/auth/login` is the sign-in page.

Use a unique password of 12–128 characters. Account changes and password resets take effect immediately; resetting a password ends all sessions for that account.

## Remove

Remove the plugin with:

```sh
dsh plugin --profile web remove @mtmh/auth
```

On stock DSH, removal restores native access and keeps the account records in the profile. Embedded hosts may prevent removal of the only active authentication provider.
