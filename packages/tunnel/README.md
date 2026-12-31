# Remote tunnel for DeepSeek Harness Web

Connect this computer to your [yuepa8.com account](https://yuepa8.com/__mtm/tunnel) at a dedicated HTTPS address. The plugin makes an outbound connection only after you enable it. You do not need a Cloudflare account or an inbound firewall rule.

![Remote tunnel in DSH Web Settings](docs/preview.png)

## Install

Use DSH Web 0.4.x starting at `0.4.0-rc.2` on Node.js 26. In **Plugins → Add plugin**, select the public npm registry, enter `@mtmh/tunnel`, then install and enable it. Alternatively, run `dsh plugin --profile web add @mtmh/tunnel`.

To install from an mtmh checkout instead, run these commands from its root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/tunnel pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-tunnel-0.1.1.tgz"
```

## Pair and connect

1. Start `dsh --profile web --host 127.0.0.1`. Sign in as the owner, keep the local tab and open **Settings → Remote tunnel**. Management is unavailable through the public address.
2. Choose **Manage devices**. Sign in to yuepa8.com and generate a one-time pairing code. Treat it as a secret. Never use a code supplied by someone else or paste it into chat, a shell, or logs.
3. Paste it into the local password field. Choose **Pair device** and confirm. Pairing does not grant access yet. If the code fails, generate a fresh one.
4. Stop DSH and restart with the displayed `--public-url` and `--trusted-host` arguments. Keep the same loopback address, port, profile and any existing TLS options. Do not share the launch URL printed by DSH. Refresh your local tab and confirm **Enable tunnel**. If you lost local sign-in, restart without the public URL first and sign in locally again.
5. Open the device from yuepa8.com. Sign in or pair the browser with DSH as usual. The platform account does not replace DSH authentication. The platform is a trusted reverse proxy: it can read the traffic, including credentials and private content. This is not end-to-end encryption.

An enabled device reconnects after a restart with the matching flags and retries temporary network failures. Revocation or a conflicting connection stops retries. **Disable tunnel** stops access without deleting the pairing. Only run one copy of the profile at a time.

## Remove

Choose **Unpair device** locally to stop the tunnel and delete the device credential. Revoke the device separately in **Manage devices**, then run `dsh plugin --profile web remove @mtmh/tunnel` and restart without the tunnel flags. Removing the package alone does not erase profile data. If already uninstalled, stop DSH and remove `mtmh-tunnel/device.json` from the Web profile. Keep that file private, including in backups.
