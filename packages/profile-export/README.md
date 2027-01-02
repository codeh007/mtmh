# Customization export for DeepSeek Harness Web

Download your plugin choices and settings changes as JSON. Some hosts report all editable plugin switches, including unchanged ones. Controlled settings may contain private text.

![Customization export in DSH Web Settings](docs/preview.png)

## Install

Use DSH Web 0.4.x starting at `0.4.0-rc.2` on Node.js 26. In **Plugins → Add plugin**, select the public npm registry, enter `@mtmh/profile-export`, then install and enable it. Alternatively, run `dsh plugin --profile web add @mtmh/profile-export`.

To install from an mtmh checkout instead, run these commands from its root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/profile-export pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-profile-export-0.1.2.tgz"
```

Restart `dsh web`, then open **Settings → Customization export** and choose **Download customization**. The download is named `mtmharness-customization-v1.json`.

## Data and privacy

The export is a read-only snapshot. It does not restore settings or install plugins. Controlled settings may include private text, so review the downloaded file and store it accordingly. Fields marked as secrets and model provider settings are excluded. Plugin and bundle choices are logical names and enabled states.

Use the owner session. The export endpoint is owner-only and serves the file as an attachment. No export contents are uploaded or written to application logs by this plugin.

To remove the plugin, run `dsh plugin --profile web remove @mtmh/profile-export` and restart the profile.
