# mtmh-connections

`mtmh-connections` provides the Connections panel and GitHub connection operations for DeepSeek Harness web hosts.

## Install in DSH Web

With DeepSeek Harness `0.3.0-rc.4`, install the plugin from npm:

```sh
dsh plugin --profile web add mtmh-connections
```

The panel and sidebar entry appear only when the profile provides `gomtmSession` and `/api/modules` admits Connections. The profile's trusted session provider owns credentials and aborts the grant and removes the Cordis service on account change or revocation. Import its type from `mtmh-connections/session`; there is no Tasks dependency.

A host with its own account launcher can omit `sidebar: true` on the bundle row. `mtmh-connections/navigation` exports the canonical `/harness/?panel=connections` link and parser for the launcher and OAuth return URLs. The Worker still owns authorization, OAuth callbacks, and visibility policy.

When upgrading to Connections `0.3.1`, move any Connections overrides in your personal profile, home, or launch configuration from `harness-resources` to `harness-connections`. Qualify those overrides with `name: mtmh-connections`. Keep Tasks overrides on `harness-resources`. Overrides do not migrate automatically.

## Existing programmatic hosts

Install the dependency with `npm install mtmh-connections`.

DSH Web reads the package's `./client` **`default`** export condition for the installable bundle. ESM `import` and TypeScript `types` still select the existing programmatic `ConnectionsHost` contract. An embedded host migrating to the standalone bundle must select the DSH `default` entry and stop registering the legacy adapter; do not load both.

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

## Read connection records without the panel

The standalone helpers now ship with `mtmh-connections`. Replace imports from `mtmh-connections-service/server` with `mtmh-connections/service`:

```ts
import { connectionGet, connectionsList } from "mtmh-connections/service";
```

`connectionsList` accepts up to 51 public records in descending creation time and ID order. `connectionGet` accepts one public record and a GitHub App slug, or `null` when no App is configured. Authenticate the caller and select only that owner's records before calling these helpers. Never pass credentials. The old npm package version remains in the registry, but this workspace no longer publishes it.

## Compose the server

The `mtmh-connections/server` entry uses Fetch APIs and `node:crypto`. Call `createConnectionsServer` with an owner-scoped `store`, a `readGitHubApp` function, the site's full `callbackUrl`, and a `coordinateRefresh` function. Register the routes using `connectionRoutes` and validate inputs with `connectionSchemas`. The host derives the owner from its authenticated account and parses that ID with `ownerIdSchema`. Set `upstreamHeader` and `userAgent` to preserve a host's existing proxy protocol.

Use an authenticated browser session for `authorize` and `callback`. Store the `ticket` returned by `authorize` in a secure, HTTP-only state cookie with `connectionFlowMaxAgeSeconds` as its lifetime. Return only the authorization `url` to the browser. In `callback`, pass the ticket and browser query to the package. Clear the cookie when the package calls `consumeTicket`. Return `303 See Other` with a `Location` header. The host chooses the Connections detail page on success or the list with a result code on failure.

`store.list` returns up to 51 rows sorted by descending creation time and ID so the server can return 50 and calculate the next cursor. Use an ISO 8601 `created_at` with a timezone and a lowercase UUID `id` that pass `connectionSchemas.listQuery` when combined as a cursor. Use the owner for every lookup or write. Implement `compareAndSwapCredential` as one update conditional on the stored generation. `coordinateRefresh` coalesces concurrent refreshes by owner and connection and calls `refresh` inside that coordination boundary. The host controls instance grants before invoking `proxy` and maps site policy into its OpenAPI projection.

## Mount Connections as a unit

| Host entry                                    | With Connections                                                                                           | Without Connections                                                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Account and admin menus                       | Show the Connections panel to eligible users and the GitHub App setup to administrators.                   | Omit both entries. Keep shared account settings available.                                                                  |
| GitHub App setup and OAuth callback           | Mount the setup and callback routes. Register the callback URL with GitHub.                                | Omit the setup and callback routes. Requests to the old URLs return 404.                                                    |
| OpenAPI, personal access tokens and Code Mode | Publish the mounted operations and their permitted scopes. Offer only the operations each client can call. | Omit Connections operations and scopes from discovery. Keep unrelated token permissions and Code Mode operations available. |
| Instance grants and proxy                     | Mount grant creation and revocation and check the instance grant before proxying.                          | Omit grant writes and the proxy. Preserve existing connection and grant records in storage.                                 |
