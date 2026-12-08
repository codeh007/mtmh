# mtmh-connections

`mtmh-connections` provides the Connections panel for DeepSeek Harness alpha.4 web hosts. The package owns the list and detail views, English and Chinese copy, CSS, the `connections` main-panel slot, and the user actions rendered in that slot.

## Supported hosts

The package supports a browser host that provides the tested DeepSeek Harness alpha.4 Cordis, locale, layout, renderer, slots, and UI primitives peers, plus React 19.3.1. The package does not ship a native DSH installation manifest. Compose it through Cordis and pass an owner-scoped `ConnectionsHost`.

The host owns owner-bound queries, visibility, URL and history state, OAuth navigation, and mutation policy. The package never imports a generated Worker client or a host service URL.

## Use the programmatic peer contract

Import the compiled client entry and pass the host as the second plugin argument.

```ts
import * as connections from "mtmh-connections/client";
import type { ConnectionsHost } from "mtmh-connections/client";

const host: ConnectionsHost = createConnectionsHost();
ctx.plugin(connections, host);
```

`ConnectionsHost` supplies the following boundary.

- `panelId` identifies the host's main panel.
- `mount(register)` controls visibility and returns its cleanup function.
- `usePage()` returns `closed`, `denied`, `list`, or `detail` state.
- `useList()`, `useAuthorize()`, `useDetail(id)`, and `useDisconnect(id)` expose typed view state and commands.
- `Link` owns URL and history behavior for the list and detail routes.
- `reopen()` asks the host to reopen its workspace after an access denial.

React Query stays in the host adapter. The package consumes the typed `ReadState` and command results, so stale data can remain visible when a refetch reports an error.

## First-party integration

The first-party gomtmui console supplies the owner-scoped host adapter and composes this package with `ctx.plugin(connections, host)`. The adapter keeps the existing account session, Worker policy, URL routes, OAuth callback handling, and generated SDK options. The package stays independent of those application modules.

## Install a release

Install the versioned npm tarball from GitHub Releases in a compatible host.

```sh
pnpm add https://github.com/codeh007/mtmh/releases/download/mtmh-connections-v0.1.0/mtmh-connections-0.1.0.tgz
```

To pack from source, run `pnpm --filter mtmh-connections pack` from the workspace root.
