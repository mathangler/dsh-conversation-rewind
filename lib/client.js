/**
 * dsh-conversation-rewind — browser half.
 *
 * Classic DSH client bundle. It registers retract/edit actions in the Chat
 * user-message action row and a root notice overlay, and talks only to this
 * plugin's owner-only Host API. No Harness Client package is imported.
 */
window.__ModuleLoader__.load({
  id: 'dsh-conversation-rewind',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useLayoutEffect, useRef, useState } = React
    const module = { exports: {} }
    const exports = module.exports
    const NS = 'dshConversationRewind'
    const API_PREFIX = '/plugin-conversation-rewind'
    const NOTICE_MS = 15000

    const EN = {
      'action.retract': 'Retract',
      'action.edit': 'Edit',
      'action.retractTitle': 'Retract this message and rewind what follows',
      'action.editTitle': 'Edit this message and regenerate from here',
      'editor.label': 'Message text',
      'editor.placeholder': 'Write the edited message…',
      'editor.save': 'Save and regenerate',
      'editor.saving': 'Working…',
      'editor.attachments': 'This message has {attachmentText}. Only its text can be changed; attachments are kept as-is.',
      'inline.hint': 'Regenerates from here',
      'inline.toolWarning': 'Tool effects won’t be undone',
      'inline.busy': 'Stop generating first',
      'inline.draft': 'Clear the unsent draft first',
      'inline.inFlight': 'Another operation is in progress',
      'inline.composerBusy': 'Wait for the pending message',
      'editUnavailableNoText': 'This message has no editable text. It can still be retracted.',
      'confirm.title': 'Retract this message?',
      'confirm.body': 'This will rewind {turnText} starting at this message, including {messageText}. A successor conversation will take over and this conversation will be archived; the removed content will no longer be sent to the model.',
      'confirm.action': 'Retract and continue',
      'confirm.working': 'Retracting…',
      'confirm.toolWarning': 'The discarded range contains tool calls. File changes and external side effects will not be undone.',
      'cancel': 'Cancel',
      'close': 'Close',
      'notice.busy': 'This conversation is still generating or has queued messages. Stop generation before using this action.',
      'notice.draft': 'Send or clear the unsent draft in the composer before using this action.',
      'notice.inFlight': 'Another operation is already in progress. Please wait.',
      'notice.inspecting': 'Checking this message…',
      'notice.composerBusy': 'A message is still being sent or queued. Wait for it to finish before using this action.',
      'notice.anotherEdit': 'Finish or cancel the open message edit first.',
      'success.retract': 'Retracted. The new conversation is open and the original was archived.',
      'success.retractNotArchived': 'Retracted. The new conversation is open, but the original could not be archived and is still listed.',
      'success.edit': 'Edited. Regeneration has started in the new conversation, and the original was archived.',
      'success.editNotArchived': 'Edited. Regeneration has started, but the original could not be archived and is still listed.',
      'viewOriginal': 'View original',
      'dismiss': 'Dismiss',
      'error.sessionNotFound': 'This conversation could not be found. It may have been deleted or archived.',
      'error.notMain': 'This action is only available in ordinary main conversations.',
      'error.messageNotFound': 'That user message could not be found. The conversation may have changed; reload and try again.',
      'error.unsupportedMessage': 'Only ordinary messages you sent can be retracted or edited.',
      'error.messageUnavailable': 'This message is not inside a completed turn that can be rewound.',
      'error.sessionChanged': 'The conversation changed while you were deciding. Please try again from the message.',
      'error.sessionArchived': 'This conversation is archived. Restore it before retracting or editing.',
      'error.invalidText': 'Message text must not be empty.',
      'error.invalidRequest': 'The request was not valid. Reload the page and try again.',
      'error.workspaceAttach': 'The new conversation could not be joined to this workspace, so the original conversation was left untouched.',
      'error.promptFailed': 'The new conversation could not send the edited message, so the original conversation was left untouched.',
      'error.notFound': 'This action is no longer available. Reload the page and try again.',
      'error.forbidden': 'This action is only available to the signed-in owner of this DSH instance.',
      'error.network': 'Could not reach the local conversation rewind service. Check that the plugin is still enabled and try again.',
      'error.badResponse': 'The local conversation rewind service returned an unexpected response.',
      'error.generic': 'The operation could not be completed. The original conversation was left active.',
      'error.openFailed': 'The new conversation was created but could not be opened. Find it in the session list.',
      'countTurnOne': '1 turn',
      'countTurnMany': '{count} turns',
      'countMessageOne': '1 of your messages',
      'countMessageMany': '{count} of your messages',
      'countAttachmentOne': '1 attachment',
      'countAttachmentMany': '{count} attachments',
    }

    const ZH = {
      'action.retract': '撤回',
      'action.edit': '编辑',
      'action.retractTitle': '撤回这条消息并回退后续对话',
      'action.editTitle': '编辑这条消息并从此处重新生成',
      'editor.label': '消息文字',
      'editor.placeholder': '输入修改后的消息…',
      'editor.save': '保存并重新生成',
      'editor.saving': '正在处理…',
      'editor.attachments': '这条消息包含 {count} 个附件；只能修改文字，附件会原样保留。',
      'inline.hint': '将从此处重新生成',
      'inline.toolWarning': '工具副作用不会撤销',
      'inline.busy': '请先停止生成',
      'inline.draft': '请先处理未发送的草稿',
      'inline.inFlight': '正在处理另一项操作',
      'inline.composerBusy': '请等待消息发送完成',
      'editUnavailableNoText': '这条消息没有可编辑的文字，但仍可撤回。',
      'confirm.title': '撤回这条消息？',
      'confirm.body': '将从这条消息起回退 {turns} 轮对话，其中包含你的 {messages} 条消息。会创建接替会话并归档当前会话；被移除的内容不再发送给模型。',
      'confirm.action': '撤回并继续',
      'confirm.working': '正在撤回…',
      'confirm.toolWarning': '被回退范围包含工具调用。文件改动或外部操作不会随对话回退而撤销。',
      'cancel': '取消',
      'close': '关闭',
      'notice.busy': '会话还在生成或处理排队消息，请先停止生成后再操作。',
      'notice.draft': '输入框里还有未发送的草稿，请先发送或清空后再操作。',
      'notice.inFlight': '上一次操作还在处理中，请稍候。',
      'notice.inspecting': '正在检查这条消息…',
      'notice.composerBusy': '还有消息正在发送或排队，请等待处理完成后再操作。',
      'notice.anotherEdit': '请先完成或取消正在进行的消息编辑。',
      'success.retract': '已撤回。新会话已打开，原会话已归档。',
      'success.retractNotArchived': '已撤回。新会话已打开，但原会话未能归档，仍可在列表中看到。',
      'success.edit': '已编辑并开始重新生成。新会话已打开，原会话已归档。',
      'success.editNotArchived': '已编辑并开始重新生成，但原会话未能归档，仍可在列表中看到。',
      'viewOriginal': '查看原会话',
      'dismiss': '关闭提示',
      'error.sessionNotFound': '找不到这个会话，可能已被删除或归档。',
      'error.notMain': '只能对普通主对话使用此操作。',
      'error.messageNotFound': '找不到这条用户消息，对话可能已经变化，请刷新后重试。',
      'error.unsupportedMessage': '只能撤回或编辑你自己发送的普通消息。',
      'error.messageUnavailable': '这条消息不在一个可以回退的完整轮次中。',
      'error.sessionChanged': '对话在你确认期间发生了变化，请重新操作。',
      'error.sessionArchived': '这个会话已归档；请先恢复它，再撤回或编辑。',
      'error.invalidText': '消息文字不能为空。',
      'error.invalidRequest': '请求无效，请刷新页面后重试。',
      'error.workspaceAttach': '接替会话未能加入当前工作区，因此原会话没有被归档。',
      'error.promptFailed': '接替会话未能发送修改后的消息，因此原会话没有被归档。',
      'error.notFound': '这个操作已不可用，请刷新页面后重试。',
      'error.forbidden': '只有当前 DSH 实例的已登录所有者可以使用此操作。',
      'error.network': '无法连接本地的对话撤回服务，请确认插件仍处于启用状态后再试。',
      'error.badResponse': '本地对话撤回服务返回了无法识别的响应。',
      'error.generic': '操作未能完成，原会话仍保持活动状态。',
      'error.openFailed': '新会话已创建，但未能自动打开；请在会话列表中查找它。',
      'countTurnOne': '1 轮对话',
      'countTurnMany': '{count} 轮对话',
      'countMessageOne': '你的 1 条消息',
      'countMessageMany': '你的 {count} 条消息',
      'countAttachmentOne': '1 个附件',
      'countAttachmentMany': '{count} 个附件',
    }

    const CSS = `
      .dshcr-actions { display: inline-flex; align-items: center; gap: 8px; }
      .dshcr-action { display: inline-flex; align-items: center; justify-content: center; width: calc(28px + var(--dsh-content-font-delta, 0px)); height: calc(28px + var(--dsh-content-font-delta, 0px)); padding: 6px; margin: 0; border: none; border-radius: var(--dsw-radius-sm, 6px); background: transparent; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); cursor: pointer; }
      .dshcr-action svg { display: block; width: calc(15px + var(--dsh-content-font-delta, 0px)); height: calc(15px + var(--dsh-content-font-delta, 0px)); }
      .dshcr-action:hover { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); color: var(--dsw-alias-label-secondary); }
      .dshcr-action:active { background: color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent); }
      .dshcr-action[data-blocked="true"] { opacity: 0.42; cursor: default; }
      .dshcr-action[data-blocked="true"]:hover { background: transparent; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
      .dshcr-action:focus-visible, .dshcr-rowBtn:focus-visible, .dshcr-rowWarning:focus-visible,
      .dshcr-btn:focus-visible, .dshcr-close:focus-visible,
      .dshcr-toastAction:focus-visible, .dshcr-toastClose:focus-visible {
        outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
        outline-offset: 1px;
      }
      .dshcr-overlay { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px; background: var(--dsw-alias-bg-mask-1, color-mix(in srgb, var(--dsw-alias-bg-base) 58%, transparent)); backdrop-filter: var(--dsw-mask-blur, blur(2px)); box-sizing: border-box; }
      .dshcr-panel { position: relative; z-index: 1; display: flex; flex-direction: column; width: min(380px, 100%); max-height: 100%; overflow: hidden; box-sizing: border-box; border: 0; border-radius: var(--dsw-radius-panel, 14px); background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-overlay)); color: var(--dsw-alias-label-primary); box-shadow: var(--dsw-elevation-prominent, 0 18px 48px color-mix(in srgb, #000 22%, transparent)); font: inherit; font-size: 14px; line-height: 22px; outline: none; animation: dshcr-rise 120ms var(--ds-ease-in-out, ease-out); }
      .dshcr-panel *, .dshcr-toast * { box-sizing: border-box; }
      .dshcr-head { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 8px; padding: 22px 24px 12px; }
      .dshcr-title { flex: 1 1 auto; min-width: 0; margin: 0; font: inherit; font-size: 16px; line-height: 24px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
      .dshcr-close { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; margin: 0; padding: 0; border: none; border-radius: var(--dsw-radius-sm, 8px); background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
      .dshcr-close:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); }
      .dshcr-close svg { display: block; width: 14px; height: 14px; }
      .dshcr-body { display: flex; flex: 1 1 auto; flex-direction: column; gap: 12px; min-width: 0; min-height: 0; padding: 0 24px 18px; overflow: auto; overflow-wrap: anywhere; }
      .dshcr-body p { margin: 0; color: var(--dsw-alias-label-primary); }
      .dshcr-warning { display: flex; gap: 8px; padding: 10px 12px; border-radius: 10px; font-size: 12px; line-height: 18px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); color: var(--dsw-alias-label-primary); }
      .dshcr-warningIcon { flex: none; margin-top: 2px; color: var(--dsw-alias-state-warn-primary); }
      .dshcr-foot { display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding: 0 24px 24px; }
      .dshcr-btn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 28px; padding: 0 10px; margin: 0; border: none; border-radius: var(--dsw-radius-sm, 8px); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 18px; white-space: nowrap; cursor: pointer; }
      .dshcr-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }
      .dshcr-btn:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active, var(--dsw-alias-bg-layer-2)); }
      .dshcr-btn:disabled { opacity: 0.4; cursor: not-allowed; }
      .dshcr-btnDanger { color: var(--dsw-alias-state-error-primary); }
      .dshcr-btnDanger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2))); }
      /* Chat resets Conversation width variables inside its message column.
         Follow the column-local bubble limit so the editor tracks its width. */
      .dshcr-actionsEditing { display: flex; flex-direction: column; align-items: stretch; gap: 6px; width: min(var(--dsh-chat-bubble-max-width, calc(748px * 0.702)), 82%); max-width: 100%; }
      .dshcr-editBar { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; min-height: calc(28px + var(--dsh-content-font-delta, 0px)); }
      .dshcr-rowHint { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 24px; white-space: nowrap; }
      .dshcr-rowWarning { display: inline-flex; align-items: center; gap: 4px; color: var(--dsw-alias-state-warn-primary); font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 24px; white-space: nowrap; cursor: default; }
      .dshcr-rowWarning svg { display: block; width: calc(14px + var(--dsh-content-font-delta, 0px)); height: calc(14px + var(--dsh-content-font-delta, 0px)); }
      .dshcr-rowBtn { display: inline-flex; align-items: center; justify-content: center; height: calc(28px + var(--dsh-content-font-delta, 0px)); padding: 0 10px; margin: 0; border: none; border-radius: var(--dsw-radius-sm, 8px); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 18px; white-space: nowrap; cursor: pointer; }
      .dshcr-rowBtn:hover:not(:disabled):not([aria-disabled="true"]) { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); color: var(--dsw-alias-label-primary); }
      .dshcr-rowBtn:disabled { opacity: 0.4; cursor: not-allowed; }
      .dshcr-rowBtn[aria-disabled="true"] { opacity: 0.4; cursor: not-allowed; }
      .dshcr-rowBtn[aria-disabled="true"]:hover { background: transparent; color: var(--dsw-alias-label-primary); }
      .dshcr-rowBtnPrimary { background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-1)); }
      .dshcr-rowBtnPrimary:hover:not(:disabled):not([aria-disabled="true"]) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-1)); }
      .dshcr-inlineTextarea { display: block; width: 100%; min-height: calc(22px + var(--dsh-content-font-delta, 0px) + 20px); box-sizing: border-box; margin: 0; padding: 10px 16px; border: none; border-radius: var(--dsw-radius-xl, 20px); background: var(--dsw-specific-bubble, var(--dsw-alias-bg-layer-2)); color: var(--dsw-alias-label-primary); font: inherit; font-family: inherit; font-size: var(--dsh-content-font-size, 14px); font-weight: 400; line-height: calc(22px + var(--dsh-content-font-delta, 0px)); white-space: pre-wrap; word-break: break-word; resize: none; outline: none; overflow-y: auto; field-sizing: content; }
      .dshcr-inlineTextarea::placeholder { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); opacity: 0.72; }
      .dshcr-inlineTextarea:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
      .dshcr-inlineTextarea[readonly] { opacity: 0.72; }
      /* The current DSH user-actions slot has no bubble-replacement seat. Scope
         these host anchors to the editing row only; all of them revert when the
         inline editor closes. */
      [data-chat-flow-kind="user"]:has(.dshcr-actions[data-dshcr-editing="true"]) [data-message-bubble] { display: none; }
      [data-chat-flow-kind="user"]:has(.dshcr-actions[data-dshcr-editing="true"]) [data-clock="start"] { width: 100%; height: auto; align-items: flex-start; justify-content: flex-end; opacity: 1; }
      [data-chat-flow-kind="user"]:has(.dshcr-actions[data-dshcr-editing="true"]) [data-clock="start"] > :not(:has(.dshcr-actions[data-dshcr-editing="true"])) { display: none !important; }
      .dshcr-tooltip { position: fixed; z-index: 1100; box-sizing: border-box; width: max-content; max-width: min(50vw, calc(100vw - 24px)); max-height: calc(100vh - 24px); overflow: auto; padding: 3px 7px; border-radius: var(--dsw-radius-sm, 8px); background: var(--dsw-alias-tooltip-bg, #2f3033); color: var(--dsw-alias-tooltip-label, #fff); font-size: 13px; line-height: 20px; white-space: pre-line; overflow-wrap: break-word; pointer-events: none; animation: dshcr-tooltipIn 120ms ease-out; }
      .dshcr-visuallyHidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
      .dshcr-toastLayer { position: fixed; left: 50%; bottom: 24px; z-index: 1200; display: flex; justify-content: center; width: min(620px, calc(100vw - 24px)); transform: translateX(-50%); pointer-events: none; }
      .dshcr-toast { pointer-events: auto; display: flex; align-items: center; gap: 10px; max-width: 100%; padding: 10px 10px 10px 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-2)); color: var(--dsw-alias-label-primary); box-shadow: var(--dsw-elevation-prominent, 0 12px 36px color-mix(in srgb, #000 20%, transparent)); font-size: 13px; line-height: 20px; animation: dshcr-toastIn 140ms ease-out; }
      .dshcr-toastError { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, var(--dsw-alias-border-l2)); }
      .dshcr-toastText { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
      .dshcr-toastAction { flex: none; padding: 4px 8px; margin: 0; border: none; border-radius: 6px; background: transparent; color: var(--dsw-alias-brand-primary); font: inherit; font-weight: 500; cursor: pointer; white-space: nowrap; }
      .dshcr-toastAction:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
      .dshcr-toastClose { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; margin: 0; border: none; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
      .dshcr-toastClose:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent); color: var(--dsw-alias-label-primary); }
      .dshcr-toastClose svg { display: block; width: 13px; height: 13px; }
      @keyframes dshcr-rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes dshcr-toastIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes dshcr-tooltipIn { from { opacity: 0; } to { opacity: 1; } }
      @media (max-width: 760px) { .dshcr-rowHint { display: none; } }
      @media (max-width: 560px) {
        .dshcr-overlay { padding: 12px; }
        .dshcr-panel { max-height: calc(100vh - 24px); }
        .dshcr-head { padding: 18px 16px 10px; }
        .dshcr-body { padding: 0 16px 16px; }
        .dshcr-foot { padding: 0 16px 18px; }
        .dshcr-toast { flex-wrap: wrap; }
        .dshcr-toastText { flex-basis: 100%; }
      }
      @media (prefers-reduced-motion: reduce) {
        .dshcr-panel, .dshcr-toast, .dshcr-tooltip { animation: none; }
      }
    `

    const ERROR_KEYS = {
      'session-busy': 'notice.busy',
      'draft': 'notice.draft',
      'draft-not-empty': 'notice.draft',
      'operation-in-flight': 'notice.inFlight',
      'session-changed': 'error.sessionChanged',
      'session-archived': 'error.sessionArchived',
      'session-not-found': 'error.sessionNotFound',
      'not-main-conversation': 'error.notMain',
      'message-not-found': 'error.messageNotFound',
      'unsupported-message': 'error.unsupportedMessage',
      'message-unavailable': 'error.messageUnavailable',
      'invalid-text': 'error.invalidText',
      'invalid-request': 'error.invalidRequest',
      'workspace-attach-failed': 'error.workspaceAttach',
      'prompt-failed': 'error.promptFailed',
      'not-found': 'error.notFound',
      'forbidden': 'error.forbidden',
      'network': 'error.network',
      'bad-response': 'error.badResponse',
      'gateway-internal': 'error.generic',
      'retract-failed': 'error.generic',
      'edit-failed': 'error.generic',
      'open-failed': 'error.openFailed',
      'unknown': 'error.generic',
    }

    function interpolate(text, vars) {
      if (vars === undefined) return text
      return String(text).replace(/\{([A-Za-z0-9_]+)\}/g, function (match, key) {
        return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
      })
    }

    function tr(t, key, vars) {
      let value
      if (typeof t === 'function') {
        try { value = t(key, vars) } catch (_error) { value = undefined }
      }
      if (typeof value !== 'string' || value === '' || value === key) value = EN[key] || key
      return interpolate(value, vars)
    }

    function errorKey(code) {
      return ERROR_KEYS[code] || 'error.generic'
    }

    function createSnapshotStore(initial) {
      let value = initial
      const listeners = new Set()
      return {
        getSnapshot() { return value },
        subscribe(listener) {
          listeners.add(listener)
          return function () { listeners.delete(listener) }
        },
        set(next) {
          if (Object.is(value, next)) return
          value = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    async function postJson(endpoint, body) {
      let response
      try {
        response = await fetch(`${API_PREFIX}/${endpoint}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      } catch (error) {
        throw { code: 'network', message: String(error?.message ?? error) }
      }
      let payload
      try {
        payload = await response.json()
      } catch {
        throw { code: response.status === 403 ? 'forbidden' : 'bad-response', message: '' }
      }
      if (payload && payload.ok === true) return payload.value
      const error = payload && typeof payload.error === 'object' && payload.error !== null ? payload.error : {}
      throw {
        code: typeof error.code === 'string' && error.code.length > 0 ? error.code : 'unknown',
        message: typeof error.message === 'string' ? error.message : '',
        status: response.status,
      }
    }

    function RetractIcon() {
      return h('svg', { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('path', {
          d: 'M3.1 2.9v3.7h3.7',
          stroke: 'currentColor', strokeWidth: '1.45', strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M3.25 6.45A5.15 5.15 0 1 1 4.45 11.7',
          stroke: 'currentColor', strokeWidth: '1.45', strokeLinecap: 'round',
        }))
    }

    function EditIcon() {
      return h('svg', { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('path', {
          d: 'M2.9 13.1l.65-2.85 7.1-7.1a1.25 1.25 0 0 1 1.77 0l.43.43a1.25 1.25 0 0 1 0 1.77l-7.1 7.1L2.9 13.1z',
          stroke: 'currentColor', strokeWidth: '1.35', strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M9.55 4.3l2.15 2.15',
          stroke: 'currentColor', strokeWidth: '1.35', strokeLinecap: 'round',
        }))
    }

    function CloseIcon() {
      return h('svg', { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('path', {
          d: 'M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8',
          stroke: 'currentColor', strokeWidth: '1.5', strokeLinecap: 'round',
        }))
    }

    function WarningIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', 'aria-hidden': 'true', focusable: 'false', className: 'dshcr-warningIcon' },
        h('path', {
          d: 'M8 2.25l5.4 9.5H2.6L8 2.25z',
          stroke: 'currentColor', strokeWidth: '1.35', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M8 6.25v2.7M8 11.05v.15',
          stroke: 'currentColor', strokeWidth: '1.45', strokeLinecap: 'round',
        }))
    }

    function focusableIn(panel) {
      if (!panel) return []
      const selector = 'textarea:not([disabled]), button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      return Array.from(panel.querySelectorAll(selector)).filter(element =>
        element instanceof HTMLElement && element.getClientRects().length > 0)
    }

    /** Place a native-style hover tooltip below an action, or above near the bottom edge. */
    function tooltipPosition(element) {
      if (!element || typeof window === 'undefined') return undefined
      const rect = element.getBoundingClientRect()
      const spaceBelow = window.innerHeight - rect.bottom
      const style = { right: `${Math.max(12, Math.round(window.innerWidth - rect.right))}px` }
      if (spaceBelow >= 140) style.top = `${Math.round(rect.bottom + 6)}px`
      else style.bottom = `${Math.max(12, Math.round(window.innerHeight - rect.top + 6))}px`
      return style
    }

    /**
     * Confirmation dialog for Retract. Editing never uses this surface: it
     * happens in the original message bubble.
     */
    function ModalFrame({
      documentPortal,
      title,
      busy,
      onCancel,
      closeLabel,
      children,
      footer,
    }) {
      const panelRef = useRef(null)
      const cancelRef = useRef(onCancel)
      const busyRef = useRef(busy)
      cancelRef.current = onCancel
      busyRef.current = busy

      useEffect(() => {
        const previous = typeof document !== 'undefined' ? document.activeElement : null
        const frame = typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(() => {
            const panel = panelRef.current
            if (!panel) return
            const target = panel.querySelector('[data-autofocus]') || panel
            if (target && typeof target.focus === 'function') target.focus()
          })
          : null
        return () => {
          if (frame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
          if (previous && previous.isConnected && typeof previous.focus === 'function') previous.focus()
        }
      }, [])

      useEffect(() => {
        function handleKeyDown(event) {
          if (event.key === 'Escape') {
            if (!busyRef.current) {
              event.preventDefault()
              event.stopPropagation()
              cancelRef.current()
            }
            return
          }
          if (event.key !== 'Tab') return
          const panel = panelRef.current
          if (!panel) return
          const focusable = focusableIn(panel)
          if (focusable.length === 0) {
            event.preventDefault()
            panel.focus()
            return
          }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || !panel.contains(active)) {
              event.preventDefault()
              last.focus()
            }
          } else if (active === last || !panel.contains(active)) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', handleKeyDown, true)
        return () => document.removeEventListener('keydown', handleKeyDown, true)
      }, [])

      const titleId = 'dshcr-confirm-title'
      const node = h('div', {
        className: 'dshcr-overlay',
        onMouseDown(event) {
          if (event.target === event.currentTarget && !busyRef.current) onCancel()
        },
      },
      h('div', {
        ref: panelRef,
        className: 'dshcr-panel dshcr-panelConfirm',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
        'aria-busy': busy ? 'true' : undefined,
        tabIndex: -1,
      },
      h('div', { className: 'dshcr-head' },
        h('h2', { id: titleId, className: 'dshcr-title' }, title),
        h('button', {
          type: 'button',
          className: 'dshcr-close',
          disabled: busy,
          'aria-label': closeLabel,
          title: closeLabel,
          onClick: onCancel,
        }, h(CloseIcon))),
      h('div', { className: 'dshcr-body' }, ...children),
      h('div', { className: 'dshcr-foot' }, ...footer)))
      return documentPortal ? h(documentPortal, null, node) : node
    }

    function WarningNote({ children }) {
      return h('div', { className: 'dshcr-warning', role: 'note' },
        h(WarningIcon),
        h('span', null, children))
    }

    function editorKey(sessionId, messageId) {
      return `${sessionId}\u0000${messageId}`
    }

    /**
     * Retract/edit actions for one durable user message. Editing happens in
     * flow inside the original message row; only Retract uses a dialog.
     */
    function MessageActions(props) {
      const {
        sessionId, messageId, t,
        useSessions, useSessionStatus, useSession, useInput, useWorkspaces, useInFlight, useEdits,
        inspect, probeEdit, perform, notify, editOps,
      } = props
      const documentPortal = typeof props.useDocumentPortal === 'function' ? props.useDocumentPortal() : null
      const key = editorKey(sessionId, messageId)
      const origin = useSessions(snapshot => snapshot.byId[sessionId]?.origin)
      const running = useSessionStatus(snapshot => snapshot.get(sessionId)?.running === true)
      const unsettled = useSession(snapshot => snapshot?.inbox?.hasUnsettled === true) ?? false
      const inputState = useInput(snapshot => {
        if (snapshot?.phase !== undefined && snapshot.phase !== 'plain') return 'busy'
        // Older DSH versions can lack the reconciled Session inbox above.
        if (Array.isArray(snapshot?.queue) && snapshot.queue.length > 0) return 'busy'
        if ((typeof snapshot?.draft === 'string' && snapshot.draft.length > 0)
          || (Array.isArray(snapshot?.attachmentIds) && snapshot.attachmentIds.length > 0)) return 'draft'
        return null
      })
      // The Session inbox covers queued, admitting and steering input across
      // clients. Keep the composer input state for pre-acceptance submission
      // and unsent draft/attachment checks.
      const composer = unsettled ? 'busy' : inputState
      const archived = useWorkspaces(snapshot => Array.isArray(snapshot?.archivedSessionIds)
        && snapshot.archivedSessionIds.includes(sessionId))
      const inFlight = useInFlight(ids => ids.has(sessionId))
      const anotherEditing = useEdits(map => {
        if (map.size === 0) return false
        const prefix = `${sessionId}\u0000`
        for (const mapKey of map.keys()) {
          if (mapKey !== key && mapKey.startsWith(prefix)) return true
        }
        return false
      })
      const editor = useEdits(map => map.get(key))
      const editing = editor !== undefined
      const working = editor?.stage === 'working'

      const [inspecting, setInspecting] = useState(null)
      const [confirm, setConfirm] = useState(null)
      const [tip, setTip] = useState(null)
      const [editUnavailable, setEditUnavailable] = useState(false)
      const groupRef = useRef(null)
      const textareaRef = useRef(null)
      const editButtonRef = useRef(null)
      const saveButtonRef = useRef(null)
      const mountedRef = useRef(true)
      const focusOnOpenRef = useRef(false)
      const restoreFocusRef = useRef(false)
      const probingRef = useRef(false)
      const messageKey = String(messageId).replace(/[^A-Za-z0-9_-]/g, '')
      const noteId = `dshcr-attachments-${messageKey}`
      const tipId = `dshcr-tooltip-${messageKey}`
      const retractReasonId = `dshcr-retract-reason-${messageKey}`
      const editReasonId = `dshcr-edit-reason-${messageKey}`
      const saveReasonId = `dshcr-save-reason-${messageKey}`

      useEffect(() => {
        mountedRef.current = true
        return () => { mountedRef.current = false }
      }, [])

      const composerCode = composer === 'draft' ? 'draft' : composer === 'busy' ? 'composer-busy' : null
      const composerText = composer === 'draft' ? tr(t, 'notice.draft')
        : composer === 'busy' ? tr(t, 'notice.composerBusy') : null
      const composerShortText = composer === 'draft' ? tr(t, 'inline.draft')
        : composer === 'busy' ? tr(t, 'inline.composerBusy') : null
      const blockedCode = inFlight ? 'operation-in-flight'
        : running ? 'session-busy'
          : composerCode !== null ? composerCode
            : anotherEditing ? 'another-edit'
              : inspecting !== null ? 'inspecting' : null
      const blockedText = inFlight ? tr(t, 'notice.inFlight')
        : running ? tr(t, 'notice.busy')
          : composerText !== null ? composerText
            : anotherEditing ? tr(t, 'notice.anotherEdit')
              : inspecting !== null ? tr(t, 'notice.inspecting') : null

      const tipOpen = tip !== null
      useEffect(() => {
        if (!tipOpen || typeof window === 'undefined') return undefined
        function hide() { setTip(null) }
        function onKey(event) {
          if (event.key === 'Escape') setTip(null)
        }
        window.addEventListener('scroll', hide, true)
        window.addEventListener('resize', hide)
        window.addEventListener('pointerdown', hide, true)
        window.addEventListener('keydown', onKey, true)
        return () => {
          window.removeEventListener('scroll', hide, true)
          window.removeEventListener('resize', hide)
          window.removeEventListener('pointerdown', hide, true)
          window.removeEventListener('keydown', onKey, true)
        }
      }, [tipOpen])

      useLayoutEffect(() => {
        if (!editing || !focusOnOpenRef.current) return
        const input = textareaRef.current
        if (!input) return
        input.focus()
        try { input.setSelectionRange(input.value.length, input.value.length) } catch { /* length can change in tests */ }
        focusOnOpenRef.current = false
      }, [editing])

      useLayoutEffect(() => {
        if (editing || !restoreFocusRef.current) return
        restoreFocusRef.current = false
        const button = groupRef.current?.querySelector?.('[data-action="edit"]')
        if (button && typeof button.focus === 'function') button.focus()
      }, [editing])

      useLayoutEffect(() => {
        if (!editing) return
        const input = textareaRef.current
        if (!input || typeof window === 'undefined') return
        input.style.height = 'auto'
        const minimum = 42
        const maximum = Math.max(minimum, Math.min(Math.floor(window.innerHeight * 0.45), 360))
        const measured = input.scrollHeight || minimum
        input.style.height = `${Math.max(minimum, Math.min(measured, maximum))}px`
        input.style.overflowY = measured > maximum ? 'auto' : 'hidden'
      }, [editing, editor?.text])

      function showTip(element, text, action) {
        if (!element || !text) return
        const style = tooltipPosition(element)
        if (!style) return
        setTip({ text, style, action })
      }

      function hideTip() {
        setTip(current => current === null ? current : null)
      }

      function hideTipAfterLeave(event) {
        const element = event.currentTarget
        if (element && typeof document !== 'undefined' && document.activeElement === element) return
        hideTip()
      }

      function hideTipAfterBlur(event) {
        const element = event.currentTarget
        if (element && typeof element.matches === 'function' && element.matches(':hover')) return
        hideTip()
      }

      async function probeEditability() {
        if (editUnavailable || blockedCode !== null || probingRef.current) return
        probingRef.current = true
        try {
          const editable = await probeEdit(sessionId, messageId)
          if (!mountedRef.current) return
          if (!editable) {
            setEditUnavailable(true)
            const button = editButtonRef.current
            setTip(current => {
              if (!current || current.action !== 'edit' || !button) return current
              const style = tooltipPosition(button)
              return style ? { ...current, text: tr(t, 'editUnavailableNoText'), style } : current
            })
          }
        } catch {
          // A hover probe is only a hint; the action itself validates again.
        } finally {
          probingRef.current = false
        }
      }

      async function openAction(kind) {
        if (blockedCode !== null) return
        if (kind === 'edit' && editUnavailable) return
        hideTip()
        setInspecting(kind)
        try {
          const info = await inspect(sessionId, messageId)
          if (!mountedRef.current) return
          setInspecting(null)
          if (kind === 'edit') {
            if (typeof info.text !== 'string' || info.text.trim().length === 0) {
              setEditUnavailable(true)
              showTip(editButtonRef.current, tr(t, 'editUnavailableNoText'), 'edit')
              return
            }
            if (editOps.open(sessionId, messageId, info) === false) {
              showTip(editButtonRef.current, tr(t, 'notice.anotherEdit'), 'edit')
              return
            }
            focusOnOpenRef.current = true
          } else {
            setConfirm({ info, stage: 'ready' })
          }
        } catch (error) {
          if (!mountedRef.current) return
          setInspecting(null)
          const code = error && typeof error.code === 'string' ? error.code : 'unknown'
          notify(code)
        }
      }

      async function submitConfirm() {
        if (!confirm || confirm.stage === 'working') return
        const current = confirm
        setConfirm(previous => previous ? { ...previous, stage: 'working' } : previous)
        await perform('retract', sessionId, messageId, { planToken: current.info.planToken })
        if (!mountedRef.current) return
        setConfirm(null)
      }

      function closeConfirm() {
        setConfirm(current => current && current.stage === 'working' ? current : null)
      }

      function cancelEdit() {
        if (working) return
        hideTip()
        restoreFocusRef.current = true
        editOps.close(sessionId, messageId)
      }

      function editBlockReason() {
        if (inFlight) return tr(t, 'notice.inFlight')
        if (running) return tr(t, 'notice.busy')
        if (composerText !== null) return composerText
        if (editor !== undefined && editor.text.trim().length === 0) return tr(t, 'error.invalidText')
        return null
      }

      function isComposing(event) {
        const native = event.nativeEvent
        return Boolean(native && (native.isComposing || native.keyCode === 229))
      }

      function handleEditorKeyDown(event) {
        if (isComposing(event)) return
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          cancelEdit()
          return
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          if (working) return
          const reason = editBlockReason()
          if (reason !== null) {
            showTip(saveButtonRef.current, reason, 'save')
            return
          }
          void editOps.submit(sessionId, messageId)
        }
      }

      if (origin === 'subagent' || origin === 'side' || archived) return null

      let tooltip = null
      if (tip !== null) {
        const node = h('div', {
          id: tipId,
          className: 'dshcr-tooltip',
          role: 'tooltip',
          style: tip.style,
        }, tip.text)
        tooltip = documentPortal ? h(documentPortal, null, node) : node
      }

      if (editing && editor !== undefined) {
        const emptyText = editor.text.trim().length === 0
        const stateCode = working ? null : inFlight ? 'operation-in-flight' : running ? 'session-busy' : composerCode
        const stateFullText = working ? null : inFlight ? tr(t, 'notice.inFlight') : running ? tr(t, 'notice.busy') : composerText
        const stateShortText = working ? tr(t, 'editor.saving') : inFlight ? tr(t, 'inline.inFlight') : running ? tr(t, 'inline.busy') : composerShortText
        const saveReason = stateFullText || (emptyText ? tr(t, 'error.invalidText') : null)
        const saveInactive = stateCode !== null || emptyText
        const warningText = tr(t, 'confirm.toolWarning')
        const leadingIsWarning = stateCode !== null || editor.info.hasToolEffects
        const leadingText = stateShortText
          || (editor.info.hasToolEffects ? tr(t, 'inline.toolWarning') : tr(t, 'inline.hint'))
        const leadingTip = stateFullText || (editor.info.hasToolEffects ? warningText : null)
        const leadingProps = leadingIsWarning
          ? {
            className: 'dshcr-rowWarning',
            tabIndex: 0,
            onPointerEnter(event) { showTip(event.currentTarget, leadingTip, 'warning') },
            onPointerLeave: hideTipAfterLeave,
            onFocus(event) { showTip(event.currentTarget, leadingTip, 'warning') },
            onBlur: hideTipAfterBlur,
            onClick(event) { showTip(event.currentTarget, leadingTip, 'warning') },
          }
          : { className: 'dshcr-rowHint' }
        const leading = h('span', leadingProps,
          leadingIsWarning ? h(WarningIcon) : null,
          leadingText)
        const attachments = Number(editor.info.attachmentCount) || 0
        const attachmentText = attachments === 1
          ? tr(t, 'countAttachmentOne')
          : tr(t, 'countAttachmentMany', { count: attachments })
        const saveDescription = saveReason || (working ? tr(t, 'editor.saving') : null)
        const saveTip = working ? tr(t, 'editor.saving') : saveReason || tr(t, 'editor.save')
        const saveButton = h('button', {
          ref: saveButtonRef,
          type: 'button',
          className: 'dshcr-rowBtn dshcr-rowBtnPrimary',
          'aria-disabled': working || saveInactive ? 'true' : undefined,
          'aria-describedby': [
            saveDescription ? saveReasonId : null,
            tip !== null && tip.action === 'save' && !saveDescription ? tipId : null,
          ].filter(Boolean).join(' ') || undefined,
          'data-dshcr-save': '',
          'data-blocked': saveInactive || working ? 'true' : 'false',
          onPointerEnter(event) { showTip(event.currentTarget, saveTip, 'save') },
          onPointerLeave: hideTipAfterLeave,
          onFocus(event) { showTip(event.currentTarget, saveTip, 'save') },
          onBlur: hideTipAfterBlur,
          onClick(event) {
            if (working) return
            if (saveInactive) {
              showTip(event.currentTarget, saveTip, 'save')
              return
            }
            void editOps.submit(sessionId, messageId)
          },
        }, working ? tr(t, 'editor.saving') : tr(t, 'editor.save'))
        return h(React.Fragment, null,
          h('span', {
            ref: groupRef,
            className: 'dshcr-actions dshcr-actionsEditing',
            'data-dshcr-editing': 'true',
            'data-action-ongoing': '',
            onKeyDown(event) {
              if (event.key !== 'Escape' || isComposing(event)) return
              event.preventDefault()
              event.stopPropagation()
              cancelEdit()
            },
          },
          h('textarea', {
            ref: textareaRef,
            className: 'dshcr-inlineTextarea',
            value: editor.text,
            rows: 1,
            maxLength: 12000,
            spellCheck: false,
            readOnly: working,
            'aria-label': tr(t, 'editor.label'),
            'aria-busy': working ? 'true' : undefined,
            'aria-describedby': attachments > 0 ? noteId : undefined,
            placeholder: tr(t, 'editor.placeholder'),
            onChange(event) { editOps.update(sessionId, messageId, { text: event.target.value }) },
            onKeyDown: handleEditorKeyDown,
          }),
          attachments > 0
            ? h('span', { id: noteId, className: 'dshcr-visuallyHidden' },
              tr(t, 'editor.attachments', { count: attachments, attachmentText }))
            : null,
          saveDescription
            ? h('span', { id: saveReasonId, className: 'dshcr-visuallyHidden' }, saveDescription)
            : null,
          h('span', { className: 'dshcr-editBar' },
            leading,
            h('button', {
              type: 'button',
              className: 'dshcr-rowBtn',
              'aria-disabled': working ? 'true' : undefined,
              onClick: cancelEdit,
            }, tr(t, 'cancel')),
            saveButton)),
          tooltip)
      }

      const retractLabel = blockedText || tr(t, 'action.retractTitle')
      const editReason = blockedText || (editUnavailable ? tr(t, 'editUnavailableNoText') : null)
      const editLabel = editReason || tr(t, 'action.editTitle')

      function actionButton(kind, labelKey, tooltipText, Icon) {
        const unavailable = blockedCode !== null || (kind === 'edit' && editUnavailable)
        const reasonId = kind === 'edit' ? editReasonId : retractReasonId
        const reason = kind === 'edit' ? editReason : blockedText
        return h('button', {
          ref: kind === 'edit' ? editButtonRef : undefined,
          type: 'button',
          className: 'dshcr-action',
          'aria-label': tr(t, labelKey),
          'aria-disabled': unavailable ? 'true' : undefined,
          'aria-describedby': [
            reason ? reasonId : null,
            tip !== null && tip.action === kind && !reason ? tipId : null,
          ].filter(Boolean).join(' ') || undefined,
          'data-action': kind,
          'data-blocked': unavailable ? 'true' : 'false',
          onPointerEnter(event) {
            showTip(event.currentTarget, tooltipText, kind)
            if (kind === 'edit') void probeEditability()
          },
          onPointerLeave: hideTipAfterLeave,
          onFocus(event) {
            showTip(event.currentTarget, tooltipText, kind)
            if (kind === 'edit') void probeEditability()
          },
          onBlur: hideTipAfterBlur,
          onClick(event) {
            if (unavailable) {
              showTip(event.currentTarget, tooltipText, kind)
              return
            }
            void openAction(kind)
          },
        }, h(Icon))
      }

      let modal = null
      if (confirm !== null) {
        const info = confirm.info
        const confirmWorking = confirm.stage === 'working'
        const turns = Number(info.turns) || 0
        const messages = Number(info.messages) || 0
        const body = tr(t, 'confirm.body', {
          turns,
          messages,
          turnText: turns === 1 ? tr(t, 'countTurnOne') : tr(t, 'countTurnMany', { count: turns }),
          messageText: messages === 1 ? tr(t, 'countMessageOne') : tr(t, 'countMessageMany', { count: messages }),
        })
        modal = h(ModalFrame, {
          documentPortal,
          title: tr(t, 'confirm.title'),
          busy: confirmWorking,
          onCancel: closeConfirm,
          closeLabel: tr(t, 'close'),
          footer: [
            h('button', {
              key: 'cancel',
              type: 'button',
              className: 'dshcr-btn',
              disabled: confirmWorking,
              'data-autofocus': '',
              onClick: closeConfirm,
            }, tr(t, 'cancel')),
            h('button', {
              key: 'confirm',
              type: 'button',
              className: 'dshcr-btn dshcr-btnDanger',
              disabled: confirmWorking || inFlight,
              onClick() { void submitConfirm() },
            }, confirmWorking ? tr(t, 'confirm.working') : tr(t, 'confirm.action')),
          ],
        },
        h('p', null, body),
        info.hasToolEffects ? h(WarningNote, null, tr(t, 'confirm.toolWarning')) : null)
      }

      return h(React.Fragment, null,
        h('span', {
          ref: groupRef,
          className: 'dshcr-actions',
          'data-busy': inspecting !== null ? 'true' : 'false',
        },
        blockedText
          ? h('span', { id: retractReasonId, className: 'dshcr-visuallyHidden' }, blockedText)
          : null,
        editReason
          ? h('span', { id: editReasonId, className: 'dshcr-visuallyHidden' }, editReason)
          : null,
        actionButton('retract', 'action.retract', retractLabel, RetractIcon),
        actionButton('edit', 'action.edit', editLabel, EditIcon)),
        tooltip,
        modal)
    }

    function noticeText(t, notice) {
      if (notice.kind === 'error') return tr(t, errorKey(notice.code))
      const suffix = notice.sourceArchived === false ? 'NotArchived' : ''
      return tr(t, notice.action === 'edit' ? `success.edit${suffix}` : `success.retract${suffix}`)
    }

    function NoticeOverlay(props) {
      const { t, useNotice, dismissNotice, viewOriginal } = props
      const documentPortal = typeof props.useDocumentPortal === 'function' ? props.useDocumentPortal() : null
      const notice = useNotice(value => value)
      if (notice === null) return null
      const content = h('div', {
        className: `dshcr-toast${notice.kind === 'error' ? ' dshcr-toastError' : ''}`,
        role: notice.kind === 'error' ? 'alert' : 'status',
        'aria-live': notice.kind === 'error' ? 'assertive' : 'polite',
      },
      h('span', { className: 'dshcr-toastText' }, noticeText(t, notice)),
      notice.kind === 'success' && notice.sourceId
        ? h('button', {
          type: 'button',
          className: 'dshcr-toastAction',
          onClick() { viewOriginal(notice.sourceId) },
        }, tr(t, 'viewOriginal'))
        : null,
      h('button', {
        type: 'button',
        className: 'dshcr-toastClose',
        'aria-label': tr(t, 'dismiss'),
        title: tr(t, 'dismiss'),
        onClick: dismissNotice,
      }, h(CloseIcon)))
      const layer = h('div', { className: 'dshcr-toastLayer' }, content)
      return documentPortal ? h(documentPortal, null, layer) : layer
    }

    const inject = ['slots', 'locale', 'sessions', 'uiWorkspace']

    function apply(ctx) {
      let disposed = false
      let noticeTimer = null
      let noticeSerial = 0
      const noticeStore = createSnapshotStore(null)
      const inFlightStore = createSnapshotStore(new Set())
      let inFlight = new Set()
      const editStore = createSnapshotStore(new Map())
      let edits = new Map()
      const probeCache = new Map()
      const PROBE_CACHE_LIMIT = 256
      const STALE_EDIT_CODES = new Set([
        'session-not-found', 'message-not-found', 'unsupported-message', 'message-unavailable',
      ])

      function setInFlight(next) {
        inFlight = next
        inFlightStore.set(next)
      }

      function setEdits(next) {
        edits = next
        editStore.set(next)
      }

      function clearEditsForSession(sessionId) {
        const prefix = `${sessionId}\u0000`
        let changed = false
        const next = new Map(edits)
        for (const key of edits.keys()) {
          if (key.startsWith(prefix)) {
            next.delete(key)
            changed = true
          }
        }
        if (changed) setEdits(next)
      }

      function openEditor(sessionId, messageId, info) {
        const linePrefix = `${sessionId}\u0000`
        const nextKey = editorKey(sessionId, messageId)
        for (const existingKey of edits.keys()) {
          if (existingKey !== nextKey && existingKey.startsWith(linePrefix)) return false
        }
        const next = new Map(edits)
        next.set(nextKey, {
          info,
          text: typeof info.text === 'string' ? info.text : '',
          stage: 'ready',
        })
        setEdits(next)
        return true
      }

      function updateEditor(sessionId, messageId, patch) {
        const key = editorKey(sessionId, messageId)
        const current = edits.get(key)
        if (current === undefined || current.stage === 'working') return
        const next = new Map(edits)
        next.set(key, { ...current, ...patch })
        setEdits(next)
      }

      function closeEditor(sessionId, messageId) {
        const key = editorKey(sessionId, messageId)
        const current = edits.get(key)
        if (current === undefined || current.stage === 'working') return
        const next = new Map(edits)
        next.delete(key)
        setEdits(next)
      }

      async function submitEditor(sessionId, messageId) {
        const key = editorKey(sessionId, messageId)
        const current = edits.get(key)
        if (current === undefined || current.stage === 'working') return
        if (current.text.trim().length === 0) return
        const started = new Map(edits)
        started.set(key, { ...current, stage: 'working' })
        setEdits(started)
        const outcome = await perform('edit', sessionId, messageId, {
          planToken: current.info.planToken,
          text: current.text,
        })
        if (disposed) return
        if (outcome.ok) {
          clearEditsForSession(sessionId)
          return
        }
        const live = edits.get(key)
        if (live === undefined) return
        if (outcome.code === 'session-changed') {
          try {
            const fresh = await inspect(sessionId, messageId)
            if (disposed) return
            const latest = edits.get(key)
            if (latest === undefined) return
            const next = new Map(edits)
            next.set(key, { ...latest, info: fresh, stage: 'ready' })
            setEdits(next)
            return
          } catch (refreshError) {
            if (disposed) return
            const refreshCode = refreshError && typeof refreshError.code === 'string' ? refreshError.code : ''
            const latest = edits.get(key)
            if (latest === undefined) return
            if (STALE_EDIT_CODES.has(refreshCode)) {
              const next = new Map(edits)
              next.delete(key)
              setEdits(next)
              return
            }
          }
        }
        const currentAfter = edits.get(key)
        if (currentAfter === undefined) return
        if (STALE_EDIT_CODES.has(outcome.code)) {
          const next = new Map(edits)
          next.delete(key)
          setEdits(next)
        } else if (currentAfter.stage === 'working') {
          const next = new Map(edits)
          next.set(key, { ...currentAfter, stage: 'ready' })
          setEdits(next)
        }
      }

      const editOps = {
        open: openEditor,
        update: updateEditor,
        close: closeEditor,
        submit: submitEditor,
      }

      function clearNoticeTimer() {
        if (noticeTimer !== null) {
          clearTimeout(noticeTimer)
          noticeTimer = null
        }
      }

      function dismissNotice() {
        clearNoticeTimer()
        noticeStore.set(null)
      }

      function publishNotice(notice) {
        if (disposed) return
        clearNoticeTimer()
        noticeSerial += 1
        const value = { serial: noticeSerial, ...notice }
        noticeStore.set(value)
        noticeTimer = setTimeout(() => {
          if (noticeStore.getSnapshot()?.serial === noticeSerial) noticeStore.set(null)
          noticeTimer = null
        }, NOTICE_MS)
      }

      function notify(code) {
        publishNotice({ kind: 'error', code: typeof code === 'string' && code.length > 0 ? code : 'unknown' })
      }

      function viewedSession() {
        try {
          const list = ctx.sessions?.list?.getSnapshot?.()
          if (!list || typeof list.byId !== 'object' || list.byId === null) return undefined
          const row = Object.values(list.byId).find(row => (row?.retainedBy?.mainView ?? 0) > 0)
          return row === undefined ? undefined : { id: row.id, blank: row.blank === true }
        } catch {
          return undefined
        }
      }

      function waitForListed(sessionId, timeoutMs) {
        return new Promise(resolve => {
          let settled = false
          let unsubscribe = () => {}
          let timer = null
          function finish(value) {
            if (settled) return
            settled = true
            if (timer !== null) clearTimeout(timer)
            unsubscribe()
            resolve(value)
          }
          try {
            const list = ctx.sessions?.list
            if (!list || typeof list.getSnapshot !== 'function' || typeof list.subscribe !== 'function') {
              finish(true)
              return
            }
            if (list.getSnapshot().byId?.[sessionId] !== undefined) {
              finish(true)
              return
            }
            unsubscribe = list.subscribe(() => {
              if (list.getSnapshot().byId?.[sessionId] !== undefined) finish(true)
            })
            timer = setTimeout(() => {
              finish(list.getSnapshot().byId?.[sessionId] !== undefined)
            }, timeoutMs)
          } catch {
            finish(false)
          }
        })
      }

      function openOriginal(sessionId) {
        dismissNotice()
        if (typeof sessionId !== 'string' || sessionId.length === 0) return
        try {
          ctx.uiWorkspace.openSession(sessionId)
        } catch (error) {
          ctx.logger?.error?.('conversation-rewind: could not open original session', error)
          notify('open-failed')
        }
      }

      async function inspect(sessionId, messageId) {
        return postJson('inspect', { sessionId, messageId })
      }

      async function probeEdit(sessionId, messageId) {
        const key = editorKey(sessionId, messageId)
        if (probeCache.has(key)) return probeCache.get(key)
        const info = await inspect(sessionId, messageId)
        const editable = typeof info.text === 'string' && info.text.trim().length > 0
        if (probeCache.size >= PROBE_CACHE_LIMIT) {
          probeCache.delete(probeCache.keys().next().value)
        }
        probeCache.set(key, editable)
        return editable
      }

      async function perform(kind, sessionId, messageId, extra) {
        if (inFlight.has(sessionId)) {
          notify('operation-in-flight')
          return { ok: false, code: 'operation-in-flight' }
        }
        setInFlight(new Set([...inFlight, sessionId]))
        const wasViewingSource = viewedSession()?.id === sessionId
        try {
          const value = await postJson(kind, { sessionId, messageId, ...extra })
          if (disposed) return { ok: true, value }
          clearEditsForSession(sessionId)

          let sourceArchived = value.sourceArchived !== false
          if (!sourceArchived) {
            try {
              await ctx.uiWorkspace.archiveSession(sessionId, { stopActivity: true })
              sourceArchived = true
            } catch (error) {
              ctx.logger?.error?.('conversation-rewind: source archive retry failed', error)
            }
          }

          await waitForListed(value.newSessionId, 8000)
          if (disposed) return { ok: true, value }

          const viewed = viewedSession()
          // DSH 0.4.1 auto-opens a workspace blank session after archiving the
          // current one. Still open the successor over that automatic blank,
          // but leave a nonblank session the user chose alone.
          const shouldOpen = viewed === undefined || viewed.id === sessionId
            || (wasViewingSource && (viewed.id === value.newSessionId || viewed.blank))
          if (shouldOpen) {
            try {
              ctx.uiWorkspace.openSession(value.newSessionId)
            } catch (error) {
              ctx.logger?.error?.('conversation-rewind: could not open successor session', error)
              notify('open-failed')
            }
          }

          publishNotice({
            kind: 'success',
            action: kind,
            sourceId: sessionId,
            newSessionId: value.newSessionId,
            sourceArchived,
          })
          return { ok: true, value: { ...value, sourceArchived } }
        } catch (error) {
          const code = error && typeof error.code === 'string' && error.code.length > 0 ? error.code : 'unknown'
          ctx.logger?.error?.(`conversation-rewind: ${kind} failed`, error)
          if (!disposed) notify(code)
          return { ok: false, code }
        } finally {
          if (!disposed) setInFlight(new Set([...inFlight].filter(id => id !== sessionId)))
        }
      }

      ctx.effect(() => {
        const tag = document.createElement('style')
        tag.setAttribute('data-plugin', 'dsh-conversation-rewind')
        tag.textContent = CSS
        document.head.appendChild(tag)
        return () => { tag.remove() }
      }, 'conversation-rewind: styles')

      ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'conversation-rewind: locale')

      ctx.effect(() => ctx.slots.inject('conversation.chat.user-actions', () => ctx.slots.register({
        name: 'conversation.chat.user-actions',
        id: 'conversation-rewind-actions',
        order: 90,
        locale: NS,
        inject: () => ({
          hooks: { inFlight: inFlightStore, edits: editStore },
          inspect,
          probeEdit,
          perform,
          notify,
          editOps,
        }),
      }, MessageActions)), 'conversation-rewind: message actions')

      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'conversation-rewind-notice',
        locale: NS,
        inject: () => ({
          hooks: { notice: noticeStore },
          dismissNotice,
          viewOriginal: openOriginal,
        }),
      }, NoticeOverlay)), 'conversation-rewind: notice overlay')

      ctx.effect(() => () => {
        disposed = true
        clearNoticeTimer()
        noticeStore.set(null)
        inFlightStore.set(new Set())
        inFlight = new Set()
        setEdits(new Map())
        probeCache.clear()
      }, 'conversation-rewind: request lifetime')
    }

    exports.apply = apply
    exports.inject = inject
    return exports
  },
})
