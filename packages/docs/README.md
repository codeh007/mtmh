# Developer docs for DeepSeek Harness Web

`@mtmh/docs` serves public developer guides in Chinese at `/docs/`. Type `/docs` in a Web session, choose **开发者文档** and select a result to open it in a new tab.

If the same origin serves a public OpenAPI 3.1 document at `/openapi.json`, you can also search operation names and request paths. Only operations with a URL-safe `operationId` appear in results. Standard DSH Web does not provide this document. Without it, you can still search the guides.

![Searching a sample library API and opening the getBook operation](docs/preview.png)

## Install

Use DSH Web 0.4.x starting at `0.4.0-rc.2` on Node.js 26.

If **Plugins** lists `mtmh-docs`, remove it before installing `@mtmh/docs`. The two packages share a profile entry, and updating the old package won't change its name.

In **Plugins → Add plugin**, select the public npm registry, enter `@mtmh/docs`, then install and enable it. Alternatively, use the CLI:

```sh
dsh plugin --profile web add @mtmh/docs
```

To install from an mtmh checkout instead, run these commands from its root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/docs pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-docs-0.4.2.tgz"
```

After a CLI install, start or restart `dsh web`, then open `/docs/` on the same server.

To remove the command and public pages, run `dsh plugin --profile web remove @mtmh/docs` and restart the profile.
