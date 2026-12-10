# mtmh-docs

`mtmh-docs` adds the GoMTM developer guides and API reference at `/docs/` in a DeepSeek Harness Web profile.

Use DSH `0.2.3-alpha.4` and Node.js 26. From the workspace root, build and install the archive.

```sh
pnpm install --frozen-lockfile
pnpm --filter mtmh-docs pack --pack-destination "$PWD"
dsh plugin --profile web add "$PWD/mtmh-docs-0.2.0.tgz"
dsh --profile web
```

To remove the site, run `dsh plugin --profile web remove mtmh-docs` and restart the profile.

The guides are built from the checked-in MDX files. The API index and operation pages fetch the current same-origin `/openapi.json` in the browser. The shared operation page shell is `dist/site/api/operation.html`. M2 can copy `dist/site` into the app's docs assets. If its `/docs/api/<operationId>` fallback serves `dist/site/index.html`, `api.js` detects that path and replaces the root guide's main content with the runtime API index or operation mount.

The API contract is not included in this package. The host must expose `/openapi.json` at runtime. The root `/openapi.json` remains the download link used by the guides.
