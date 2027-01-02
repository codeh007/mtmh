# GitHub Actions runners for DeepSeek Harness Web

Use **Runners** in the Web sidebar to run one pool of single-job, self-hosted runners for a GitHub.com repository. The pool starts paused, with no repository selected and no Agent access. All windows on the same Host share the pool.

**Use a dedicated Linux x64 machine and a trusted repository.** Jobs run code on this machine and can control a privileged Docker-in-Docker daemon. Do not run untrusted pull requests or fork workflows here. Labels route work; they do not restrict who can run it.

![Paused octo/demo pool with concurrency set to three and read-only Agent access](docs/preview.png)

## Install

Use official DSH Web 0.4.x starting at `0.4.0-rc.2` on Node.js 26. The Host user needs `flock` (util-linux), a local Docker daemon, and GitHub CLI (`gh`) signed in to GitHub.com with repository admin access and permission to manage runners. Use `gh auth login --hostname github.com` on the Host, not in the Web form.

If **Plugins** lists `mtmh-gh-runner`, record the pool settings and remove that package before installing `@mtmh/gh-runner`. They share a profile entry, but the old package cannot update to the new name automatically.

In **Plugins → Add plugin**, select the public npm registry, enter `@mtmh/gh-runner`, then install and enable it. Alternatively, run `dsh plugin --profile web add @mtmh/gh-runner`.

To install from an mtmh checkout instead, run these commands from its root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mtmh/gh-runner pack --pack-destination "$PWD/.tmp"
dsh plugin --profile web add "$PWD/.tmp/mtmh-gh-runner-0.1.3.tgz"
```

Start or restart `dsh web` and open **Runners**. The pool stays paused until you start it.

If migrating from `mtm-gh-runner`, let existing jobs finish and retire the old launcher and its containers before starting the new pool. The plugin shares its host lock and will not take over old runners. Use only one controller per Docker host.

## Configure and monitor

1. Open **Runners** or **Plugins → GitHub Actions runners → Settings** as the Host owner. Enter `owner/repo`. Choose **Check access** to verify the login, repository, runner list and Docker without registering anything. Write access is exercised only when creating a runner.
2. Set **Concurrency** (1–32, default 1), **Runner group ID** (default 1) and any comma-separated labels. **Save settings** persists these in the Web profile. Each slot uses a runner (`ghcr.io/codeh007/mtm-gh-runner:0.3.5`, 6 GiB memory limit) and its own Docker 29 DinD daemon (2 GiB limit). Leave capacity for the Host.
3. Choose **Start pool** and confirm the trust warning. New registrations get `self-hosted`, `linux`, `x64`, the repository name and your extra labels. For `octo/demo`, a workflow can use `runs-on: [self-hosted, linux, x64, demo]`. Registration is per repository, not account-wide.
4. Compare **Target** with **Online** and **Busy**. Check **Last sync** and any errors before relying on counts. A job link appears when the Host can match a running job. Changes to labels or group apply to new runners. A fresh Docker data volume is used per job; the named `/opt/cache` volume persists per profile, repository and slot, even after uninstall.

**Stop replenishing** and scaling down do not cancel jobs or disconnect listeners. A draining runner can take one more job or wait indefinitely. To change repositories or remove the plugin, stop replenishing and wait for the pool to empty. If a listener never exits, verify it is idle before retiring it manually in GitHub Actions. The plugin leaves uncertain registrations for GitHub to expire rather than deleting an unverified runner.

Closing the browser has no effect. Stopping the Host or disabling the plugin stops supervision, not the containers. Restarting the same Host profile reconciles surviving containers and resumes replenishment if enabled. To remove the plugin after draining, run `dsh plugin --profile web remove @mtmh/gh-runner`.

## Optional Agent access

- **Off** (default) offers no runner tools.
- **Read only** lets the owner's main conversation query the last synchronized status with `gh_runner_status`.
- **Manage with approval** also offers `gh_runner_manage` to stop replenishment, resume or change concurrency. Each change needs one-time DSH approval. Resume and scaling respect the **Agent concurrency limit** (default 1). The tool cannot switch repositories, change access, run arbitrary Docker commands or kill jobs.

Changing access does not change the pool's running state or restrict other tools such as the shell. Revocation cancels pending approvals; it does not reverse saved changes.
