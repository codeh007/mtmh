# mtmh-docs

`mtmh-docs` adds public developer docs at `/docs/`. In a DeepSeek Harness Web session, type `/docs` and select a page to open it in a new tab.

If the same origin serves a public OpenAPI 3.1 document at `/openapi.json`, you can also search operation names and request paths. Only operations with an `operationId` that can be used as a page URL appear in results. Without a contract, you can still search the guides.

## Install

With DSH `0.4.0-rc.1`, install a packed copy from the root of an mtmh checkout:

```sh
pnpm install --frozen-lockfile
pnpm --filter mtmh-docs pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-docs-0.4.0-rc.1.tgz"
```

Start or restart `dsh web`, then open `/docs/` on the same server.

To remove the command and public pages, run `dsh plugin --profile web remove mtmh-docs` and restart the profile.
