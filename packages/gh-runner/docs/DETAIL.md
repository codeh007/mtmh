**Only use a dedicated Linux x64 host and a repository whose workflows you trust.** Jobs can control a privileged Docker-in-Docker daemon. Install Docker and `flock` on the host. Sign in to GitHub.com via GitHub CLI with repository admin access and permission to manage runners.

Open **Runners**, enter `owner/repo` and select **Check access**. Set concurrency and labels, then **Save settings**. The pool stays paused until you confirm **Start pool**. Agent access is off by default; the example uses read-only access.

![Paused octo/demo pool with concurrency set to three, build and release labels, and read-only agent access](preview.png)

Closing the browser does not stop the pool. **Stop replenishing** does not cancel jobs. Wait for all runners to exit before removing the plugin; disabling it does not stop containers.
