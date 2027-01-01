# mtmh

Optional plugins for DeepSeek Harness Web 0.4.x starting at `0.4.0-rc.2` on Node.js 26. Install just the ones you need.

Open **Plugins → Add plugin**, select the public npm registry and enter the package name from the guide, for example `@mtmh/profile-export`. Install and enable it. From the CLI, run `dsh plugin --profile web add @mtmh/profile-export` and restart `dsh web`.

| Plugin                                                 | Where to start                                            | Requirements                                                                    |
| ------------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Access control](packages/auth/README.md)              | Open **Settings → Access control** to set up sign-in.     | The current Host owner must create the first administrator.                     |
| [Agent browser](packages/local-browser-use/README.md)  | Ask the agent to open a page and watch **Agent browser**. | Non-root Linux Host with Google Chrome and its sandbox enabled.                 |
| [GitHub Actions runners](packages/gh-runner/README.md) | Open **Runners** to manage a pool of single-job runners.  | Dedicated Linux x64 host, Docker, `flock`, GitHub CLI and a trusted repository. |
| [Linux desktop](packages/local-desktop/README.md)      | Ask the agent to operate a Linux GUI app.                 | Non-root Linux Host, Xvfb, Openbox, D-Bus, AT-SPI and Cua Driver.               |
| [Profile export](packages/profile-export/README.md)    | Open **Settings → Customization export**.                 | Owner-only; may include private settings text.                                  |
| [Remote tunnel](packages/tunnel/README.md)             | Open **Settings → Remote tunnel** on the local computer.  | Host owner, loopback listener and a yuepa8.com account.                         |
| [Team plugin index](packages/plugin-index/README.md)   | Open **Settings → Plugin index** to publish a shortlist.  | Only the publisher needs this plugin. The published index is public.            |

You can still install [`@mtmh/docs`](https://www.npmjs.com/package/@mtmh/docs) from npm to search Chinese developer guides with `/docs`. This checkout no longer includes its source.

To update an npm installation, check for updates in **Plugins**. If the installed name starts with `mtmh-` instead of `@mtmh/`, follow the plugin’s migration instructions first. An update cannot rename a package. If a recent release is missing after installation, check the installed version and retry after pnpm’s minimum release age has elapsed.

To install or update from source, run the packing commands in the plugin’s guide from the root of this checkout with pnpm 11. Install the new archive each time; local archives do not receive registry updates.

Hosts that embed DSH must supply the same services and support the plugin's platform requirements.

[MIT license](LICENSE) except where a package specifies otherwise.
