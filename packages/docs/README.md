# mtmh-docs

`mtmh-docs` serves public GoMTM developer guides at `/docs/`. In a DeepSeek Harness Web session, type `/docs` and select a guide or API operation to open it in a new tab. The popup searches titles, operation names and request paths.

Share a search with `/docs/?q=walletBalanceGet` or link directly to `/docs/api/walletBalanceGet`. The API reference and search use the same origin's live `/openapi.json` contract. If that endpoint is unavailable, the guides remain readable and searchable.

## Install

With DSH `0.3.0-rc.3` and Node.js 26, install the plugin from npm into your Web profile:

```sh
dsh plugin --profile web add mtmh-docs
```

Start or restart `dsh web`, then open `/docs/` on the same server.

To remove the command and public pages, run `dsh plugin --profile web remove mtmh-docs` and restart the profile.
