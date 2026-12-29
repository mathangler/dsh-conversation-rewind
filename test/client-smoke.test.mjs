import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

function loadClient() {
  let definition
  const react = {
    Fragment: Symbol('Fragment'),
    createElement() { return null },
    useState() { return [null, () => {}] },
    useEffect() {},
    useLayoutEffect() {},
    useRef() { return { current: null } },
    useCallback(fn) { return fn },
  }
  const sandbox = {
    window: {
      __ModuleLoader__: { load(value) { definition = value } },
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
    },
    document: {
      createElement() {
        return { setAttribute() {}, textContent: '', remove() {} }
      },
      head: { appendChild() {} },
      addEventListener() {},
      removeEventListener() {},
      activeElement: null,
    },
    fetch: async () => ({ status: 200, json: async () => ({ ok: true, value: {} }) }),
    setTimeout,
    clearTimeout,
    console,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'), sandbox, {
    filename: 'lib/client.js',
  })
  return definition
}

test('the inline editor tracks the Chat message-column bubble width token', () => {
  const source = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  const rule = source.match(/\.dshcr-actionsEditing\s*\{([^}]*)\}/)?.[1]
  assert.ok(rule, 'inline editor rule exists')
  assert.match(
    rule,
    /width:\s*min\(var\(--dsh-chat-bubble-max-width,\s*calc\(748px \* 0\.702\)\),\s*82%\);/,
  )
  assert.doesNotMatch(source, /var\(--dsh-chat-content-width/)
  assert.doesNotMatch(source, /var\(--dsh-composer-card-max-width/)
})

test('message actions include the reconciled Session inbox in their busy state', () => {
  const source = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  assert.match(source, /useSessions, useSessionStatus, useSession, useInput/)
  assert.match(source, /useSession\(snapshot => snapshot\?\.inbox\?\.hasUnsettled === true\)/)
  assert.match(source, /const composer = unsettled \? 'busy' : inputState/)
  assert.match(source, /snapshot\?\.phase !== undefined && snapshot\.phase !== 'plain'/)
  assert.match(source, /snapshot\?\.draft/)
})

test('the browser bundle registers the two slots and applies cleanly', () => {
  const definition = loadClient()
  assert.equal(definition.id, 'dsh-conversation-rewind')
  const plugin = definition.factory(name => {
    if (name === 'react') {
      return {
        Fragment: Symbol('Fragment'),
        createElement() { return null },
        useState() { return [null, () => {}] },
        useEffect() {},
        useLayoutEffect() {},
        useRef() { return { current: null } },
        useCallback(fn) { return fn },
      }
    }
    throw new Error(`unexpected client require: ${name}`)
  })
  assert.deepEqual([...plugin.inject], ['slots', 'locale', 'sessions', 'uiWorkspace'])

  const registered = []
  const effects = []
  const dicts = []
  let styleWasAdded = false
  const ctx = {
    effect(fn, label) {
      const disposer = fn()
      effects.push({ label, disposer })
      if (label === 'conversation-rewind: styles') styleWasAdded = true
    },
    locale: {
      register(ns, dictionaries) {
        assert.equal(ns, 'dshConversationRewind')
        dicts.push(dictionaries)
        return () => {}
      },
    },
    slots: {
      inject(name, callback) { assert.ok(name); return callback() },
      register(registration, component) {
        registered.push({ registration, component })
        assert.equal(typeof component, 'function')
        return () => {}
      },
    },
    sessions: { list: { getSnapshot() { return { byId: {} } }, subscribe() { return () => {} } } },
    uiWorkspace: { openSession() {} },
    logger: {},
  }
  plugin.apply(ctx)

  assert.equal(styleWasAdded, true)
  assert.equal(dicts.length, 1)
  assert.ok(dicts[0].en && dicts[0].zh)
  assert.deepEqual(registered.map(entry => entry.registration.id).sort(), [
    'conversation-rewind-actions',
    'conversation-rewind-notice',
  ])
  const actions = registered.find(entry => entry.registration.name === 'conversation.chat.user-actions')
  const overlay = registered.find(entry => entry.registration.name === 'shell.overlay')
  assert.ok(actions && overlay)
  assert.equal(actions.registration.order, 90)
  const injected = actions.registration.inject()
  assert.equal(typeof injected.inspect, 'function')
  assert.equal(typeof injected.probeEdit, 'function')
  assert.equal(typeof injected.perform, 'function')
  assert.equal(typeof injected.notify, 'function')
  assert.equal(typeof injected.hooks.edits.subscribe, 'function')
  assert.equal(typeof injected.editOps.open, 'function')
  assert.equal(typeof injected.editOps.update, 'function')
  assert.equal(typeof injected.editOps.close, 'function')
  assert.equal(typeof injected.editOps.submit, 'function')
  assert.equal(typeof injected.hooks.inFlight.subscribe, 'function')
  const overlayInjected = overlay.registration.inject()
  assert.equal(typeof overlayInjected.dismissNotice, 'function')
  assert.equal(typeof overlayInjected.viewOriginal, 'function')
  assert.equal(typeof overlayInjected.hooks.notice.subscribe, 'function')

  for (const effect of effects.reverse()) {
    if (typeof effect.disposer === 'function') effect.disposer()
  }
})

test('dictionary keys needed by both dialogs and notices exist in English and Chinese', () => {
  const definition = loadClient()
  const plugin = definition.factory(name => {
    if (name === 'react') {
      return {
        Fragment: Symbol('Fragment'),
        createElement() { return null },
        useState() { return [null, () => {}] },
        useEffect() {},
        useLayoutEffect() {},
        useRef() { return { current: null } },
        useCallback(fn) { return fn },
      }
    }
    throw new Error(`unexpected client require: ${name}`)
  })
  let dictionaries
  const ctx = {
    effect(fn) { fn() },
    locale: { register(_ns, dicts) { dictionaries = dicts; return () => {} } },
    slots: {
      inject(_name, callback) { return callback() },
      register() { return () => {} },
    },
    sessions: { list: { getSnapshot() { return { byId: {} } } } },
    uiWorkspace: {},
    logger: {},
  }
  plugin.apply(ctx)
  const required = [
    'action.retract', 'action.edit', 'editor.label', 'editor.save', 'editor.attachments',
    'confirm.title', 'confirm.body', 'confirm.action', 'confirm.toolWarning',
    'notice.busy', 'notice.draft', 'notice.inFlight', 'success.retract', 'success.edit',
    'viewOriginal', 'error.sessionChanged', 'error.sessionArchived', 'error.messageUnavailable',
    'inline.hint', 'inline.toolWarning', 'inline.busy', 'inline.draft', 'inline.inFlight',
    'inline.composerBusy', 'notice.inspecting', 'notice.composerBusy', 'notice.anotherEdit',
    'editUnavailableNoText',
  ]
  for (const locale of ['en', 'zh']) {
    for (const key of required) {
      assert.equal(typeof dictionaries[locale][key], 'string', `${locale}.${key}`)
      assert.ok(dictionaries[locale][key].length > 0, `${locale}.${key}`)
    }
  }
})
