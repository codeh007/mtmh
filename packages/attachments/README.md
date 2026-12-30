# Attachment history for DeepSeek Harness Web

Open a conversation and choose **Download** under the message where you sent a file. For supported audio and video, use the player to listen, watch or seek without saving a copy first. Files sent before installation work too, provided the host still has the message and its original storage.

![File download links in a Web conversation](docs/preview.png)

## Install

Use DSH Web `0.4.1-alpha.1` on Node.js 26. From the root of this checkout:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/attachments pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-attachments-0.4.0-rc.2.tgz"
```

Start or restart `dsh web`. Once published, the npm alternative is `dsh plugin --profile web add @mtmh/attachments@0.4.0-rc.2`. On mtmharness, install the same version in the plugin manager and approve the installation as the owner.

## Use

- Use the owner connection to download files. A file name or content ID alone does not grant access. If the original storage is offline or has changed, restore it and choose **Retry**. Playback depends on the file format and browser.
- To work with text, try “Use `read_attachment` to summarize notes.txt.” The tool reads UTF-8 text up to 16 KiB from files you sent in the current conversation’s last 128 message nodes. For different files with the same name, specify the eight hex digits following `sha256:` in the file handle. The model receives the text when it uses this tool.
- Uploads and storage stay with the host. The plugin does not turn attachments into workspace paths, send media to the model or provide storage credentials.

To remove the controls and tool, run `dsh plugin --profile web remove @mtmh/attachments` and restart the profile, or remove the plugin in the host’s plugin manager. Removing it does not delete conversations or files.
