# Team plugin index for DeepSeek Harness Web

Publish a list of plugin versions you’ve reviewed. Only the site owner who maintains the list needs `@mtmh/plugin-index`. Subscribers add the URL in **Plugins → Discover**. Their own host still decides which sources, versions and installations are allowed.

![Plugin index settings with a saved draft, the public URL and editing controls](docs/preview.png)

## Install on the publishing site

Use DSH Web 0.4.x starting at `0.4.0-rc.2` on Node.js 26.

If **Plugins** lists `mtmh-plugin-index`, back up your draft and published index, then remove the old package before installing `@mtmh/plugin-index`. The two packages share a profile entry, and updating the old package won't change its name.

In **Plugins → Add plugin**, select the public npm registry, enter `@mtmh/plugin-index`, then install and enable it. Alternatively, run `dsh plugin --profile web add @mtmh/plugin-index`.

To install from an mtmh checkout instead, run these commands from its root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/plugin-index pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-plugin-index-0.1.1.tgz"
```

Start or restart `dsh web`. To remove the plugin, run `dsh plugin --profile web remove @mtmh/plugin-index` and restart the profile. Withdraw first if you don’t want the last publication to return when you reinstall with the same storage.

## Publish and update

1. As the owner, open **Settings → Plugin index**. Paste a DSH format 1 index or use the example entry to start a list. **Save draft** keeps the text private, even if it’s incomplete.
2. Select **Publish index**, check the saved text for private data and confirm. The draft and the normalized publication must each fit in 256 KiB. Don’t use credentials or parameters in icon and homepage links. If validation fails, the previous publication stays online.
3. **Copy index URL** and share it. Anyone who can reach `/indexes/team/index.json` can read it without signing in. Use an HTTPS address reachable by subscribers, not a loopback address. Relative icons resolve against this URL.

Saving another draft does not update subscribers. **Lock editing** prevents changes while keeping the last publication available. Disabling the entire plugin takes both editing and the URL offline until you enable it again. **Withdraw index** removes the publication but keeps the draft. None of these actions uninstall plugins for subscribers.

## Select exact versions offline

After packing, run the following from the same checkout. Substitute the original index URL and the exact public npm versions you want:

```sh
node packages/plugin-index/dist/cli.js https://example.org/index.json \
  @team/review@1.0.0 checker@2.3.1 < source.json > draft.json
```

The npm executable is `mtmh-curate`. It reads standard input, uses the URL only to resolve relative icons, and writes a draft to standard output. It doesn’t download, install or publish anything. If any version is missing, not from public npm, or the selection is too large, it exits with an error and writes no draft. Use a new output file: shell redirection truncates an existing one. You can still use other DSH-supported sources in a hand-edited index.

## Move an index to an empty profile

Pause edits. As the owner, read `GET /indexes/team/manage`, then fetch the public index as **text**, and read the management state again. Stop if the revision changed. Keep a private backup with `revision`, `draft`, `published` and `snapshot` (the exact public text, or `null` for a 404 when `published` is `null`). Never substitute the current draft for the snapshot.

On a fresh profile only, send JSON `{ "action": "restore", "revision": 0, "backup": … }` to `POST /indexes/team/manage` as the owner. A backup needs a positive revision. Restore makes the saved publication public immediately and locks editing. Verify the draft, both revision numbers and public bytes before unlocking. Restore won’t overwrite an edited or withdrawn index.
