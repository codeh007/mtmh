# mtmh-account

`mtmh-account` adds the account menu, profile and sign-in settings, memory grants, API tokens, and OAuth apps to DeepSeek Harness Web.

To install from this package directory in a GoMTM Web profile running DeepSeek Harness `0.3.0-rc.3`:

```sh
pnpm pack
dsh plugin --profile web add "$PWD/mtmh-account-0.1.5.tgz"
```

The console menu uses the host's `gomtmIdentity`. Registered users also need `gomtmAccountOwner` and `gomtmSession` to open account settings. The host owns authentication and must revoke both grants when the account changes. Token permissions come from the site's public OpenAPI document.

Open **My account** for account and model settings or **Developer** for API tokens and OAuth apps. The menu shows only installed panels available to your account. Selecting a panel keeps the current conversation open. On a workload, account links take you back to the console.
