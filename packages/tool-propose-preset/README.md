# Preset author

Use **Preset author** to draft a reusable conversation preset in DeepSeek Harness Web. Its `propose_preset` tool returns one native preset entry. It does not write files or activate the preset.

With DSH `0.4.0-rc.1`, install a packed copy from the root of an mtmh checkout:

```sh
pnpm install --frozen-lockfile
pnpm --filter mtmh-tool-propose-preset pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-tool-propose-preset-0.1.0-rc.1.tgz"
```

Restart `dsh web`, choose **Preset author**, and ask, for example, “Draft a proofreading preset that tracks corrections with a todo list.” Review the instructions, tools and IDs. If you approve the draft, append it to an `insert` list in your Web profile's `cordis.patch.yml`, preserving existing patches. Restart `dsh web`, then select the new preset when starting a session.

Drafts can include `ask-user` and `todo`. To offer `files`, the host must supply a file tool via `config.modules.files` on the proposal tool's plugin row. Tools registered globally by the host remain available.

To remove **Preset author**, run `dsh plugin --profile web remove mtmh-tool-propose-preset` and restart the profile. This does not remove entries you saved yourself.
