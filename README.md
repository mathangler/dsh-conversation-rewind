# Conversation rewind for DeepSeek Harness

[中文](README.zh.md)

> Unofficial third-party plugin. It is not affiliated with or endorsed by DeepSeek. It uses DSH's public Web slot, Host Session/Workspace services and owner-only local HTTP carrier.

Conversation rewind adds **Retract** and **Edit** actions to the action row beneath each user message in a DeepSeek Harness Web conversation. Both actions rewind the active conversation to before that message by creating a successor session and archiving the original. The source log is never rewritten: the original conversation, including the removed messages, remains available in the archive.

## Use

Each durable user message has **Retract** and **Edit** icon buttons beside the native copy action. Hover or focus a button to see its label in a native-style tooltip. The actions are shown only for ordinary main conversations, and are temporarily unavailable while the session is running or has queued messages, a submission is still being sent, or the composer contains an unsent draft. An unavailable action dims and explains why in the same hover tooltip; it does not open a dialog or toast when clicked.

- **Retract** inspects the message first, then opens a confirmation dialog with the number of turns and user messages that will be removed. Confirming creates a successor conversation positioned just before that message's turn and archives the current conversation. The successor opens with an empty composer. For the first message of a conversation, the successor is a blank conversation in the same workspace and with the same preset.
- **Edit** replaces the original message bubble with an inline editor in the same place in the transcript — there is no dialog, dimmed backdrop or separate popover. Change the text and choose **Save and regenerate** in the message's action row (or press Enter). The successor conversation is created, the edited message is sent there immediately, and a new reply is generated. Shift+Enter inserts a new line; Escape cancels. The text and open editor survive scrolling the row out of view and back. Only one message editor can be open in a conversation at a time; until it is saved or cancelled, actions on other messages stay unavailable and explain that on hover or focus.
- If a retryable edit attempt is rejected (for example because the session became busy or the conversation changed), the editor stays open with your text. A changed plan is reloaded before the next save.
- Images and file attachments stay intact above the inline editor. Editing changes only the text blocks of a message; a screen-reader note announces how many attachments will be preserved. Messages with no editable text (for example, attachment-only messages) can be retracted but not edited; the Edit icon explains that in its tooltip.
- After a successful operation the successor opens automatically and a notice appears with **View original**. The original is archived and can also be restored later from the archive list.
- If the discarded range contains tool calls, the Retract confirmation and the inline editor row warn that files and external side effects are not rolled back.
- The successor inherits the source's workspace, working directory, Agent preset and selected model. It is marked with the `rewind` Session origin and records the source as its parent. A forked successor keeps the title and title source inherited from its retained prefix: automatic titles stay automatic, so later automatic title updates remain enabled, while a title explicitly set by the user stays user-owned. A blank successor created for the first message does not copy the old title and can generate a new one from the edited message or the next prompt.

The operation uses a new successor session instead of deleting or rewriting the source. DSH's Session log is append-only, so this is what makes the removal real for the model while keeping the source recoverable. The archived source retains its full history and files.

## Not included

- No action on assistant messages, tool results, subagent sessions or side conversations.
- No agent tool or slash command; the actions are for the human user in the Web UI.
- No attachment add/remove or attachment replacement while editing.
- No editing for messages with no text content (such as attachment-only messages); they can still be retracted.
- No dedicated one-click undo for a completed operation. Use **View original** to inspect the archived source, or restore it from the archive list.
- No rollback of tool calls, file changes, scheduled work or other external effects.

## Install

Developed and verified with DeepSeek Harness `0.4.0-alpha.2` on the Web profile, with Node.js 20+. The plugin intentionally declares no DSH version range (`engines.dsh` or a peer dependency), so a future DSH version bump alone will not stop it from loading. It still relies on DSH's public Host and browser extension APIs; if an upgrade changes or removes them, loading or operations may fail, and you will need to check compatibility and update the plugin. The plugin has no runtime npm dependencies and no install scripts.

From [GitHub](https://github.com/mathangler/dsh-conversation-rewind):

```sh
dsh plugin --profile web add "github:mathangler/dsh-conversation-rewind"
```

Or add the repository address in **Plugins → Add plugin**, then enable **Conversation rewind** if it is not already enabled. Reload the page after enabling or updating.

For a local checkout:

```sh
dsh plugin --profile web add "/absolute/path/to/dsh-conversation-rewind"
```

## Privacy and network

The plugin makes no outbound network requests and adds no telemetry or credentials. Its browser half calls only the same-origin route `/plugin-conversation-rewind/{inspect,retract,edit}` on the local DSH Host. That route requires the authenticated owner Peer and accepts JSON `POST` requests only. It reads Session history and writes only the operation's own successor Session, workspace membership, title and archive state.

## Development

```sh
npm test       # unit tests for log analysis and the HTTP envelope
npm run check  # syntax checks for every runtime module
```

The pure Session-log rules live in [`lib/core.js`](lib/core.js), the Host transaction and route in [`lib/host.js`](lib/host.js), the Cordis Host entry in [`lib/index.js`](lib/index.js), and the classic browser bundle in [`lib/client.js`](lib/client.js). No build step is needed.

## License

MIT © 2026 mathangler. See [LICENSE](LICENSE).
