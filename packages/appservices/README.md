# mtmh-appservices

Manage your GoMTM instances in DeepSeek Harness Web. Open `/harness/?panel=appservices` to create an instance, check its status, start or stop it, and edit UTF-8 workspace files up to 8 MiB. Stopping an instance, including an automatic stop after inactivity, erases its workspace.

The panel requires a trusted `gomtmSession` provider. The host keeps credentials, authorizes requests to `/api/appservices/hosts` and `/api/appservices/instances` and its subpaths, and forwards the supplied abort signal. Import `GomtmSession` from `mtmh-appservices/session` for the provider type.

On sign-out or account change, abort the session and dispose its Cordis registration. Provide a fresh session for the next account.

The current source and locally built archive expose `mtmh-appservices/server` explicitly. The published `0.1.5` registry archive predates this entry, so use a local archive until the next release. The plugin registers no endpoints. Your host authorizes requests, validates creation inputs, supplies owner-filtered public records, persists changes, and runs instance and file operations.
