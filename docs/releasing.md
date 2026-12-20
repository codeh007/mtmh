# Releasing npm packages

Package version changes pushed to `main` are checked, packed into immutable GitHub Releases, and submitted to npm's staged-publishing queue. A maintainer reviews each staged version and approves it on npm with 2FA before it becomes public. A successful OIDC stage also gives npm provenance for the package archive.

To stage an existing immutable release manually, dispatch the **CI** workflow on `main` with its release tag, such as `mtmh-docs-v0.3.0`.

## Configure npm Trusted Publishing

Each npm package needs a trusted publisher before its next release can be staged through GitHub Actions. The package must already exist on npm. For each package, create a GitHub Actions trusted publisher with:

- GitHub account: `codeh007`
- Repository: `mtmh`
- Workflow filename: `ci.yml`
- Environment: `npm-stage`
- Permission: allow staged publishing only

The workflow filename is `ci.yml` because it calls the reusable `npm-stage.yml` workflow. The npm-stage job uses GitHub's `npm-stage` environment, restricted to `main`.

Use npm CLI 11.15.0 or later, or open the package's **Settings → Trusted Publishing** on npmjs.com. To configure a package from a terminal:

```sh
npm trust github mtmh-docs --file ci.yml --repository codeh007/mtmh --environment npm-stage --allow-stage-publish
```

Repeat for each package. npm expires a trusted-publisher configuration if it is not used for a successful stage within two days, so configure it when that package has a new release ready. An earlier version staged with an npm token does not validate the OIDC configuration. See [npm's trusted publishing guide](https://docs.npmjs.com/trusted-publishers) for the account settings.

## Review and approve releases

Open **Staged Packages** in npm account settings, inspect the package, version, dist-tag, and checksum, then approve the staged version with 2FA. Approval publishes the package and makes it available from the npm registry.

The OIDC workflow cannot query npm's private staged-package queue. If rerunning a release reports a version conflict, inspect that package and version in **Staged Packages** before retrying or approving it.

After every package's trusted publisher has successfully staged a release, select **Require two-factor authentication and disallow tokens** in that package's **Publishing access** settings. Then remove the unused `NODE_AUTH_TOKEN` GitHub environment secret and revoke its npm token.
