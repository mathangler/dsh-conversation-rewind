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
  }

  async _observe(sessionId) {
    try {
      return await this.ctx.sessionQuery.observeSession(sessionId)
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

  _isBusy(source) {
    const agent = this.ctx.agents.get(source.header.id)
    if (agent?.status === 'running') return true
    if (agent?.inbox !== undefined) {
      const pending = [...(agent.inbox.nextTurn ?? []), ...(agent.inbox.nextStep ?? [])]
      if (pending.some(message => message?.source?.kind === 'user' || message?.source?.kind === 'retry')) {
        return true
      }
    }
    return hasOpenTurn(source.events)
  }

  _analyze(source, messageId) {
    const result = analyzeTarget(source.events, messageId)
    if (!result.ok) throw mapCoreFailure(result.code)
    return result.info
  }

  async _readTitle(sessionId) {
    try {
      const snapshot = await this.ctx.sessionQuery.readTitle?.(sessionId)
      return typeof snapshot?.title === 'string' && snapshot.title.length > 0 ? snapshot.title : undefined
    } catch (error) {
      this.logger?.warn?.(`conversation-rewind: could not read title for "${sessionId}": ${String(error)}`)
      return undefined
    }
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
        const found = workspaces.find(workspace => workspace.sessionIds.includes(ancestor.header.id))
        if (found !== undefined) return found
      }
    } catch (error) {
      this.logger?.warn?.(`conversation-rewind: could not trace workspace for "${sourceHeader.id}": ${String(error)}`)
    }
    return undefined
  }

  _modelFor(source) {
    const live = cleanSelection(this.ctx.agents.get(source.header.id)?.model?.current?.())
    if (live !== undefined) return live
    let fallback
    try {
      fallback = this.ctx.get('agentDefaultModel')?.currentSelection?.()
    } catch {
      fallback = undefined
    }
    return pickModelSelection(source.events, fallback)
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

  async _renameChild(childId, title) {
    if (title === undefined) return
    const controller = this.ctx.get('sessionController')
    if (controller?.rename === undefined) return
    try {
      await controller.rename({ sessionId: childId, title })
    } catch (error) {
      this.logger?.warn?.(`conversation-rewind: could not copy title to "${childId}": ${String(error)}`)
    }
  }

  async _createFork(source, childId, analysis, composition, model) {
    const boundary = source.events[analysis.boundaryIndex]
    if (boundary === undefined) throw new ApiError('message-unavailable', 'the selected message has no fork boundary', 409)
    const childData = await source.data.fork(childId, {
      at: boundary.seq,
      meta: {
        origin: 'rewind',
        parentSession: source.header.id,
        ...(composition.agentPreset === undefined ? {} : { agentPreset: composition.agentPreset }),
      },
    })
    try {
      await this.ctx.agents.createFromData(childData, {
        mode: 'create',
        ...(model === undefined ? {} : { agentOptions: model }),
        setup: composition.setup,
      })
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
    const cwd = workspace?.path ?? source.header.cwd
    await this.ctx.agents.create({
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

  async _cleanUpChild(childId) {
    if (childId === undefined) return
    try {
      await this.ctx.workspaceRegistry.archiveSession(childId, { stopActivity: true })
    } catch (error) {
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
    const source = await this._observe(sessionId)
    try {
      this._assertMainConversation(source)
      this._assertNotArchived(sessionId)
      if (this._isBusy(source)) throw new ApiError('session-busy', 'the conversation is still running or has queued input', 409)
      const info = this._analyze(source, messageId)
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
      const source = await this._observe(sessionId)
      try {
        this._assertMainConversation(source)
        this._assertNotArchived(sessionId)
        if (this._isBusy(source)) throw new ApiError('session-busy', 'the conversation is still running or has queued input', 409)
        const analysis = this._analyze(source, messageId)
        if (analysis.planToken !== planToken) {
          throw new ApiError('session-changed', 'the confirmation plan changed after inspection', 409)
        }
        const targetContent = source.events[analysis.targetIndex]?.data?.content
        if (kind === 'edit') {
          try {
            buildEditedContent(targetContent, text)
          } catch (error) {
            if (error instanceof CoreError) throw mapCoreFailure(error.code, error.message)
            throw error
          }
        }

        const [title, composition, workspace] = await Promise.all([
          this._readTitle(sessionId),
          this._composeChild(source),
          this._findWorkspace(source.header),
        ])
        const model = this._modelFor(source)
        const childId = `session-${randomUUID()}`
        let created = false
        let archivedChild = false
        try {
          if (analysis.firstMessage) {
            await this._createBlank(source, childId, workspace, composition, model)
          } else {
            await this._createFork(source, childId, analysis, composition, model)
          }
          created = true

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

          await this._renameChild(childId, title)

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
          if (created && !archivedChild) {
            await this._cleanUpChild(childId)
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
  if (isPlainObject(error) && typeof error.code === 'string') {
    const status = Number.isInteger(error.status) ? error.status : 500
    return {
      status,
      code: error.code,
      message: typeof error.message === 'string' && error.message.length > 0 ? error.message : 'Request failed',
      ...(isPlainObject(error.details) ? { details: error.details } : {}),
    }
  }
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
