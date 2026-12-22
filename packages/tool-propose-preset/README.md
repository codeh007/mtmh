# Preset author

Use **Preset author** to draft a reusable conversation preset in DeepSeek Harness Web. Its `propose_preset` tool returns one native preset entry. It does not write files or activate the preset.

With Node.js 26 and DSH `0.3.0-rc.4`, install the bundle in the Web profile:

```sh
dsh plugin --profile web add mtmh-tool-propose-preset
```

You can also install from a checkout. From the repository root, run:

```sh
pnpm --filter mtmh-tool-propose-preset pack --pack-destination .tmp
dsh plugin --profile web add "$PWD/.tmp/mtmh-tool-propose-preset-0.1.0.tgz"
```

Restart `dsh web`, choose **Preset author**, and ask, for example, “Draft a proofreading preset that tracks corrections with a todo list.” Review the instructions and tools. To enable the draft, choose an unused ID, append the entry to an `insert` list in your profile's `cordis.patch.yml`, and restart the profile.

Drafts can include `ask-user` and `todo`. To offer `files`, the host must supply a file tool via `config.modules.files` on the proposal tool's plugin row. Tools registered globally by the host remain available.

To remove **Preset author**, run `dsh plugin --profile web remove mtmh-tool-propose-preset` and restart the profile. This does not remove entries you saved yourself.
