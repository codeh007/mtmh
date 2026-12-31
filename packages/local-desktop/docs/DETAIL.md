Open the right sidebar in a workspace, choose **Linux desktop** in a new tab, then **Start and connect**. The Host owner can run a new XFCE display alongside the conversation without sharing an existing screen.

![An XFCE terminal in the right sidebar](preview.png)

The Linux Host needs KasmVNC 1.5.2, XFCE and D-Bus. Apps run as the non-root Host user, not in a sandbox. Only one window can control the desktop at a time.

**Disconnect** leaves apps running. Choose **Connect** in any session on the same Host profile to resume. **Stop**, disabling the plugin or exiting the Host closes all apps and deletes the temporary home folder. Save files in your workspace first.
