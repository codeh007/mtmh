# GoMTM tasks

Browse your GoMTM tasks in DeepSeek Harness Web. Filter by operation, generation status, or source. Open a task to see generation, settlement, and archive details, open a temporary HTTPS video link, or download an archived video.

## Install in DSH Web

Use DeepSeek Harness `0.2.3-alpha.4` and select the package in a Web profile. To add a release archive to an existing Web profile, run `dsh plugin add /absolute/path/to/mtm-ui-tasks-0.1.0.tgz`. The bundle adds a Tasks sidebar item when the host grants `gomtmSession`.

The GoMTM Web host provides `gomtmSession` for the signed-in account. A standalone DSH Web profile needs its own trusted provider. Import the service type from `mtm-ui-tasks/session`. The provider owns credentials and aborts the grant on revocation or account switch. The panel waits until the provider grants the service and uses it for `GET /api/tasks`, `GET /api/tasks/{id}`, and `GET /api/files/content`.

A host that contributes its own Tasks menu can omit `sidebar: true` on the `harness-resources` row. Import `tasksPanel`, `tasksLabel`, `tasksHref`, and `parseResources` from `mtm-ui-tasks/navigation` to build and validate canonical GoMTM links.
