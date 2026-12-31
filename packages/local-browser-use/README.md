# Agent browser for DeepSeek Harness Web

`@mtmh/local-browser-use` gives each live Harness Agent an isolated Google Chrome session. The Agent receives explicit tab-scoped browser tools; the right sidebar shows the same page viewport and can temporarily take control of mouse and keyboard input.

![Agent browser showing a live page beside a Harness conversation](docs/preview.png)

## Requirements

Use DSH Web 0.4.x starting at `0.4.0-rc.2` on Node.js 26 under a non-root Linux account. Google Chrome stable must be installed on the Host and support its normal sandbox. The browser runs where the DSH Host runs, not on the operator’s desktop. The browser profile is isolated and temporary; it is not a general security sandbox.

## Install

In **Plugins → Add plugin**, select the public npm registry, enter `@mtmh/local-browser-use`, then install and enable it. Alternatively, run `dsh plugin --profile web add @mtmh/local-browser-use`.

To install from an mtmh checkout instead, run these commands from its root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/local-browser-use pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-local-browser-use-0.1.1.tgz"
```

Restart `dsh web` after installing. Installing the plugin does not launch Chrome. The first `browser_open` call in a live Agent Session launches one headless Chrome instance. A Session keeps its tabs between turns; unloading the Session, stopping the browser, disabling the plugin, or shutting down the Host clears the temporary profile, cookies and unsaved pages.

## Use

Ask the Agent to open an HTTP(S) page. Open the right sidebar and choose **Agent browser** to watch the same tab without changing Agent control. Pin a different tab to inspect it. Closing or collapsing the sidebar only disconnects the viewer.

Select **Take control** when a person must complete a login, CAPTCHA, approval or other sensitive step. While a viewer owns control, Agent browser reads and writes are paused. **Hand back to agent** returns control after queued human input finishes; the Agent must take a fresh snapshot and does not replay stale actions. Disconnecting the controlling viewer leaves the browser paused until a Host owner explicitly reconnects and hands control back.

The plugin exposes these tab-scoped tools: `browser_open`, `browser_tabs`, `browser_snapshot`, `browser_navigate`, `browser_click`, `browser_fill`, `browser_select`, `browser_press`, `browser_scroll`, `browser_wait`, `browser_screenshot`, `browser_close` and `browser_stop`. Enter credentials and payment details manually. The fill tool refuses recognized password, one-time code, file, card number and security code fields. Masking cannot detect every sensitive value. Only use trusted sessions: pages can reach the Host network. Tool results and screenshots may be recorded by Harness according to the active model route; do not place secrets in browser tool arguments.

## Limitations

The first release supports HTTP(S) pages in Chromium/Google Chrome only. It displays the page viewport, not Chrome’s address bar, extensions, system dialogs or an operating-system desktop. A second viewer can observe a session, but only one viewer can control input. The browser does not restore cookies or an unfinished form after Session destruction or a Host restart.

To remove it, stop any running browser, then run `dsh plugin --profile web remove @mtmh/local-browser-use` and restart the Host.

## License

Bundled browser helpers from [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) are copyright (c) 2026 DeepSeek, under the MIT license included with this package.
