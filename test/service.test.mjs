import test from 'node:test'
import assert from 'node:assert/strict'
import { ConversationRewindService } from '../lib/host.js'

function userMessage(seq, id, text) {
  return {
    seq,
    type: 'user/message',
    data: { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] },
  }
}

function twoTurnEvents() {
  return [
    { seq: 0, type: 'turn/start', data: {} },
    userMessage(1, 'm1', 'first question'),
    { seq: 2, type: 'assistant/message', data: {} },
    { seq: 3, type: 'turn/end', data: {} },
    { seq: 4, type: 'turn/start', data: {} },
    userMessage(5, 'm2', 'second question'),
    { seq: 6, type: 'assistant/message', data: {} },
    { seq: 7, type: 'turn/end', data: {} },
  ]
}

function appendThirdTurn(events) {
  events.push(
    { seq: 8, type: 'turn/start', data: {} },
    userMessage(9, 'm3', 'arrived while the plan was running'),
    { seq: 10, type: 'turn/end', data: {} },
  )
}

function fixture({
  onFork,
  inbox,
  admitting,
  failCreate = false,
  canDeleteSessions = false,
  failDelete = false,
  initialChildModel,
  header = { id: 's1', cwd: '/tmp/rewind-workspace' },
  workspaces = [],
  ancestors = [],
  environmentDirectories = {},
} = {}) {
  const events = twoTurnEvents()
  const calls = {
    observes: [], reads: [], forks: [], children: [], archived: [], titles: [],
    followups: [], modelSelects: [], disposed: [], deleted: [], workspaceDirectories: [], renames: [],
  }
  const childAgents = new Map()
  const sourceAgent = {
    status: 'idle',
    inbox: { nextTurn: [], nextStep: [] },
    model: { current: () => undefined },
  }
  const inboxSnapshot = inbox ?? { 'next-turn': [], 'next-step': [] }
  const admittingSnapshot = admitting ?? { admitting: [], settled: [] }

  function observation() {
    return {
      header: { ...header },
      cursor: events.at(-1)?.seq ?? -1,
      projections: { values: { inbox: inboxSnapshot, admitting: admittingSnapshot } },
      data: {
        async readEvents(from, to) {
          calls.reads.push([from, to])
          return events.slice(from, to)
        },
        async fork(childId, options) {
          calls.forks.push({ childId, ...options })
          onFork?.(events)
          return { close: async () => {} }
        },
      },
      // The service must use the explicit fixed-cut read, not this deprecated
      // materialization. A throw here turns an accidental fallback into a test
      // failure instead of a silently passing test.
      get events() { throw new Error('deprecated observation.events was read') },
      [Symbol.dispose]() {},
    }
  }

  function createChildAgent(childId) {
    let currentModel = initialChildModel
    const agent = {
      id: childId,
      status: 'idle',
      inbox: { nextTurn: [], nextStep: [] },
      model: {
        current: () => currentModel,
        select(selection) {
          currentModel = selection
          calls.modelSelects.push({ childId, selection })
        },
      },
      followup(message) { calls.followups.push({ childId, message }) },
    }
    childAgents.set(childId, agent)
    return agent
  }

  const ctx = {
    logger: { warn() {}, error() {} },
    sessionController: {
      async rename(request) {
        calls.renames.push(request)
        return { title: request.title, seq: 0 }
      },
    },
    sessionQuery: {
      async observeSession(sessionId, options) {
        calls.observes.push({ sessionId, options })
        return observation()
      },
      async readTitle(sessionId) {
        calls.titles.push(sessionId)
        return { title: 'Saved title' }
      },
      async traceSession() {
        return { ancestors }
      },
    },
    agents: {
      get(id) {
        return id === 's1' ? sourceAgent : childAgents.get(id)
      },
      async createFromData(_childData, options) {
        if (failCreate) throw new Error('agent setup failed')
        const childId = calls.forks.at(-1).childId
        calls.children.push({ kind: 'fork', childId, at: calls.forks.at(-1).at, options })
        const agent = createChildAgent(childId)
        return {
          agent,
          dispose: async () => {
            calls.disposed.push(childId)
            childAgents.delete(childId)
          },
        }
      },
      async create(options) {
        calls.children.push({ kind: 'blank', sessionId: options.sessionId, options })
        const agent = createChildAgent(options.sessionId)
        return {
          agent,
          dispose: async () => {
            calls.disposed.push(options.sessionId)
            childAgents.delete(options.sessionId)
          },
        }
      },
    },
    workspaceRegistry: {
      archivedSessionIds: [],
      canDeleteSessions,
      list() { return workspaces },
      environments: {
        mainDirectory(environmentId) {
          calls.workspaceDirectories.push(environmentId)
          if (!(environmentId in environmentDirectories)) {
            throw new Error(`unknown environment ${environmentId}`)
          }
          return environmentDirectories[environmentId]
        },
      },
      async archiveSession(id, options) {
        calls.archived.push({ id, options })
      },
      async deleteSession(id) {
        calls.deleted.push(id)
        if (failDelete) throw new Error('child deletion failed')
      },
    },
    get(key) {
      return key === 'sessionController' ? ctx.sessionController : undefined
    },
  }

  return { service: new ConversationRewindService(ctx), calls, events, childAgents }
}

test('inspect reads the fixed observation cut and its projection snapshot', async () => {
  const { service, calls } = fixture()
  const info = await service.inspect({ sessionId: 's1', messageId: 'm2' })

  assert.equal(info.text, 'second question')
  assert.equal(info.planToken, '0:3:5:1:1:0')
  assert.equal(info.turns, 1)
  assert.equal(info.messages, 1)
  assert.deepEqual(calls.observes.map(call => call.options), [{ projectionMode: 'all' }])
  assert.deepEqual(calls.reads, [[0, 8]])
})

test('automatic titles stay automatic instead of being copied through rename', async () => {
  for (const source of [
    { kind: 'fallback' },
    { kind: 'provider', provider: 'session-title-all-prompts-llm' },
  ]) {
    const { service, calls, events } = fixture()
    events.push({
      seq: 8,
      type: 'session/title',
      data: { title: 'Generated title', messageSeqs: [1], source },
    })

    const result = await service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' })

    assert.equal(result.sourceArchived, true)
    assert.equal(calls.forks.length, 1)
    assert.deepEqual(calls.renames, [])
  }
})

test('a manual source title remains user-owned on the successor', async () => {
  const { service, calls, events } = fixture()
  events.push({
    seq: 8,
    type: 'session/title',
    data: { title: 'Pinned by the user', messageSeqs: [], source: { kind: 'user' } },
  })

  await service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' })

  assert.equal(calls.forks.length, 1)
  assert.deepEqual(calls.renames, [{
    sessionId: calls.forks[0].childId,
    title: 'Pinned by the user',
  }])
})

test('a blank successor from editing the first message does not copy an automatic title', async () => {
  const { service, calls, events } = fixture()
  events.push({
    seq: 8,
    type: 'session/title',
    data: { title: 'Generated title', messageSeqs: [1], source: { kind: 'fallback' } },
  })

  const result = await service.edit({
    sessionId: 's1',
    messageId: 'm1',
    planToken: '1:-1:1:2:2:0',
    text: 'changed first question',
  })

  assert.equal(result.firstMessage, true)
  assert.equal(calls.followups.length, 1)
  assert.equal(calls.renames.length, 0)
  assert.equal(calls.children[0].kind, 'blank')
})

test('blank successors created by a first-message edit or retract do not copy a manual title', async () => {
  for (const kind of ['edit', 'retract']) {
    const { service, calls, events } = fixture()
    events.push({
      seq: 8,
      type: 'session/title',
      data: { title: 'Pinned by the user', messageSeqs: [], source: { kind: 'user' } },
    })
    const request = kind === 'edit'
      ? {
        sessionId: 's1',
        messageId: 'm1',
        planToken: '1:-1:1:2:2:0',
        text: 'changed first question',
      }
      : { sessionId: 's1', messageId: 'm1', planToken: '1:-1:1:2:2:0' }

    const result = await service[kind](request)

    assert.equal(result.firstMessage, true)
    assert.equal(calls.children[0].kind, 'blank')
    assert.equal(calls.renames.length, 0)
  }
})

test('retract validates the plan again after child creation and archives the source last', async () => {
  const { service, calls } = fixture()
  const result = await service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' })

  assert.equal(result.sourceArchived, true)
  assert.equal(result.removedTurns, 1)
  assert.equal(result.removedMessages, 1)
  assert.equal(calls.renames.length, 0)
  assert.match(result.newSessionId, /^session-/)
  assert.equal(calls.forks.length, 1)
  assert.equal(calls.forks[0].at, 3)
  assert.equal(calls.forks[0].meta.origin, 'rewind')
  assert.equal(calls.forks[0].meta.parentSession, 's1')
  assert.equal(calls.children.length, 1)
  assert.equal(calls.children[0].kind, 'fork')
  assert.equal('mode' in calls.children[0].options, false)
  assert.deepEqual(calls.archived, [
    { id: 's1', options: { stopActivity: true } },
  ])
  assert.deepEqual(calls.observes.map(call => call.options.projectionMode), ['all', 'all'])
})

test('a new user turn arriving during retract cancels it and parks the child', async () => {
  const { service, calls } = fixture({ onFork: appendThirdTurn })
  let error
  try {
    await service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' })
  } catch (caught) {
    error = caught
  }

  assert.equal(error?.code, 'session-changed')
  assert.equal(error?.status, 409)
  assert.equal(calls.forks.length, 1)
  assert.equal(calls.children.length, 1)
  assert.equal(calls.archived.length, 1)
  assert.equal(calls.archived[0].id, calls.forks[0].childId)
  assert.equal(calls.archived[0].options.stopActivity, true)
  assert.equal(calls.archived.some(call => call.id === 's1'), false)
})

test('a persistent inbox message blocks inspect even when the live agent queues are empty', async () => {
  const { service, calls } = fixture({
    inbox: { 'next-turn': [{ id: 'pending', role: 'user', content: [] }], 'next-step': [] },
  })
  await assert.rejects(
    service.inspect({ sessionId: 's1', messageId: 'm2' }),
    error => error.code === 'session-busy' && error.status === 409,
  )
  assert.equal(calls.reads.length, 0)
})

test('a step-admitting message blocks inspect before its durable user message exists', async () => {
  const { service, calls } = fixture({
    admitting: {
      admitting: [{ id: 'admitting-message', role: 'user', content: [] }],
      settled: [],
    },
  })
  await assert.rejects(
    service.inspect({ sessionId: 's1', messageId: 'm2' }),
    error => error.code === 'session-busy' && error.status === 409,
  )
  assert.equal(calls.reads.length, 0)

  const settledOnly = fixture({
    admitting: {
      admitting: [],
      settled: [{ id: 'committed-message', outcome: 'committed', seq: 8 }],
    },
  })
  const info = await settledOnly.service.inspect({ sessionId: 's1', messageId: 'm2' })
  assert.equal(info.text, 'second question')
})

test('edit revalidates the source before followup can start child side effects', async () => {
  const { service, calls } = fixture({ onFork: appendThirdTurn })
  await assert.rejects(
    service.edit({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0', text: 'edited text' }),
    error => error.code === 'session-changed' && error.status === 409,
  )
  assert.equal(calls.followups.length, 0)
  assert.equal(calls.children.length, 1)
  assert.deepEqual(calls.archived.map(call => call.id), [calls.forks[0].childId])
  assert.equal(calls.disposed.includes(calls.forks[0].childId), true)
})

test('a failure after fork before a handle is returned still parks the possibly stored child', async () => {
  const { service, calls } = fixture({ failCreate: true })
  await assert.rejects(
    service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' }),
    error => error.code === 'retract-failed' && error.status === 500,
  )
  assert.equal(calls.children.length, 0)
  assert.equal(calls.archived.length, 1)
  assert.equal(calls.archived[0].id, calls.forks[0].childId)
  assert.equal(calls.archived[0].options.stopActivity, true)
  assert.equal(calls.archived.some(call => call.id === 's1'), false)
})

test('a fork applies the source current model before its first turn', async () => {
  const { service, calls, events, childAgents } = fixture({
    initialChildModel: { provider: 'p', model: 'A' },
  })
  events.push({ seq: 8, type: 'model/selection', data: { provider: 'p', model: 'B' } })
  const result = await service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' })
  assert.equal(result.sourceArchived, true)
  const childId = calls.forks[0].childId
  assert.deepEqual(calls.modelSelects, [{ childId, selection: { provider: 'p', model: 'B' } }])
  assert.deepEqual(childAgents.get(childId).model.current(), { provider: 'p', model: 'B' })
})

test('blank edited text is rejected as a 400 invalid-text request', async () => {
  const { service, calls } = fixture()
  await assert.rejects(
    service.edit({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0', text: '   ' }),
    error => error.code === 'invalid-text' && error.status === 400,
  )
  assert.equal(calls.forks.length, 0)
  assert.equal(calls.children.length, 0)
})

test('fork creation uses AgentStartOptions without the legacy create mode', async () => {
  const { service, calls } = fixture()
  await service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' })
  assert.equal(calls.children.length, 1)
  assert.equal(calls.children[0].kind, 'fork')
  assert.equal('mode' in calls.children[0].options, false)
  assert.equal(typeof calls.children[0].options.setup, 'function')
})

test('editing the first message keeps the source cwd and attaches the blank successor to its workspace', async () => {
  const attachments = []
  const workspace = {
    id: 'w1',
    title: 'Project',
    defaultEnvironmentId: 'env-1',
    sessionIds: ['s1'],
    async attachSession(sessionId) { attachments.push(sessionId) },
  }
  const { service, calls } = fixture({
    header: { id: 's1', cwd: '/tmp/project/attached-folder' },
    workspaces: [workspace],
    environmentDirectories: { 'env-1': '/tmp/project' },
  })

  const result = await service.edit({
    sessionId: 's1',
    messageId: 'm1',
    planToken: '1:-1:1:2:2:0',
    text: 'changed first question',
  })

  assert.equal(result.firstMessage, true)
  assert.equal(calls.forks.length, 0)
  assert.equal(calls.children.length, 1)
  const blank = calls.children[0]
  assert.equal(blank.kind, 'blank')
  assert.equal(blank.options.meta.cwd, '/tmp/project/attached-folder')
  assert.equal(blank.options.meta.origin, 'rewind')
  assert.equal(blank.options.meta.parentSession, 's1')
  assert.deepEqual(attachments, [blank.sessionId])
  assert.deepEqual(calls.workspaceDirectories, [])
  assert.equal(calls.followups.length, 1)
  assert.equal(calls.followups[0].childId, blank.sessionId)
})

test('a blank successor without a source cwd uses the workspace environment main directory', async () => {
  const attachments = []
  const workspace = {
    id: 'w1',
    defaultEnvironmentId: 'env-1',
    sessionIds: ['s1'],
    async attachSession(sessionId) { attachments.push(sessionId) },
  }
  const { service, calls } = fixture({
    header: { id: 's1' },
    workspaces: [workspace],
    environmentDirectories: { 'env-1': '/tmp/project' },
  })

  await service.retract({ sessionId: 's1', messageId: 'm1', planToken: '1:-1:1:2:2:0' })

  const blank = calls.children[0]
  assert.equal(blank.kind, 'blank')
  assert.equal(blank.options.meta.cwd, '/tmp/project')
  assert.deepEqual(calls.workspaceDirectories, ['env-1'])
  assert.deepEqual(attachments, [blank.sessionId])
})

test('a non-member source inherits an ancestor workspace without matching cwd', async () => {
  const attachments = []
  const workspace = {
    id: 'w1',
    defaultEnvironmentId: 'env-1',
    sessionIds: ['ancestor-1'],
    async attachSession(sessionId) { attachments.push(sessionId) },
  }
  const { service, calls } = fixture({
    header: { id: 's1', cwd: '/tmp/project/attached-folder', parentSession: 'ancestor-1' },
    workspaces: [workspace],
    ancestors: [{ header: { id: 'ancestor-1' } }],
    environmentDirectories: { 'env-1': '/tmp/project' },
  })

  const result = await service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' })

  assert.equal(result.sourceArchived, true)
  assert.equal(calls.children[0].kind, 'fork')
  assert.deepEqual(attachments, [calls.forks[0].childId])
  assert.deepEqual(calls.workspaceDirectories, [])
})

test('a successful successor Agent is retained until its Session stops', async () => {
  const { service, calls, childAgents } = fixture()
  const result = await service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' })
  const childId = result.newSessionId

  assert.equal(childAgents.has(childId), true)
  assert.deepEqual(calls.disposed, [])

  await service.releaseOwnedChildAgents([childId, 's1'])
  assert.deepEqual(calls.disposed, [childId])
  assert.equal(childAgents.has(childId), false)

  await service.releaseOwnedChildAgents([childId])
  assert.deepEqual(calls.disposed, [childId])
})

test('a child Agent disposed by another owner is not released twice', async () => {
  const { service, calls, childAgents } = fixture()
  const result = await service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' })
  const childId = result.newSessionId

  service.forgetOwnedChildAgent(childAgents.get(childId))
  await service.releaseOwnedChildAgents([childId])

  assert.deepEqual(calls.disposed, [])
})

test('a failed child is permanently deleted when session deletion is supported', async () => {
  const { service, calls } = fixture({ failCreate: true, canDeleteSessions: true })

  await assert.rejects(
    service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' }),
    error => error.code === 'retract-failed',
  )

  assert.deepEqual(calls.deleted, [calls.forks[0].childId])
  assert.deepEqual(calls.archived, [])
})

test('a failed child falls back to archiving when permanent deletion fails', async () => {
  const { service, calls } = fixture({
    failCreate: true,
    canDeleteSessions: true,
    failDelete: true,
  })

  await assert.rejects(
    service.retract({ sessionId: 's1', messageId: 'm2', planToken: '0:3:5:1:1:0' }),
    error => error.code === 'retract-failed',
  )

  assert.deepEqual(calls.deleted, [calls.forks[0].childId])
  assert.deepEqual(calls.archived, [{
    id: calls.forks[0].childId,
    options: { stopActivity: true },
  }])
})
