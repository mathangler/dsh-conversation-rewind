/**
 * Pure Session-log helpers shared by the Host service and its unit tests.
 *
 * A rewind is anchored before the Turn that carries the selected user message.
 * Session logs are append-only, so the active conversation is replaced by a
 * forked child instead of mutating the source log.
 */

/** Error with a stable, client-facing code. */
export class CoreError extends Error {
  /**
   * @param {string} code stable error code.
   * @param {string} message diagnostic text.
   */
  constructor(code, message) {
    super(message)
    this.name = 'CoreError'
    this.code = code
  }
}

function isAppendUserMessage(event) {
  return event?.type === 'user/message'
    && (event.surfaceOp === undefined || event.surfaceOp === 'append')
}

function lastIndex(events, predicate, before = events.length) {
  for (let index = Math.min(before, events.length) - 1; index >= 0; index -= 1) {
    if (predicate(events[index], index)) return index
  }
  return -1
}

/**
 * Locate the selected user message and the Turn that carries it.
 * @param {readonly any[]} events Session events in sequence order.
 * @param {string} messageId durable user-message id.
 * @returns {{ok: true, targetIndex: number, turnStartIndex: number, boundaryIndex: number, firstMessage: boolean} | {ok: false, code: string}}
 */
export function locateTarget(events, messageId) {
  const targetIndex = events.findIndex(event =>
    isAppendUserMessage(event) && event.data?.id === messageId)
  if (targetIndex < 0) return { ok: false, code: 'message-not-found' }

  const target = events[targetIndex]
  if (target.data?.role !== 'user' || target.data?.source?.kind !== 'user') {
    return { ok: false, code: 'unsupported-message' }
  }

  const turnStartIndex = lastIndex(events, event => event.type === 'turn/start', targetIndex)
  if (turnStartIndex < 0) return { ok: false, code: 'message-unavailable' }
  for (let index = turnStartIndex + 1; index < targetIndex; index += 1) {
    if (events[index].type === 'turn/end') return { ok: false, code: 'message-unavailable' }
  }

  let boundaryIndex = lastIndex(events, event => event.type === 'turn/end', turnStartIndex)
  if (boundaryIndex < 0) {
    return { ok: true, targetIndex, turnStartIndex, boundaryIndex: -1, firstMessage: true }
  }

  // Include standalone bookkeeping between the previous Turn and this one,
  // stopping at the first queued input or the next Turn's start.
  for (let index = boundaryIndex + 1; index < turnStartIndex; index += 1) {
    const event = events[index]
    if ((event.type === 'user/message' && (event.surfaceOp === undefined || event.surfaceOp === 'append'))
      || event.type === 'agent/inbox/spliced') break
    boundaryIndex = index
  }
  return { ok: true, targetIndex, turnStartIndex, boundaryIndex, firstMessage: false }
}

/** @param {readonly any[]} events Session events in sequence order. */
export function hasOpenTurn(events) {
  const start = lastIndex(events, event => event.type === 'turn/start')
  const end = lastIndex(events, event => event.type === 'turn/end')
  return start >= 0 && start > end
}

/**
 * Read the latest logged title together with its provenance. Rewind copies
 * only user-owned titles: re-creating an automatic title through rename()
 * would change it into a user title and stop later automatic revisions.
 * @param {readonly any[]} events Session events in sequence order.
 * @returns {{title: string, sourceKind: 'fallback' | 'provider' | 'user'} | undefined}
 */
export function latestTitleOf(events) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'session/title') continue
    const title = event.data?.title
    const sourceKind = event.data?.source?.kind
    if (typeof title !== 'string' || title.length === 0) return undefined
    if (sourceKind !== 'fallback' && sourceKind !== 'provider' && sourceKind !== 'user') return undefined
    return { title, sourceKind }
  }
  return undefined
}

/**
 * Summarize what a rewind from the selected message would remove.
 * @param {readonly any[]} events Session events in sequence order.
 * @param {string} messageId selected durable user-message id.
 * @returns {{ok: true, info: Record<string, any>} | {ok: false, code: string}}
 */
export function analyzeTarget(events, messageId) {
  const located = locateTarget(events, messageId)
  if (!located.ok) return located
  const target = events[located.targetIndex]
  const from = located.firstMessage ? 0 : located.boundaryIndex + 1
  const removed = events.slice(from)
  const targetSeq = target.seq ?? located.targetIndex
  const boundarySeq = located.boundaryIndex >= 0 ? events[located.boundaryIndex].seq : -1
  const info = {
    targetIndex: located.targetIndex,
    turnStartIndex: located.turnStartIndex,
    boundaryIndex: located.boundaryIndex,
    targetSeq,
    boundarySeq,
    firstMessage: located.firstMessage,
    text: extractEditableText(target.data.content),
    attachmentCount: countAttachments(target.data.content),
    hasToolEffects: removed.some(event => event.type === 'tool/call' || event.type === 'tool/result'),
    turns: removed.filter(event => event.type === 'turn/start').length,
    messages: removed.filter(event => event.type === 'user/message'
      && (event.surfaceOp === undefined || event.surfaceOp === 'append')
      && event.data?.source?.kind === 'user').length,
    sourceSeq: events.at(-1)?.seq ?? -1,
  }
  info.planToken = planTokenOf(info)
  return { ok: true, info }
}

/**
 * Fingerprint the confirmation-relevant plan. Benign standalone events, such
 * as an asynchronous title update, may land after inspection without
 * changing anything the confirmation promised to remove.
 * @param {{boundarySeq: number, targetSeq: number, turns: number, messages: number, hasToolEffects: boolean, firstMessage: boolean}} info
 * @returns {string} opaque plan token checked again before execution.
 */
export function planTokenOf(info) {
  return [
    info.firstMessage ? 1 : 0,
    info.boundarySeq,
    info.targetSeq,
    info.turns,
    info.messages,
    info.hasToolEffects ? 1 : 0,
  ].join(':')
}

/** @param {readonly any[]} content message content blocks. */
export function extractEditableText(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

/** @param {readonly any[]} content message content blocks. */
export function countAttachments(content) {
  if (!Array.isArray(content)) return 0
  return content.filter(block => block && (block.type === 'image' || block.type === 'file')).length
}

/**
 * Replace the editable text while preserving every non-text block in order.
 * @param {readonly any[]} content original user-message content blocks.
 * @param {string} newText replacement text.
 * @returns {any[]} fresh content blocks for the successor user message.
 */
export function buildEditedContent(content, newText) {
  if (typeof newText !== 'string' || newText.trim().length === 0) {
    throw new CoreError('invalid-text', 'message text must not be empty')
  }
  const blocks = Array.isArray(content) ? content : []
  const output = []
  let inserted = false
  for (const block of blocks) {
    if (block?.type === 'text') {
      if (!inserted) {
        output.push({ type: 'text', text: newText })
        inserted = true
      }
      continue
    }
    output.push(block)
  }
  if (!inserted) output.unshift({ type: 'text', text: newText })
  return output
}

/**
 * Keep the source's selected model when creating the successor.
 * @param {readonly any[]} events source Session events.
 * @param {any} fallback selection used when the source has no request header yet.
 * @returns {{provider: string, model: string, reasoningEffort?: string} | undefined}
 */
export function pickModelSelection(events, fallback) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.type === 'model/selection') {
      const selected = cleanSelection(event.data)
      if (selected !== undefined) return selected
      continue
    }
    if (event.type !== 'request/header') continue
    const selection = cleanSelection(event.data?.header?.config)
    if (selection !== undefined) return selection
  }
  return cleanSelection(fallback)
}

/** @param {any} selection loose model selection. */
export function cleanSelection(selection) {
  if (selection === null || typeof selection !== 'object') return undefined
  if (typeof selection.provider !== 'string' || selection.provider.length === 0) return undefined
  if (typeof selection.model !== 'string' || selection.model.length === 0) return undefined
  return {
    provider: selection.provider,
    model: selection.model,
    ...(typeof selection.reasoningEffort === 'string' && selection.reasoningEffort.length > 0
      ? { reasoningEffort: selection.reasoningEffort }
      : {}),
  }
}
