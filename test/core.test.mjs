import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CoreError,
  analyzeTarget,
  buildEditedContent,
  cleanSelection,
  countAttachments,
  extractEditableText,
  hasOpenTurn,
  latestTitleOf,
  locateTarget,
  planTokenOf,
  pickModelSelection,
} from '../lib/core.js'

function event(type, data = {}, extra = {}) {
  return {
    type,
    seq: event.seq++,
    time: 1_700_000_000_000 + event.seq,
    data,
    ...(type === 'user/message' ? { surfaceOp: 'append' } : {}),
    ...extra,
  }
}
event.seq = 0

function reset() {
  event.seq = 0
}

function user(id, text = id, extraContent = []) {
  return event('user/message', {
    id,
    role: 'user',
    source: { kind: 'user' },
    content: [{ type: 'text', text }, ...extraContent],
  })
}

function fixture() {
  reset()
  return [
    event('turn/start', { turn: 1 }),
    user('u1', 'first'),
    event('assistant/message', { message: { id: 'a1' }, turn: 1, step: 1, stream: [] }),
    event('turn/end', { turn: 1, reason: { kind: 'completed' } }),
    event('request/header', {
      reason: 'series',
      header: { config: { provider: 'p', model: 'm', reasoningEffort: 'high' } },
    }),
    event('turn/start', { turn: 2 }),
    user('u2', 'second', [
      { type: 'image', attachment: { attachmentId: 'img-1' } },
      { type: 'file', attachment: { attachmentId: 'file-1', name: 'a.txt', bytes: 3 } },
    ]),
    event('tool/call', { turn: 2, step: 1, callId: 'c1', name: 'bash', arguments: '{}' }),
    event('tool/result', { turn: 2, step: 1, message: { role: 'tool' } }),
    event('assistant/message', { message: { id: 'a2' }, turn: 2, step: 1, stream: [] }),
    event('turn/end', { turn: 2, reason: { kind: 'completed' } }),
    event('turn/start', { turn: 3 }),
    user('u3', 'third'),
    event('assistant/message', { message: { id: 'a3' }, turn: 3, step: 1, stream: [] }),
    event('turn/end', { turn: 3, reason: { kind: 'completed' } }),
  ]
}

test('locates a turn-initial message and extends the cut over standalone events', () => {
  const events = fixture()
  const located = locateTarget(events, 'u2')
  assert.equal(located.ok, true)
  assert.equal(located.firstMessage, false)
  assert.equal(events[located.boundaryIndex].type, 'request/header')
  assert.equal(events[located.turnStartIndex].data.turn, 2)
})

test('analyzes counts, attachments, tool effects and source watermark', () => {
  const events = fixture()
  const analyzed = analyzeTarget(events, 'u2')
  assert.equal(analyzed.ok, true)
  assert.equal(analyzed.info.text, 'second')
  assert.equal(analyzed.info.attachmentCount, 2)
  assert.equal(analyzed.info.hasToolEffects, true)
  assert.equal(analyzed.info.turns, 2)
  assert.equal(analyzed.info.messages, 2)
  assert.equal(analyzed.info.firstMessage, false)
  assert.equal(analyzed.info.sourceSeq, events.at(-1).seq)
  assert.equal(analyzed.info.planToken, planTokenOf(analyzed.info))
  assert.equal(analyzed.info.planToken, `0:${events[4].seq}:${events[6].seq}:2:2:1`)
})

test('the plan token ignores a trailing standalone event such as a title update', () => {
  const events = fixture()
  const before = analyzeTarget(events, 'u2').info.planToken
  reset()
  event.seq = events.at(-1).seq + 1
  const titleUpdate = event('session/title', {
    title: 'renamed',
    messageSeqs: [],
    source: { kind: 'user' },
  })
  const after = analyzeTarget([...events, titleUpdate], 'u2').info.planToken
  assert.equal(after, before)
  assert.notEqual(analyzeTarget([...events, titleUpdate], 'u2').info.sourceSeq, events.at(-1).seq)
})

test('reads the latest logged title with its source', () => {
  const fallback = event('session/title', {
    title: 'Initial title',
    messageSeqs: [1],
    source: { kind: 'fallback' },
  })
  const manual = event('session/title', {
    title: 'Pinned title',
    messageSeqs: [],
    source: { kind: 'user' },
  })
  assert.deepEqual(latestTitleOf([fallback, manual]), { title: 'Pinned title', sourceKind: 'user' })

  const generated = event('session/title', {
    title: 'Generated title',
    messageSeqs: [1],
    source: { kind: 'provider', provider: 'session-title-all-prompts-llm' },
  })
  assert.deepEqual(latestTitleOf([fallback, generated]), { title: 'Generated title', sourceKind: 'provider' })
  assert.equal(latestTitleOf([]), undefined)
  assert.equal(latestTitleOf([event('turn/start', { turn: 1 })]), undefined)
})

test('the first user message has no completed prefix and uses the blank-child path', () => {
  const events = fixture()
  const analyzed = analyzeTarget(events, 'u1')
  assert.equal(analyzed.ok, true)
  assert.equal(analyzed.info.firstMessage, true)
  assert.equal(analyzed.info.boundaryIndex, -1)
  assert.equal(analyzed.info.turns, 3)
  assert.equal(analyzed.info.messages, 3)
  assert.equal(analyzed.info.hasToolEffects, true)
})

test('rejects synthetic, missing and out-of-turn messages', () => {
  const events = fixture()
  assert.deepEqual(locateTarget(events, 'missing'), { ok: false, code: 'message-not-found' })

  reset()
  const outside = [
    event('turn/start', { turn: 1 }),
    user('u1'),
    event('turn/end', { turn: 1 }),
    user('orphan'),
    event('turn/start', { turn: 2 }),
    user('u2'),
    event('turn/end', { turn: 2 }),
  ]
  assert.deepEqual(locateTarget(outside, 'orphan'), { ok: false, code: 'message-unavailable' })

  reset()
  const retry = [
    event('turn/start', { turn: 1 }),
    event('user/message', {
      id: 'retry-1',
      role: 'user',
      source: { kind: 'retry' },
      content: [],
    }),
    event('turn/end', { turn: 1 }),
  ]
  assert.deepEqual(locateTarget(retry, 'retry-1'), { ok: false, code: 'unsupported-message' })
})

test('detects an open Turn', () => {
  reset()
  assert.equal(hasOpenTurn([
    event('turn/start', { turn: 1 }),
    event('turn/end', { turn: 1 }),
  ]), false)
  assert.equal(hasOpenTurn([
    event('turn/start', { turn: 1 }),
    event('turn/end', { turn: 1 }),
    event('turn/start', { turn: 2 }),
  ]), true)
  assert.equal(hasOpenTurn([]), false)
})

test('replaces text in place and keeps every non-text block', () => {
  const image = { type: 'image', attachment: { attachmentId: 'img' } }
  const file = { type: 'file', attachment: { attachmentId: 'file' } }
  const content = [image, { type: 'text', text: 'old' }, { type: 'text', text: 'more' }, file]
  const edited = buildEditedContent(content, 'new text')
  assert.deepEqual(edited, [image, { type: 'text', text: 'new text' }, file])
  assert.notEqual(edited, content)
  assert.notEqual(edited[1], content[1])
  assert.equal(countAttachments(edited), 2)
  assert.equal(extractEditableText(content), 'old\nmore')
})

test('inserts text ahead of attachment-only content and refuses blank edits', () => {
  const image = { type: 'image', attachment: { attachmentId: 'img' } }
  assert.deepEqual(buildEditedContent([image], 'caption'), [{ type: 'text', text: 'caption' }, image])
  assert.deepEqual(buildEditedContent([], 'caption'), [{ type: 'text', text: 'caption' }])
  assert.throws(() => buildEditedContent([image], '   '), error =>
    error instanceof CoreError && error.code === 'invalid-text')
  assert.throws(() => buildEditedContent([image], 42), error =>
    error instanceof CoreError && error.code === 'invalid-text')
})

test('selects the latest request model and falls back when no request exists', () => {
  reset()
  const events = [
    event('request/header', {
      reason: 'initial',
      header: { config: { provider: 'first', model: 'one' } },
    }),
    event('request/header', {
      reason: 'change',
      header: { config: { provider: 'second', model: 'two', reasoningEffort: 'medium', maxTokens: 99 } },
    }),
  ]
  assert.deepEqual(pickModelSelection(events, { provider: 'fallback', model: 'x' }), {
    provider: 'second',
    model: 'two',
    reasoningEffort: 'medium',
  })
  assert.deepEqual(pickModelSelection([], { provider: 'fallback', model: 'x', temperature: 0.1 }), {
    provider: 'fallback',
    model: 'x',
  })
  assert.equal(pickModelSelection([], { provider: '', model: 'x' }), undefined)
  assert.equal(cleanSelection(null), undefined)
})

test('uses a newer explicit model selection even when it has not reached a request', () => {
  reset()
  const withSelection = [
    event('request/header', {
      reason: 'initial',
      header: { config: { provider: 'first', model: 'one' } },
    }),
    event('model/selection', { provider: 'second', model: 'two', reasoningEffort: 'high' }),
  ]
  assert.deepEqual(pickModelSelection(withSelection, undefined), {
    provider: 'second',
    model: 'two',
    reasoningEffort: 'high',
  })
  reset()
  const withLaterRequest = [
    event('model/selection', { provider: 'second', model: 'two' }),
    event('request/header', {
      reason: 'change',
      header: { config: { provider: 'third', model: 'three' } },
    }),
  ]
  assert.deepEqual(pickModelSelection(withLaterRequest, undefined), {
    provider: 'third',
    model: 'three',
  })
})
