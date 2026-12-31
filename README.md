# mtmh

Optional plugins for DeepSeek Harness Web `0.4.1-alpha.1` on Node.js 26. Install just the ones you need.

| Plugin                                                 | Where to start                                           | Requirements                                                                    |
| ------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Access control](packages/auth/README.md)              | Open **Settings → Access control** to set up sign-in.    | The current Host owner must create the first administrator.                     |
| [Developer docs](packages/docs/README.md)              | Type `/docs` to search public guides in Chinese.         | A public, same-origin OpenAPI 3.1 document adds API search.                     |
| [GitHub Actions runners](packages/gh-runner/README.md) | Open **Runners** to manage a pool of single-job runners. | Dedicated Linux x64 host, Docker, `flock`, GitHub CLI and a trusted repository. |
| [Linux desktop](packages/local-desktop/README.md)      | Open **Linux desktop** in a session’s right sidebar.     | A non-root Linux Host with KasmVNC 1.5.2, XFCE and D-Bus.                       |
| [Profile export](packages/profile-export/README.md)    | Open **Settings → Customization export**.                | Owner-only; may include private settings text.                                  |
| [Remote tunnel](packages/tunnel/README.md)             | Open **Settings → Remote tunnel** on the local computer. | Host owner, loopback listener and a yuepa8.com account.                         |
| [Team plugin index](packages/plugin-index/README.md)   | Open **Settings → Plugin index** to publish a shortlist. | Only the publisher needs this plugin. The published index is public.            |

Each guide includes a screenshot, installation from a local archive, and removal instructions. Run the packing commands from the root of this checkout with pnpm 11. The source subdirectories are not prebuilt plugins. Once published, release candidates use the npm `next` tag, not `latest`; use the exact version in the guide.

Hosts that embed DSH must supply the same services and support the plugin's platform requirements.

[MIT license](LICENSE) except where a package specifies otherwise.
