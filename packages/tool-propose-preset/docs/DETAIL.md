Start a session with **Preset author** and ask, for example, “Draft a proofreader with a todo list.” Expand the `propose_preset` tool call to inspect the instructions and tools in the returned entry.

![The propose_preset call returns a Proofreader preset with a persona and the todo tool](preview.png)

Check that both IDs are unused and that you want every tool listed. To use the draft, append the reviewed entry to an `insert` list in your profile’s `cordis.patch.yml`, keeping the other patches intact. Restart the Web host and select the preset in a new session.
