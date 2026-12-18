# mtmh-docs

`mtmh-docs` serves public GoMTM developer guides at `/docs/`. In a DeepSeek Harness Web session, type `/docs` and select a guide or API operation to open it in a new tab. The popup searches titles, operation names and request paths.

Share a search with `/docs/?q=walletBalanceGet` or link directly to `/docs/api/walletBalanceGet`. The API reference and search use the same origin's live `/openapi.json` contract. If that endpoint is unavailable, the guides remain readable and searchable.

## Install

Use DSH `0.3.0-rc.3` and Node.js 26. From the workspace root, build the archive and install it in the Web profile.

```sh
pnpm install --frozen-lockfile
pnpm --filter mtmh-docs pack --pack-destination "$PWD"
dsh plugin --profile web add "$PWD/mtmh-docs-0.3.0.tgz"
dsh web
```

To remove the command and public pages, run `dsh plugin --profile web remove mtmh-docs` and restart the profile.
