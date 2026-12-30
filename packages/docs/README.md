# Developer docs for DeepSeek Harness Web

`@mtmh/docs` serves public developer guides in Chinese at `/docs/`. Type `/docs` in a Web session, choose **开发者文档** and select a result to open it in a new tab.

If the same origin serves a public OpenAPI 3.1 document at `/openapi.json`, you can also search operation names and request paths. Only operations with a URL-safe `operationId` appear in results. Standard DSH Web does not provide this document. Without it, you can still search the guides.

![Searching a sample library API and opening the getBook operation](docs/preview.png)

## Install

Use DSH Web `0.4.1-alpha.1` on Node.js 26. From the root of an mtmh checkout:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/docs pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-docs-0.4.0-rc.2.tgz"
```

Once published, the npm alternative is `dsh plugin --profile web add @mtmh/docs@0.4.0-rc.2`.

Start or restart `dsh web`, then open `/docs/` on the same server.

To remove the command and public pages, run `dsh plugin --profile web remove @mtmh/docs` and restart the profile.
