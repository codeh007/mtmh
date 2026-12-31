# Linux desktop for DeepSeek Harness Web

Open **Linux desktop** in a session’s right sidebar to work in XFCE alongside your conversation. The desktop runs wherever the DSH Host runs, including inside a container. It does not show or take over an existing screen.

![A terminal open on the Linux desktop beside the DSH conversation](docs/preview.png)

## Prepare the Host

Use the official DSH Web `0.4.1-alpha.1` on Node.js 26 under a **non-root Linux account**. Desktop apps run with that account’s permissions. The private home directory is temporary, not a security sandbox. Use a dedicated account or container if you need isolation.

Install [KasmVNC 1.5.2](https://github.com/kasmtech/KasmVNC/releases/tag/v1.5.2) including its bundled viewer, XFCE and D-Bus on the Host, not the browser machine. Use the official release: its viewer runs on the same origin as Harness. For example, on Debian 12 amd64, download the matching release package, then run as an administrator:

```sh
sudo apt-get update
sudo apt-get install ./kasmvncserver_debian_bookworm_1.5.2_amd64.deb \
  xfce4 dbus dbus-x11 xauth x11-utils x11-xserver-utils openssl perl \
  procps xfonts-base fonts-dejavu-core xterm
```

The Host needs a writable `/tmp` and the standard Linux `/proc` filesystem. No running display, VNC service, separate login or published VNC port is needed. If you use a reverse proxy, forward WebSocket upgrades as well as HTTP under the same DSH base URL.

## Install

From the root of an mtmh checkout, using pnpm 11 as the Host user:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/local-desktop pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-local-desktop-0.1.0-rc.1.tgz"
```

Once published, the npm alternative is `dsh plugin --profile web add @mtmh/local-desktop@0.1.0-rc.1`. Start or restart `dsh web`. Installing the plugin does not install system packages or start XFCE.

## Use and remove

1. As the Host owner, open a workspace and the right sidebar. In a new tab, select **Linux desktop**, choose a resolution and select **Start and connect**. Click the desktop to send keyboard input. Use the sidebar’s **Fullscreen** button for more space.
2. **Disconnect** or close the tab to leave apps running. All sessions on this Host profile share one desktop. Only one viewer can connect at a time. Choose **Connect** to resume from another session or window. Browser clipboard sync is off. This plugin adds no Agent tools.
3. **Save files outside the desktop’s temporary home directory** (for example, in your workspace). **Stop** closes all desktop apps and deletes that directory. Disabling the plugin or shutting down the Host also ends the desktop. A new start creates a clean desktop.

To remove the plugin, save your work, stop the desktop, run `dsh plugin --profile web remove @mtmh/local-desktop` and restart the Host. This leaves system packages installed.
