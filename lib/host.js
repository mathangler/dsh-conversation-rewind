/**
 * Host HTTP API and Session transaction for conversation rewind.
 *
 * The route is owner-only and speaks JSON. A successful operation publishes a
 * successor Session before archiving its source; no source log is rewritten.
 */
import { randomUUID } from 'node:crypto'
import {
  CoreError,
  analyzeTarget,
  buildEditedContent,
  cleanSelection,
  hasOpenTurn,
  latestTitleOf,
  pickModelSelection,
} from './core.js'

export const ROUTE_PATH = '/plugin-conversation-rewind'
export const MAX_BODY_BYTES = 128 * 1024

const ENDPOINTS = new Set(['inspect', 'retract', 'edit'])

/** HTTP-facing error carrying a stable code and optional structured details. */
export class ApiError extends Error {
  /**
   * @param {string} code stable error code.
   * @param {string} message diagnostic text.
   * @param {number} status HTTP status.
   * @param {Record<string, any>} [details] optional safe details.
   */
  constructor(code, message, status = 500, details = undefined) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    if (details !== undefined) this.details = details
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function requireId(value, name) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) {
    throw new ApiError('invalid-request', `${name} must be a non-empty string`, 400)
  }
  return value
}

function requireRequest(request) {
  if (!isPlainObject(request)) throw new ApiError('invalid-request', 'request body must be a JSON object', 400)
  const sessionId = requireId(request.sessionId, 'sessionId')
  const messageId = requireId(request.messageId, 'messageId')
  const planToken = request.planToken
  if (typeof planToken !== 'string' || planToken.length === 0 || planToken.length > 512) {
    throw new ApiError('invalid-request', 'planToken must be a non-empty string', 400)
  }
  return { sessionId, messageId, planToken }
}

function mapCoreFailure(code, message) {
  switch (code) {
    case 'message-not-found':
      return new ApiError(code, message || 'user message not found', 404)
    case 'unsupported-message':
      return new ApiError(code, message || 'only user-authored messages can be changed', 400)
    case 'message-unavailable':
      return new ApiError(code, message || 'message has no completed prefix to return to', 409)
    case 'invalid-text':
      return new ApiError(code, message || 'message text must not be empty', 400)
    default:
      return new ApiError(code || 'internal', message || 'request failed', 500)
  }
}

function safeDispose(observation) {
  try {
    observation?.[Symbol.dispose]?.()
  } catch {
    // The observation lifetime is advisory after the operation's last read.
  }
}

/**
 * Host-side operations behind the local HTTP route.
 *
 * @param {any} ctx Cordis Host context.
 * @param {{logger?: any}} [options] optional logger override.
 */
export class ConversationRewindService {
  constructor(ctx, options = {}) {
    this.ctx = ctx
    this.logger = options.logger ?? ctx?.logger
    this.inFlight = new Set()
    /** Agent handles this plugin created and still owns. */
    this.ownedChildAgents = new Map()
  }

  async _observe(sessionId, options) {
    try {
      return await this.ctx.sessionQuery.observeSession(sessionId, options)
    } catch (error) {
      if (error?.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
        throw new ApiError('session-not-found', `session "${sessionId}" not found`, 404)
      }
      throw new ApiError('gateway-internal', `unable to read session "${sessionId}": ${String(error?.message ?? error)}`, 500)
    }
  }

  _assertMainConversation(source) {
    if (source?.header?.origin === 'subagent' || source?.header?.origin === 'side'
      || (typeof source?.header?.delegationDepth === 'number' && source.header.delegationDepth > 0)) {
      throw new ApiError('not-main-conversation', 'only ordinary main conversations can be rewound', 400)
    }
  }

  _assertNotArchived(sessionId) {
    if (this.ctx.workspaceRegistry?.archivedSessionIds?.includes(sessionId) === true) {
      throw new ApiError('session-archived', 'restore an archived conversation before retracting or editing it', 409)
    }
  }

  _isAgentBusy(source) {
    const inbox = source.projections?.values?.inbox
    if (inbox !== undefined) {
      if ((inbox['next-turn']?.length ?? 0) > 0 || (inbox['next-step']?.length ?? 0) > 0) return true
    }
    // Claimed input leaves the inbox before its durable user/message lands.
    // The admitting projection closes that window without relying only on a
    // live Agent's running state.
    const admitting = source.projections?.values?.admitting
    if ((admitting?.admitting?.length ?? 0) > 0) return true
    const agent = this.ctx.agents.get(source.header.id)
    if (agent?.status === 'running') return true
    if (agent?.inbox !== undefined) {
      if ((agent.inbox.nextTurn?.length ?? 0) > 0 || (agent.inbox.nextStep?.length ?? 0) > 0) return true
    }
    return false
  }

  async _readEvents(source) {
    // Observation.events is deprecated and a live observation's data view can
    // advance. Read exactly the immutable prefix at this observation's cursor.
    return source.data.readEvents(0, source.cursor + 1)
  }

  async _readPlan(source, messageId) {
    if (this._isAgentBusy(source)) {
      throw new ApiError('session-busy', 'the conversation is still running or has queued input', 409)
    }
    const events = await this._readEvents(source)
    if (hasOpenTurn(events)) {
      throw new ApiError('session-busy', 'the conversation is still running or has queued input', 409)
    }
    return { events, info: this._analyze(events, messageId) }
  }

  async _revalidatePlan(sessionId, messageId, expectedToken) {
    const source = await this._observe(sessionId, { projectionMode: 'all' })
    try {
      this._assertMainConversation(source)
      this._assertNotArchived(sessionId)
      const { info } = await this._readPlan(source, messageId)
      if (info.planToken !== expectedToken) {
        throw new ApiError('session-changed', 'the confirmation plan changed while the operation was running', 409)
      }
    } finally {
      safeDispose(source)
    }
  }

  _analyze(events, messageId) {
    const result = analyzeTarget(events, messageId)
    if (!result.ok) throw mapCoreFailure(result.code)
    return result.info
  }

  _workspaceDirectory(workspace) {
    if (workspace === undefined) return undefined
    const environments = this.ctx.workspaceRegistry?.environments
    const environmentId = workspace.defaultEnvironmentId
    if (typeof environmentId === 'string' && typeof environments?.mainDirectory === 'function') {
      try {
        return environments.mainDirectory(environmentId)
      } catch (error) {
        this.logger?.warn?.(`conversation-rewind: could not read workspace environment "${environmentId}": ${String(error)}`)
      }
    }
    return typeof workspace.path === 'string' ? workspace.path : undefined
  }

  async _findWorkspace(sourceHeader) {
    const registry = this.ctx.workspaceRegistry
    if (registry === undefined) return undefined
    const workspaces = registry.list()
    const direct = workspaces.find(workspace => workspace.sessionIds.includes(sourceHeader.id))
    if (direct !== undefined || sourceHeader.parentSession === undefined) return direct
    try {
      const lineage = await this.ctx.sessionQuery.traceSession(sourceHeader.id)
      for (const ancestor of lineage?.ancestors ?? []) {
        // Workspace membership is independent of Session cwd in the
        // environment model. Match native fork's lineage fallback: the first
        // ancestor accounted by a workspace lends that workspace.
        const found = workspaces.find(workspace => workspace.sessionIds.includes(ancestor.header.id))
        if (found !== undefined) return found
      }
    } catch (error) {
      this.logger?.warn?.(`conversation-rewind: could not trace workspace for "${sourceHeader.id}": ${String(error)}`)
    }
    return undefined
  }

  _modelFor(source, events) {
    // The projection is the durable current choice (pending ?? lastUsed) and
    // is also correct for a cold Session without a live Agent. Live options
    // are only a fallback when the log has never recorded a selection.
    const projected = cleanSelection(source.projections?.values?.modelSelection?.next)
    if (projected !== undefined) return projected
    const live = cleanSelection(this.ctx.agents.get(source.header.id)?.model?.current?.())
    if (live !== undefined) return live
    let fallback
    try {
      fallback = this.ctx.get('agentDefaultModel')?.currentSelection?.()
    } catch {
      fallback = undefined
    }
    return pickModelSelection(events, fallback)
  }

  _applyChildModel(agent, model) {
    if (agent === undefined || model === undefined) return
    const current = cleanSelection(agent.model?.current?.())
    if (current !== undefined && current.provider === model.provider && current.model === model.model
      && current.reasoningEffort === model.reasoningEffort) return
    // A fork inherits its source log up to the boundary. Its recorded model
    // projection can therefore be older than the source's current selection;
    // stamp the chosen route before the child starts its first turn.
    agent.model.select(model)
  }

  async _composeChild(source) {
    const presets = this.ctx.get('agentPresets')
    if (presets === undefined) {
      return {
        setup: (_agentCtx, agent) => { agent.inbox.clear() },
      }
    }
    const requested = source.projections?.values?.agentPreset
      ?? source.header?.agentPreset
      ?? undefined
    const resolved = await presets.resolve(requested ?? undefined)
    const agentPreset = resolved.id
    return {
      agentPreset,
      setup: async (agentCtx, agent) => {
        agent.inbox.clear()
        await presets.mount(agentCtx, agentPreset)
      },
    }
  }

  async _copyManualTitle(childId, sourceTitle) {
    // rename() always appends a user-sourced title. A fork already inherits
    // automatic titles from its retained prefix, so re-creating one here would
    // pin the successor and stop later automatic title revisions.
    if (sourceTitle?.sourceKind !== 'user') return
    const controller = this.ctx.get('sessionController')
    if (controller?.rename === undefined) return
    try {
      await controller.rename({ sessionId: childId, title: sourceTitle.title })
    } catch (error) {
      this.logger?.warn?.(`conversation-rewind: could not preserve manual title on "${childId}": ${String(error)}`)
    }
  }

  async _createFork(source, childId, analysis, composition, model) {
    if (analysis.boundaryIndex < 0 || analysis.boundarySeq < 0) {
      throw new ApiError('message-unavailable', 'the selected message has no fork boundary', 409)
    }
    const childData = await source.data.fork(childId, {
      at: analysis.boundarySeq,
      meta: {
        origin: 'rewind',
        parentSession: source.header.id,
        ...(composition.agentPreset === undefined ? {} : { agentPreset: composition.agentPreset }),
      },
    })
    try {
      const handle = await this.ctx.agents.createFromData(childData, {
        ...(model === undefined ? {} : { agentOptions: model }),
        setup: composition.setup,
      })
      return handle
    } catch (error) {
      try {
        await childData.close?.()
      } catch {
        // Creation already failed; the original failure is the useful one.
      }
      throw error
    }
  }

  async _createBlank(source, childId, workspace, composition, model) {
    const cwd = typeof source.header.cwd === 'string'
      ? source.header.cwd
      : this._workspaceDirectory(workspace)
    const handle = await this.ctx.agents.create({
      sessionId: childId,
      meta: {
        ...(typeof cwd === 'string' ? { cwd } : {}),
        origin: 'rewind',
        parentSession: source.header.id,
        ...(composition.agentPreset === undefined ? {} : { agentPreset: composition.agentPreset }),
      },
      ...(model === undefined ? {} : { agentOptions: model }),
      setup: composition.setup,
    })
    return handle
  }

  async _queueEditedMessage(childId, content, text) {
    const blocks = buildEditedContent(content, text)
    const agent = this.ctx.agents.get(childId)
    if (agent === undefined) throw new ApiError('prompt-failed', 'the successor Session has no live Agent', 500)
    const message = {
      id: randomUUID(),
      role: 'user',
      content: structuredClone(blocks),
      source: { kind: 'user' },
    }
    agent.followup(message)
  }

  _rememberChildAgent(childId, handle) {
    if (handle?.agent !== undefined) this.ownedChildAgents.set(childId, handle)
  }

  /** Drop a handle when its Agent was already disposed by another owner. */
  forgetOwnedChildAgent(agent) {
    if (agent?.id === undefined) return
    const handle = this.ownedChildAgents.get(agent.id)
    if (handle?.agent === agent) this.ownedChildAgents.delete(agent.id)
  }

  /** Release plugin-created Agents before their Sessions are archived or deleted. */
  async releaseOwnedChildAgents(sessionIds) {
    const targets = []
    for (const sessionId of sessionIds ?? []) {
      const handle = this.ownedChildAgents.get(sessionId)
      if (handle === undefined) continue
      this.ownedChildAgents.delete(sessionId)
      targets.push({ sessionId, handle })
    }
    const failures = []
    for (const { sessionId, handle } of targets) {
      try {
        await handle.dispose()
      } catch (error) {
        failures.push(error)
        this.logger?.warn?.(`conversation-rewind: could not release child agent "${sessionId}": ${String(error)}`)
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, `conversation-rewind: could not release ${failures.length} child agent(s)`)
    }
  }

  /** The plugin unload is the owner's last chance to release its child Agents. */
  disposeOwnedChildAgents() {
    return this.releaseOwnedChildAgents([...this.ownedChildAgents.keys()])
  }

  async _cleanUpChild(childId, handle) {
    if (childId === undefined) return
    this.ownedChildAgents.delete(childId)
    if (handle !== undefined) {
      try {
        await handle.dispose?.()
      } catch (error) {
        this.logger?.warn?.(`conversation-rewind: could not dispose failed child agent "${childId}": ${String(error)}`)
      }
    }
    const registry = this.ctx.workspaceRegistry
    if (registry?.canDeleteSessions === true && typeof registry.deleteSession === 'function') {
      try {
        await registry.deleteSession(childId)
        return
      } catch (error) {
        if (error?.name === 'WorkspaceUnknownSessionError') return
        this.logger?.warn?.(`conversation-rewind: could not delete failed child "${childId}"; falling back to archive: ${String(error)}`)
      }
    }
    try {
      await registry.archiveSession(childId, { stopActivity: true })
    } catch (error) {
      if (error?.name === 'WorkspaceUnknownSessionError') return
      this.logger?.warn?.(`conversation-rewind: could not park failed child "${childId}": ${String(error)}`)
    }
  }

  /**
   * Read the selected message's safe summary and a snapshot watermark.
   * @param {any} request client payload.
   */
  async inspect(request) {
    if (!isPlainObject(request)) throw new ApiError('invalid-request', 'request body must be a JSON object', 400)
    const sessionId = requireId(request.sessionId, 'sessionId')
    const messageId = requireId(request.messageId, 'messageId')
    const source = await this._observe(sessionId, { projectionMode: 'all' })
    try {
      this._assertMainConversation(source)
      this._assertNotArchived(sessionId)
      const { info } = await this._readPlan(source, messageId)
      return {
        sessionId,
        messageId,
        sourceSeq: info.sourceSeq,
        planToken: info.planToken,
        text: info.text,
        attachmentCount: info.attachmentCount,
        hasToolEffects: info.hasToolEffects,
        turns: info.turns,
        messages: info.messages,
        firstMessage: info.firstMessage,
      }
    } finally {
      safeDispose(source)
    }
  }

  /** @param {any} request client payload. */
  retract(request) {
    return this._execute('retract', request)
  }

  /** @param {any} request client payload. */
  edit(request) {
    return this._execute('edit', request)
  }

  async _execute(kind, request) {
    const { sessionId, messageId, planToken } = requireRequest(request)
    let text
    if (kind === 'edit') {
      if (typeof request.text !== 'string') {
        throw new ApiError('invalid-request', 'text must be a string', 400)
      }
      text = request.text
    }
    if (this.inFlight.has(sessionId)) {
      throw new ApiError('operation-in-flight', `another operation is already running for session "${sessionId}"`, 409)
    }
    this.inFlight.add(sessionId)
    try {
      const source = await this._observe(sessionId, { projectionMode: 'all' })
      try {
        this._assertMainConversation(source)
        this._assertNotArchived(sessionId)
        const { events, info: analysis } = await this._readPlan(source, messageId)
        if (analysis.planToken !== planToken) {
          throw new ApiError('session-changed', 'the confirmation plan changed after inspection', 409)
        }
        const targetContent = events[analysis.targetIndex]?.data?.content
        if (kind === 'edit') {
          try {
            buildEditedContent(targetContent, text)
          } catch (error) {
            if (error instanceof CoreError) throw mapCoreFailure(error.code, error.message)
            throw error
          }
        }

        const [composition, workspace] = await Promise.all([
          this._composeChild(source),
          this._findWorkspace(source.header),
        ])
        const sourceTitle = latestTitleOf(events)
        const model = this._modelFor(source, events)
        const childId = `session-${randomUUID()}`
        let childHandle
        let childMayExist = false
        let created = false
        let archivedChild = false
        try {
          childMayExist = true
          if (analysis.firstMessage) {
            childHandle = await this._createBlank(source, childId, workspace, composition, model)
          } else {
            childHandle = await this._createFork(source, childId, analysis, composition, model)
          }
          this._rememberChildAgent(childId, childHandle)
          created = true
          this._applyChildModel(childHandle?.agent, model)

          if (workspace !== undefined) {
            try {
              await workspace.attachSession(childId)
            } catch (error) {
              throw new ApiError(
                'workspace-attach-failed',
                `the successor was created but could not attach to workspace "${workspace.id}": ${String(error)}`,
                500,
                { childId, workspaceId: workspace.id },
              )
            }
          }

          // A blank successor starts a new conversation: automatic titles can
          // be regenerated from its new content, and no old title is copied.
          if (!analysis.firstMessage) await this._copyManualTitle(childId, sourceTitle)

          // Metadata reads and child creation are asynchronous. A new user
          // message could arrive after the initial validation; do not archive
          // that message as part of a plan the user never confirmed. Validate
          // before sending the edit, because followup starts the child driver
          // and can produce side effects that an error response cannot undo.
          await this._revalidatePlan(sessionId, messageId, planToken)

          if (kind === 'edit') {
            try {
              await this._queueEditedMessage(childId, targetContent, text)
            } catch (error) {
              if (error instanceof ApiError) throw error
              throw new ApiError('prompt-failed', `could not send the edited message: ${String(error?.message ?? error)}`, 500, { childId })
            }
          }

          let sourceArchived = true
          try {
            await this.ctx.workspaceRegistry.archiveSession(sessionId, { stopActivity: true })
          } catch (error) {
            sourceArchived = false
            this.logger?.warn?.(`conversation-rewind: could not archive source "${sessionId}": ${String(error)}`)
          }

          return {
            newSessionId: childId,
            sourceArchived,
            firstMessage: analysis.firstMessage,
            removedTurns: analysis.turns,
            removedMessages: analysis.messages,
          }
        } catch (error) {
          if (!archivedChild && (created || childMayExist)) {
            await this._cleanUpChild(childId, childHandle)
            archivedChild = true
          }
          if (error instanceof ApiError) throw error
          const code = kind === 'edit' ? 'edit-failed' : 'retract-failed'
          throw new ApiError(code, String(error?.message ?? error), 500)
        }
      } finally {
        safeDispose(source)
      }
    } finally {
      this.inFlight.delete(sessionId)
    }
  }
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let bytes = 0
    const chunks = []
    req.on('data', chunk => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > maxBytes) {
        reject(new ApiError('payload-too-large', `request body exceeds ${maxBytes} bytes`, 413))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res, status, value) {
  if (res.writableEnded || res.destroyed) return
  const body = Buffer.from(JSON.stringify(value), 'utf8')
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', String(body.length))
  res.end(body)
}

function sendOk(res, value) {
  sendJson(res, 200, { ok: true, value })
}

function sendError(res, status, code, message, details) {
  sendJson(res, status, {
    ok: false,
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
    },
  })
}

function normalizeError(error) {
  if (error instanceof ApiError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message || 'Request failed',
      ...(error.details === undefined ? {} : { details: error.details }),
    }
  }
  if (error instanceof CoreError) {
    const mapped = mapCoreFailure(error.code, error.message)
    return { status: mapped.status, code: mapped.code, message: mapped.message }
  }
  // Unknown Error-like objects may carry internal paths, RPC details or raw
  // upstream messages. Only our own typed errors are safe to expose.
  return { status: 500, code: 'gateway-internal', message: 'Internal conversation rewind error' }
}

/**
 * Build the WebServer route handler.
 * @param {{service: ConversationRewindService, routePath?: string, maxBodyBytes?: number, logger?: any}} options
 */
export function createRouteHandler({
  service,
  routePath = ROUTE_PATH,
  maxBodyBytes = MAX_BODY_BYTES,
  logger,
} = {}) {
  if (!isPlainObject(service)) throw new TypeError('createRouteHandler requires a service')
  return async function handler(req, res, peer) {
    try {
      if (peer?.principal?.kind !== 'owner') {
        sendError(res, 403, 'forbidden', 'owner access required')
        return
      }

      let pathname
      try {
        pathname = new URL(String(req?.url ?? '/'), 'http://conversation-rewind.invalid').pathname
      } catch {
        sendError(res, 404, 'not-found', 'unknown conversation rewind endpoint')
        return
      }
      const prefix = `${routePath}/`
      const endpoint = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : ''
      if (!ENDPOINTS.has(endpoint)) {
        sendError(res, 404, 'not-found', 'unknown conversation rewind endpoint')
        return
      }
      if (req.method !== 'POST') {
        res.setHeader('allow', 'POST')
        sendError(res, 405, 'method-not-allowed', 'method must be POST')
        return
      }

      const contentType = Array.isArray(req.headers?.['content-type'])
        ? req.headers['content-type'][0]
        : req.headers?.['content-type']
      const essence = String(contentType ?? '').split(';', 1)[0].trim().toLowerCase()
      if (essence !== 'application/json') {
        sendError(res, 415, 'unsupported-media-type', 'content-type must be application/json')
        return
      }
      const declared = Number(req.headers?.['content-length'])
      if (Number.isFinite(declared) && declared > maxBodyBytes) {
        sendError(res, 413, 'payload-too-large', `request body exceeds ${maxBodyBytes} bytes`)
        return
      }

      const raw = await readBody(req, maxBodyBytes)
      let body
      try {
        body = raw.trim() === '' ? undefined : JSON.parse(raw)
      } catch {
        sendError(res, 400, 'invalid-request', 'request body is not valid JSON')
        return
      }
      if (!isPlainObject(body)) {
        sendError(res, 400, 'invalid-request', 'request body must be a JSON object')
        return
      }

      let value
      switch (endpoint) {
        case 'inspect':
          value = await service.inspect(body)
          break
        case 'retract':
          value = await service.retract(body)
          break
        case 'edit':
          value = await service.edit(body)
          break
      }
      sendOk(res, value)
    } catch (error) {
      if (res.destroyed || res.writableEnded) return
      const normalized = normalizeError(error)
      if (normalized.status >= 500) {
        logger?.error?.(`conversation-rewind: ${String(error?.stack ?? error)}`)
      }
      if (res.headersSent) {
        res.destroy()
        return
      }
      sendError(res, normalized.status, normalized.code, normalized.message, normalized.details)
    }
  }
}

/**
 * Build the exact route registered with ctx.webServer.
 * @param {{service: ConversationRewindService, routePath?: string, maxBodyBytes?: number, logger?: any}} options
 */
export function createConversationRewindRoute(options) {
  const routePath = options?.routePath ?? ROUTE_PATH
  return {
    kind: 'prefix',
    path: routePath,
    auth: 'required',
    handler: createRouteHandler({ ...options, routePath }),
  }
}
