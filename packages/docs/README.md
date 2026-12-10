# mtmh-docs

`mtmh-docs` adds the GoMTM developer guides and API reference at `/docs/` in a DeepSeek Harness Web profile.

Use DSH `0.2.3-alpha.4` and Node.js 26. From the workspace root, build and install the archive.

```sh
pnpm install --frozen-lockfile
pnpm --filter mtmh-docs pack --pack-destination "$PWD"
dsh plugin --profile web add "$PWD/mtmh-docs-0.1.0.tgz"
dsh --profile web
```

To remove the site, run `dsh plugin --profile web remove mtmh-docs` and restart the profile.

The OpenAPI 3.1 snapshot comes from GoMTM revision `57fd96936e88d42a9d535ffb6e2c91e97c913672`. It matches the current `generateSpecs()` output at revision `308db5de65f15a047b10ea30f63719614c5d7654` and the beta contract at the time of capture. Service links and cURL examples point to `https://beta.yuepa8.com` by default. Set `GOMTM_ORIGIN` when you pack for another deployment that serves the same contract.
