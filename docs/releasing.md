# Releasing npm packages

Review the archives from `pnpm check` in `.tmp/npm` before merging. On `main`, CI publishes new or changed public package versions. Stable versions use `latest`; prereleases use `next`.

## One-time setup per package

[New names must exist on npm](https://docs.npmjs.com/cli/v12/commands/npm-trust/#prerequisites) before you can configure trusted publishing. For a new name, a maintainer must first publish the reviewed archive with `npm publish <archive.tgz> --access=public --ignore-scripts` (add `--tag=next` for a prerelease).

When the next version is ready, open the package on npm → **Settings → Trusted Publishing → GitHub Actions**. Use your npm account's 2FA to authorize:

- Organization or user: `codeh007`
- Repository: `mtmh`
- Workflow filename: `ci.yml`
- Environment name: `npm-publish` (restricted to the `main` branch on GitHub)
- Allowed action: **`npm publish`**

The [trusted publisher](https://docs.npmjs.com/trusted-publishers/) must publish successfully within 48 hours of creation. If it expires, recreate it. After the first successful OIDC release, select **Require two-factor authentication and disallow tokens** under **Publishing access**.

## Retry

After fixing a publishing error, use **Re-run failed jobs** on the original Actions run to reuse the checked archive. An identical published version is skipped. If the contents differ, investigate the mismatch and use a new version for any correction.
