# Agent desktop for DeepSeek Harness Web

Ask the agent to run a graphical Linux application, for example: “Use Mousepad on the Linux desktop to write a note. Save it in my workspace and verify the file.” The first observation starts a private display on the Host. No viewer, physical monitor or VNC service is required.

![Agent editing a document in Mousepad with the sidebar in view-only mode](docs/preview.png)

## Prepare the Host

Use DSH Web 0.4.x starting at `0.4.0-rc.2` on Node.js 26 with a dedicated **non-root** Linux account or container with writable `/tmp` and standard `/proc`. Only use trusted full-access sessions. Desktop applications run with the Host user's permissions, **not** in a file sandbox. A private display and temporary home do not isolate applications from other files accessible to that account.

On Debian 13 install the runtime and any GUI apps you need (Mousepad is an example):

```sh
sudo apt-get install xvfb xauth x11-utils openbox dbus-daemon libglib2.0-bin at-spi2-core perl fonts-dejavu-core libxkbcommon0 mousepad
```

Install the `cua-driver` executable from the matching Linux binary archive of [Cua Driver 0.28.0](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.28.0) in `/usr/local/bin`. Check `cua-driver --version` as the Host user. The plugin starts a private MCP process, not a shared daemon. Use a model with image input for screenshots; observations and tool arguments can be stored in the conversation.

Optional live viewing and keyboard input require `sudo apt-get install tigervnc-scraping-server novnc` on the same Host. Use HTTPS or localhost and forward WebSocket upgrades under the DSH base URL. Do not publish a VNC port. Use trusted distribution packages: the noVNC client runs on the Harness origin.

## Install

In **Plugins → Add plugin**, select the public npm registry, enter `@mtmh/local-desktop`, then install and enable it. Alternatively, run `dsh plugin --profile web add @mtmh/local-desktop`.

To install from an mtmh checkout instead, run these commands from its root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/local-desktop pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-local-desktop-0.2.3.tgz"
```

Start or restart `dsh web`. Installation does not launch a desktop.

## Watch or take over

- The `linux_desktop` tool requires **Full access**. One live agent at a time owns the desktop across turns. Other agents cannot read or control it. Apps can be launched by executable path under `/usr/bin` or `/usr/local/bin`, without command-line arguments.
- As Host owner, open **Linux desktop** in the right sidebar to watch. Only one viewer can connect. **Take over** pauses the agent's desktop reads and input after any active operation settles. **Disconnect** does not return control. Select **Return to agent** and ask it to continue if the turn ended. The agent must observe again before acting.
- **Start and connect** starts a separate manual desktop when idle. Stop it before asking an agent to start a task. If the viewer is unavailable, check the optional packages; automated tasks can run without them.
- Save outside the temporary home before stopping. The agent's `stop` action, **Stop**, releasing the owning session runtime, disabling the plugin or shutting down the Host closes the desktop and deletes its temporary home. Closing the viewer alone leaves it running.

To uninstall, stop the desktop, run `dsh plugin --profile web remove @mtmh/local-desktop` and restart the Host. System packages remain installed.
