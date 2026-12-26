import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function json(file) {
  return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
}

test('manifest declares a DSH bundle, Web client and no DSH version limit', () => {
  const manifest = json('package.json')
  assert.equal(manifest.name, 'dsh-conversation-rewind')
  assert.equal(manifest.version, '0.1.4')
  assert.equal(manifest.type, 'module')
  assert.deepEqual(manifest.engines, { node: '>=20' })
  assert.equal('dsh' in manifest.engines, false)
  assert.equal(manifest.peerDependencies, undefined)
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.exports['.'], './lib/index.js')
  assert.equal(manifest.exports['./client'], './lib/client.js')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.equal(manifest.exports['./locale/*.json'], './locale/*.json')
  assert.equal(manifest.dependencies, undefined)
  assert.equal(manifest.scripts.test, 'node --test test/*.test.mjs')

  for (const entry of manifest.files) {
    if (entry.includes('*')) continue
    const target = path.join(root, entry)
    assert.ok(fs.statSync(target).isFile() || fs.statSync(target).isDirectory(), `files entry exists: ${entry}`)
  }
})

test('the bundle patch inserts one uniquely named Host row', () => {
  const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id: conversation-rewind/)
  assert.match(patch, /name: dsh-conversation-rewind/)
  assert.equal((patch.match(/^\s*- id:/gm) || []).length, 1)
})

test('display locale resources contain localized title, capability description and no missing detail', () => {
  for (const file of ['locale/en.json', 'locale/zh.json']) {
    const locale = json(file)
    assert.equal(typeof locale.meta.title, 'string')
    assert.ok(locale.meta.title.length > 2)
    assert.ok(locale.meta.description.length > 80)
    assert.equal(locale.meta.detail, undefined)
  }
  const en = json('locale/en.json').meta
  const zh = json('locale/zh.json').meta
  assert.notEqual(en.title, zh.title)
  assert.match(zh.description, /撤回/)
  assert.match(zh.description, /归档/)
  assert.match(en.description, /archiv/i)
  assert.match(en.description, /not rolled back/i)
})

test('the original icon is a self-contained, bounded SVG with no active content', () => {
  const iconPath = path.join(root, 'icon.svg')
  const icon = fs.readFileSync(iconPath, 'utf8')
  assert.ok(fs.statSync(iconPath).size < 256 * 1024)
  assert.match(icon, /<svg[^>]*width="36"[^>]*height="36"[^>]*viewBox="0 0 36 36"/)
  assert.match(icon, /linearGradient/)
  assert.doesNotMatch(icon, /<script|<style|<foreignObject|<image|<animate|on\w+\s*=/i)
})
