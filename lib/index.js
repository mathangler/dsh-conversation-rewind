/**
 * Cordis Host entry for the conversation rewind bundle.
 *
 * The bundle patch inserts this module. It registers the owner-only local HTTP
 * API used by the browser half; the actual Session transaction lives in
 * host.js and its pure log analysis in core.js.
 */
import { ConversationRewindService, createConversationRewindRoute } from './host.js'

export const name = 'conversation-rewind'

/** Required Host services: the web carrier and Session/Workspace primitives. */
export const inject = ['webServer', 'agents', 'sessionQuery', 'workspaceRegistry']

/**
 * @param {any} ctx Cordis Host context.
 */
export function apply(ctx) {
  const service = new ConversationRewindService(ctx, { logger: ctx.logger })
  const route = createConversationRewindRoute({ service, logger: ctx.logger })
  ctx.effect(
    () => ctx.webServer.register(route),
    'conversation-rewind: local HTTP API',
  )
  ctx.on(
    'workspace/session-stop',
    ({ sessionIds }) => service.releaseOwnedChildAgents(sessionIds),
  )
  ctx.on('agent/disposed', ({ agent }) => service.forgetOwnedChildAgent(agent))
  ctx.effect(
    () => () => service.disposeOwnedChildAgents(),
    'conversation-rewind: owned child agents',
  )
}
