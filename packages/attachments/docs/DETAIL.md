Choose **Download** below a message to save a file you sent, or play supported audio and video in the conversation. Use the owner connection. If the host can no longer reach a file, restore access to its original storage and choose **Retry**.

![File download links in a Web conversation](preview.png)

Ask the agent to use `read_attachment` to read a UTF-8 text file up to 16 KiB from the last 128 message nodes in this conversation. If several files share a name, include the eight hex digits after `sha256:` from the file handle. The tool returns the text to the model.

Uploads and stored files stay with the host, even if you remove the plugin.
