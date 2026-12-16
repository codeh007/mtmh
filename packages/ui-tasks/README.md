# GoMTM tasks

Browse your GoMTM tasks in DeepSeek Harness Web. Filter by operation, generation status, or source. Open a task to see generation, settlement, and archive details, open a temporary HTTPS video link, or download an archived video.

## Install in DSH Web

Use DeepSeek Harness `0.3.0-rc.3`. Run `pnpm pack` in this package directory, then install the archive with `dsh plugin --profile web add "$PWD/mtm-ui-tasks-0.1.5.tgz"`.

## Host authorization

The GoMTM Web host provides `gomtmSession` for the signed-in account. A standalone DSH Web profile needs its own trusted client provider. Import the `GomtmSession` type from `mtm-ui-tasks/session`. The host owns credentials and authorizes `GET /api/tasks`, `GET /api/tasks/{id}`, and `GET /api/files/content`; Tasks does not mount without the service.

- **Grant:** Create a new `GomtmSession` and `AbortController` for the authorized account. Publish the session with `ctx.provide("gomtmSession", session)` and retain the returned disposer. Forward the supplied request signal to the authorized fetch.
- **Revoke or switch accounts:** Abort the old controller, then call the disposer. Aborting stops old reads and downloads; it does not unregister Cordis slots. Unproviding the service removes the panel and the bundle's sidebar entry.
- **Regrant:** Provide a fresh session and signal after withdrawing the old grant. Do not reuse the aborted signal or update the previous provision in place. Tasks starts with a fresh query cache and can reopen the same bookmark without reusing old account data.

A host that contributes its own Tasks menu can omit `sidebar: true` on the `harness-resources` row. Import `tasksPanel`, `tasksLabel`, `tasksHref`, and `parseResources` from `mtm-ui-tasks/navigation` to build and validate canonical GoMTM links.
