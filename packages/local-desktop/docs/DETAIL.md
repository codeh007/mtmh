Ask the agent to use a Linux app in a trusted **Full access** session. Its private desktop starts on demand, even without a viewer. The non-root Linux Host needs Xvfb, Openbox, D-Bus, AT-SPI and Cua Driver 0.28.0. Apps have the Host user's permissions; use a dedicated account or container.

![Watching the agent edit a document](preview.png)

With TigerVNC and noVNC installed, open **Linux desktop** in the right sidebar to watch. **Take over** pauses agent access. Disconnecting leaves the desktop running; only **Return to agent** restores its access. Save files in the workspace before stopping or releasing the session. Stopping deletes the temporary home.
