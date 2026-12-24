# mtmh-docs

`mtmh-docs` adds public developer docs at `/docs/`. In a DeepSeek Harness Web session, type `/docs` and select a page to open it in a new tab.

If the same origin serves a public OpenAPI 3.1 document at `/openapi.json`, you can also search operation names and request paths. Without it, the docs remain available, but API results are unavailable.

## Install

With DSH `0.4.0-alpha.1`, install the alpha plugin into your Web profile:

```sh
dsh plugin --profile web add mtmh-docs@0.4.0-alpha.1
```

Start or restart `dsh web`, then open `/docs/` on the same server.

To remove the command and public pages, run `dsh plugin --profile web remove mtmh-docs` and restart the profile.
