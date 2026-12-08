# mtmh-connections

`mtmh-connections` provides the Connections panel and GitHub connection operations for DeepSeek Harness web hosts. Import `mtmh-connections/client` for the panel and `mtmh-connections/server` for the connection operations and route contract.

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

## Compose the server

The server entry uses Fetch APIs and `node:crypto`. Call `createConnectionsServer` with an owner-scoped `store`, a `readGitHubApp` function, the site's full `callbackUrl`, and a `coordinateRefresh` function. Register the routes using `connectionRoutes` and validate inputs with `connectionSchemas`. The host derives the owner from its authenticated account and parses that ID with `ownerIdSchema`. Set `upstreamHeader` and `userAgent` to preserve a host's existing proxy protocol.

Use an authenticated browser session for `authorize` and `callback`. Store the `ticket` returned by `authorize` in a secure, HTTP-only state cookie with `connectionFlowMaxAgeSeconds` as its lifetime. Return only the authorization `url` to the browser. In `callback`, pass the ticket and browser query to the package. Clear the cookie when the package calls `consumeTicket`. Return `303 See Other` with a `Location` header. The host chooses the Connections detail page on success or the list with a result code on failure.

`store.list` returns up to 51 rows sorted by descending creation time and ID so the server can return 50 and calculate the next cursor. Use an ISO 8601 `created_at` with a timezone and a lowercase UUID `id` that pass `connectionSchemas.listQuery` when combined as a cursor. Use the owner for every lookup or write. Implement `compareAndSwapCredential` as one update conditional on the stored generation. `coordinateRefresh` coalesces concurrent refreshes by owner and connection and calls `refresh` inside that coordination boundary. The host controls instance grants before invoking `proxy` and maps site policy into its OpenAPI projection.

## Mount Connections as a unit

| Host entry                                    | With Connections                                                                                           | Without Connections                                                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Account and admin menus                       | Show the Connections panel to eligible users and the GitHub App setup to administrators.                   | Omit both entries. Keep shared account settings available.                                                                  |
| GitHub App setup and OAuth callback           | Mount the setup and callback routes. Register the callback URL with GitHub.                                | Omit the setup and callback routes. Requests to the old URLs return 404.                                                    |
| OpenAPI, personal access tokens and Code Mode | Publish the mounted operations and their permitted scopes. Offer only the operations each client can call. | Omit Connections operations and scopes from discovery. Keep unrelated token permissions and Code Mode operations available. |
| Instance grants and proxy                     | Mount grant creation and revocation and check the instance grant before proxying.                          | Omit grant writes and the proxy. Preserve existing connection and grant records in storage.                                 |

## Install a release

Install the versioned npm tarball from the repository's GitHub Releases. To pack the current source and install the resulting archive in a host, run `pnpm --filter mtmh-connections pack` in this workspace, then run `pnpm add ./mtmh-connections-0.2.0.tgz` with the archive in the host directory.
