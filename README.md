# mtmh

Optional plugins for official DeepSeek Harness Web.

- [Developer docs](packages/docs/README.md) adds `/docs` and optional OpenAPI search.
- [GitHub Actions runners](packages/gh-runner/README.md) manages a pool of single-job runners on a trusted Linux host.
- [Preset author](packages/tool-propose-preset/README.md) drafts reusable presets without modifying your profile.

These plugins target DSH `0.4.0-alpha.1`. Hosts that embed DSH must supply the same services and explicitly support the plugin's platform requirements.

[`mtmh-cloudflare@0.2.4`](https://www.npmjs.com/package/mtmh-cloudflare/v/0.2.4) is a separate Cloudflare host pinned to DSH `0.3.0-rc.4`, not an extension for DSH Web.

[MIT license](LICENSE) except where a package specifies otherwise.
