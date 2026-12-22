# mtmh

First-party DeepSeek Harness plugins for GoMTM.

The [Cloudflare workbench](packages/mtm-cf-host/README.md) runs a Web profile on Workers. Choose the [identity plugin](packages/harness-identity/README.md) for sign-in and separate member workspaces.

[Connections](packages/connections/README.md) (`mtmh-connections`) provides a Cordis client plugin and server operations. Hosts import `mtmh-connections/client` and `mtmh-connections/server`.

[Developer docs](packages/docs/README.md) (`mtmh-docs`) adds the GoMTM guides and API reference to a DSH Web profile.

[Preset author](packages/tool-propose-preset/README.md) (`mtmh-tool-propose-preset`) drafts reusable DSH presets for review without changing your profile.

[MIT license](LICENSE) except where a package specifies otherwise.
