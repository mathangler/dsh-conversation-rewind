import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import {
  ApiError,
  MAX_BODY_BYTES,
  createRouteHandler,
} from '../lib/host.js'

const OWNER = { principal: { kind: 'owner' } }

function request(method, path, body, headers = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))])
  req.method = method
  req.url = path
  req.headers = { 'content-type': 'application/json', ...headers }
  return req
}

function response() {
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    body: '',
    setHeader(name, value) { this.headers[name] = value },
    end(value) {
      this.body += value === undefined ? '' : String(value)
      this.headersSent = true
      this.writableEnded = true
    },
    destroy() { this.destroyed = true },
  }
}

async function call(handler, req, res, peer = OWNER) {
  await handler(req, res, peer)
  return { status: res.statusCode, headers: res.headers, json: JSON.parse(res.body) }
}

function handlerWith(service, options = {}) {
  return createRouteHandler({
    service,
    maxBodyBytes: MAX_BODY_BYTES,
    logger: { error() {}, warn() {} },
    ...options,
  })
}

test('requires an owner peer before reading a request', async () => {
  let touched = false
  const handler = handlerWith({
    async inspect() { touched = true; return {} },
    async retract() { touched = true; return {} },
    async edit() { touched = true; return {} },
  })
  const result = await call(handler, request('POST', '/plugin-conversation-rewind/inspect', {}), response(), null)
  assert.equal(result.status, 403)
  assert.equal(result.json.error.code, 'forbidden')
  assert.equal(touched, false)
})

test('rejects unknown endpoints, wrong methods, wrong media type and malformed JSON', async () => {
  const service = {
    async inspect() { return { ok: true } },
    async retract() { return {} },
    async edit() { return {} },
  }
  const handler = handlerWith(service)

  let result = await call(handler, request('POST', '/plugin-conversation-rewind/nope', {}), response())
  assert.equal(result.status, 404)
  assert.equal(result.json.error.code, 'not-found')

  result = await call(handler, request('GET', '/plugin-conversation-rewind/inspect'), response())
  assert.equal(result.status, 405)
  assert.equal(result.headers.allow, 'POST')

  result = await call(handler, request('POST', '/plugin-conversation-rewind/inspect', {}, { 'content-type': 'text/plain' }), response())
  assert.equal(result.status, 415)

  result = await call(handler, request('POST', '/plugin-conversation-rewind/inspect', '{bad'), response())
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'invalid-request')

  result = await call(handler, request('POST', '/plugin-conversation-rewind/inspect', '[]'), response())
  assert.equal(result.status, 400)
})

test('dispatches all three endpoints and returns value envelopes', async () => {
  const calls = []
  const service = {
    async inspect(body) { calls.push(['inspect', body]); return { text: 'hello', sourceSeq: 7 } },
    async retract(body) { calls.push(['retract', body]); return { newSessionId: 'child', sourceArchived: true } },
    async edit(body) { calls.push(['edit', body]); return { newSessionId: 'child2', sourceArchived: true } },
  }
  const handler = handlerWith(service)
  for (const endpoint of ['inspect', 'retract', 'edit']) {
    const body = endpoint === 'inspect'
      ? { sessionId: 's', messageId: 'm' }
      : { sessionId: 's', messageId: 'm', planToken: '0:1:7:1:1:0', ...(endpoint === 'edit' ? { text: 'new' } : {}) }
    const result = await call(handler, request('POST', `/plugin-conversation-rewind/${endpoint}`, body), response())
    assert.equal(result.status, 200)
    assert.equal(result.json.ok, true)
    assert.deepEqual(calls.at(-1), [endpoint, body])
  }
})

test('maps service errors without leaking an HTML error page', async () => {
  const service = {
    async inspect() { throw new ApiError('session-busy', 'still running', 409) },
    async retract() { throw new Error('secret stack detail') },
    async edit() { return {} },
  }
  const handler = handlerWith(service)
  let result = await call(handler, request('POST', '/plugin-conversation-rewind/inspect', { sessionId: 's', messageId: 'm' }), response())
  assert.equal(result.status, 409)
  assert.equal(result.json.error.code, 'session-busy')
  assert.equal(result.json.error.message, 'still running')

  result = await call(handler, request('POST', '/plugin-conversation-rewind/retract', { sessionId: 's', messageId: 'm', planToken: '0:1:7:1:1:0' }), response())
  assert.equal(result.status, 500)
  assert.equal(result.json.error.code, 'gateway-internal')
  assert.equal(result.json.error.message.includes('secret'), false)
})

test('bounds request bodies', async () => {
  const handler = handlerWith({
    async inspect() { return {} },
    async retract() { return {} },
    async edit() { return {} },
  }, { maxBodyBytes: 16 })
  const result = await call(handler, request('POST', '/plugin-conversation-rewind/inspect', { sessionId: 'a'.repeat(100), messageId: 'm' }), response())
  assert.equal(result.status, 413)
  assert.equal(result.json.error.code, 'payload-too-large')
})

test('does not expose fields from an unknown error-like object', async () => {
  const handler = handlerWith({
    async inspect() {
      throw { code: 'INTERNAL_UPSTREAM', status: 418, message: 'secret upstream path', details: { path: '/private' } }
    },
    async retract() { return {} },
    async edit() { return {} },
  })
  const result = await call(handler, request('POST', '/plugin-conversation-rewind/inspect', { sessionId: 's', messageId: 'm' }), response())
  assert.equal(result.status, 500)
  assert.equal(result.json.error.code, 'gateway-internal')
  assert.equal(result.json.error.message.includes('secret'), false)
  assert.equal(result.json.error.details, undefined)
})
