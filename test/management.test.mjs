import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import * as plugin from '../index.js'
import { createRpcHandler, RPC_CHANNEL } from '../lib/rpc.mjs'
import { createStore } from '../lib/store.mjs'
import { teach } from '../lib/service.mjs'

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-meme-book-ui-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return createStore(dir)
}

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

const draftExample = {
  term: '测试梗',
  category: '谐音调侃',
  aliases: ['测试谐音', '测试别名'],
  senses: [
    {
      kind: 'meme',
      meaning: '保留原意和玩笑口气的解释，不是一本正经的字面问题。',
      usage: '熟人之间开玩笑时用。',
      origin: '测试出处',
      examples: '甲：测试梗\n乙：秒懂',
      avoidWhen: '对方在认真问字面意思时不要套梗。',
    },
    { kind: 'original', meaning: '字面上的测试含义。' },
  ],
}

test('management RPC rejects unknown methods and malformed input without writing', async (t) => {
  const store = tempStore(t)
  const handle = createRpcHandler(store)
  assert.equal(RPC_CHANNEL, '/meme-book')
  const empty = await handle('list', {})
  assert.equal(empty.ok, true)
  assert.equal(empty.value.ok, true)
  assert.deepEqual(empty.value.entries, [])
  assert.equal(empty.value.stats.entries, 0)
  assert.equal(empty.value.dataFile, store.file)

  const unknown = await handle('drop-database', {})
  assert.equal(unknown.ok, false)
  assert.equal(unknown.error.code, 'bad-request')
  // DSH's Web Connection rejects an error envelope without a details record.
  assert.deepEqual(unknown.error.details, {})

  const missing = await handle('save', { term: '', senses: [] })
  assert.equal(missing.ok, true)
  assert.equal(missing.value.ok, false)
  assert.match(missing.value.text, /请填写词条名称/)
  assert.equal(fs.existsSync(store.file), false)
})

test('UI save creates structured senses and reloads them through list', async (t) => {
  const store = tempStore(t)
  const handle = createRpcHandler(store)
  const saved = await handle('save', draftExample)
  assert.equal(saved.ok, true)
  assert.equal(saved.value.ok, true)
  assert.equal(saved.value.created, true)
  assert.equal(saved.value.entry.term, '测试梗')

  const listed = await handle('list', {})
  assert.equal(listed.ok, true)
  const entry = listed.value.entries.find((e) => e.term === '测试梗')
  assert.deepEqual(entry.aliases, ['测试谐音', '测试别名'])
  assert.equal(entry.category, '谐音调侃')
  const meme = entry.senses.find((s) => s.kind !== 'original')
  const original = entry.senses.find((s) => s.kind === 'original')
  assert.equal(meme.status, 'owner-confirmed')
  assert.equal(meme.meaning, draftExample.senses[0].meaning)
  assert.deepEqual(meme.examples, ['甲：测试梗', '乙：秒懂'])
  assert.deepEqual(meme.avoidWhen, ['对方在认真问字面意思时不要套梗。'])
  assert.equal(meme.sources[0].title, '主人在管理页添加')
  assert.equal(original.status, 'reference')
  assert.equal(original.meaning, '字面上的测试含义。')
  assert.equal(listed.value.stats.entries, 1)
  assert.equal(listed.value.stats.owner, 1)
  assert.equal(listed.value.stats.originalSenses, 1)
  assert.equal(listed.value.updatedAt, saved.value.entry.updatedAt)
})

test('editing keeps untouched senses, promotes changed/new meme senses, and backs up before overwrite', async (t) => {
  const store = tempStore(t)
  const handle = createRpcHandler(store)
  const created = (await handle('save', draftExample)).value
  const before = store.load()
  const entry = before.entries.find((e) => e.id === created.entry.id)
  const firstMeme = entry.senses.find((s) => s.kind !== 'original')
  const original = entry.senses.find((s) => s.kind === 'original')
  teach(store, { term: '另一条', meaning: '不应被本次编辑影响。' })
  const firstHash = sha(store.file)
  const state = await handle('list', {})
  const expectedUpdatedAt = state.value.updatedAt
  const changed = {
    id: entry.id,
    expectedUpdatedAt,
    term: '测试梗',
    category: '谐音调侃',
    aliases: ['测试别名'],
    senses: [
      { id: firstMeme.id, kind: 'meme', meaning: '主人修改后的原意，仍然保留调侃和反讽的力度。', usage: firstMeme.usage, origin: firstMeme.origin, examples: '', avoidWhen: firstMeme.avoidWhen.join('\n') },
      { kind: 'meme', meaning: '第二种用法：只在熟人之间反讽，不是正式指责。', usage: '反讽', origin: '', examples: '', avoidWhen: '' },
      { id: original.id, kind: 'original', meaning: '字面上的测试含义。' },
    ],
  }
  const saved = await handle('save', changed)
  assert.equal(saved.value.ok, true)
  assert.equal(saved.value.created, false)
  assert.equal(saved.value.entry.term, '测试梗')
  assert.equal(fs.existsSync(store.file + '.bak'), true)
  const backup = JSON.parse(fs.readFileSync(store.file + '.bak', 'utf8'))
  assert.equal(backup.entries.find((e) => e.id === entry.id).senses.find((s) => s.id === firstMeme.id).meaning, draftExample.senses[0].meaning)
  const after = store.load()
  const updated = after.entries.find((e) => e.id === entry.id)
  assert.equal(updated.senses.length, 3)
  const changedSense = updated.senses.find((s) => s.id === firstMeme.id)
  assert.equal(changedSense.meaning, changed.senses[0].meaning)
  assert.equal(changedSense.status, 'owner-confirmed')
  assert.match(changedSense.updatedAt, /^\d{4}-\d{2}-\d{2}T/)
  const added = updated.senses.find((s) => s.meaning === changed.senses[1].meaning)
  assert.equal(added.status, 'owner-confirmed')
  assert.equal(added.kind, 'meme')
  assert.equal(updated.senses.find((s) => s.id === original.id).meaning, '字面上的测试含义。')
  assert.equal(updated.senses.find((s) => s.id === original.id).status, 'reference')
  assert.match(fs.readFileSync(store.file, 'utf8'), /另一条/)
  assert.notEqual(firstHash, sha(store.file))
})

test('invalid or stale edits are rejected atomically and leave the real file untouched', async (t) => {
  const store = tempStore(t)
  const handle = createRpcHandler(store)
  const created = (await handle('save', draftExample)).value
  const diskHash = sha(store.file)
  const entry = created.entry

  const missingMeaning = await handle('save', {
    id: entry.id, expectedUpdatedAt: created.entry.updatedAt, term: '测试梗', category: '', aliases: [],
    senses: [{ kind: 'meme', meaning: '' }],
  })
  assert.equal(missingMeaning.value.ok, false)
  assert.match(missingMeaning.value.text, /至少需要保留一条填写了「意思」的梗义/)
  assert.equal(sha(store.file), diskHash)

  const invalidOriginalOnly = await handle('save', {
    id: entry.id, term: '测试梗', category: '', aliases: [],
    senses: [{ id: entry.senses.find((s) => s.kind === 'original').id, kind: 'original', meaning: '只留字面义' }],
  })
  assert.equal(invalidOriginalOnly.value.ok, false)
  assert.match(invalidOriginalOnly.value.text, /至少需要保留一条/)
  assert.equal(sha(store.file), diskHash)

  const stale = await handle('save', {
    id: entry.id, expectedUpdatedAt: '1999-01-01T00:00:00.000Z', term: '测试梗', category: '', aliases: [],
    senses: [{ kind: 'meme', meaning: '不应覆盖新内容' }],
  })
  assert.equal(stale.value.ok, false)
  assert.match(stale.value.text, /刚刚有更新/)
  assert.equal(sha(store.file), diskHash)

  const duplicate = await handle('save', { term: '测试谐音', category: '', aliases: [], senses: [{ kind: 'meme', meaning: '重复占用别名' }] })
  assert.equal(duplicate.value.ok, false)
  assert.match(duplicate.value.text, /已经是词条/)
  assert.equal(sha(store.file), diskHash)
})

test('permanent deletion requires a current version, backs up, and removes the whole entry', async (t) => {
  const store = tempStore(t)
  const handle = createRpcHandler(store)
  const created = (await handle('save', draftExample)).value
  teach(store, { term: '保留项', meaning: '删除其他词条时不能受影响。' })
  const state = await handle('list', {})
  const hashBefore = sha(store.file)
  const stale = await handle('delete', { id: created.entry.id, expectedUpdatedAt: 'old-version' })
  assert.equal(stale.value.ok, false)
  assert.match(stale.value.text, /请刷新列表/)
  assert.equal(sha(store.file), hashBefore)

  const deleted = await handle('delete', { id: created.entry.id, expectedUpdatedAt: state.value.updatedAt })
  assert.equal(deleted.value.ok, true)
  assert.equal(deleted.value.removed.term, '测试梗')
  const backup = JSON.parse(fs.readFileSync(store.file + '.bak', 'utf8'))
  assert.ok(backup.entries.some((e) => e.id === created.entry.id))
  const after = await handle('list', {})
  assert.deepEqual(after.value.entries.map((e) => e.term), ['保留项'])
  assert.notEqual(sha(store.file), hashBefore)

  const again = await handle('delete', { id: created.entry.id, expectedUpdatedAt: after.value.updatedAt })
  assert.equal(again.value.ok, false)
  assert.match(again.value.text, /找不到要删除的词条/)
})

test('plugin registers the authenticated management RPC channel when Connection is available', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-meme-book-wired-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const tools = new Map()
  let channel = ''
  let handler = null
  let disposed = false
  const injections = []
  const connection = { rpc: { handle(name, fn) { channel = name; handler = fn; return () => { disposed = true; handler = null } } } }
  const scoped = {
    connection,
    get(name) { return name === 'connection' ? connection : undefined },
    effect(fn) { return fn() },
  }
  const ctx = {
    tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) } },
    inject(names, callback) { injections.push(names); if (names.includes('connection')) callback(scoped) },
  }
  plugin.apply(ctx, { dataDir: dir, mode: 'off' })
  assert.ok(injections.some((names) => JSON.stringify(names) === JSON.stringify(['connection'])))
  assert.equal(channel, RPC_CHANNEL)
  assert.equal(typeof handler, 'function')
  assert.equal(tools.size, 6)
  const saved = await handler('save', draftExample)
  assert.equal(saved.ok, true)
  assert.equal(saved.value.ok, true)
  const found = await tools.get('meme_book_lookup').execute({ text: '测试梗' })
  assert.equal(found.found, true)
  assert.match(found.text, /保留原意和玩笑口气/)
  const listed = await handler('list', {})
  assert.equal(listed.value.entries.length, 1)
  assert.equal(disposed, false)
})

test('browser artifact registers a sidebar entry and main panel and exposes pure UI helpers', () => {
  const code = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let loaded = null
  const appended = []
  const document = {
    getElementById() { return null },
    createElement() { return { id: '', textContent: '', parentNode: null } },
    head: { appendChild(node) { node.parentNode = this; appended.push(node) } },
  }
  const sandbox = { window: { __ModuleLoader__: { load(definition) { loaded = definition } } }, document, requestAnimationFrame: (fn) => (fn(), 0), cancelAnimationFrame() {}, Date, console }
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  assert.equal(loaded.id, 'dsh-meme-book')
  const React = {
    createElement(type, props, ...children) { return { type, props, children } },
    Fragment: 'Fragment',
    useState(value) { return [value, () => {}] },
    useEffect() {},
    useRef(value) { return { current: value } },
    useCallback(fn) { return fn },
  }
  const exported = loaded.factory((name) => {
    assert.equal(name, 'react')
    return React
  })
  assert.equal(JSON.stringify(exported.inject), JSON.stringify(['slots']))
  assert.equal(typeof exported.apply, 'function')
  const registrations = []
  const ctx = {
    effect(fn) { return fn() },
    slots: {
      inject(name, callback) { return callback() },
      register(config, component) { registrations.push({ config, component }); return () => {} },
    },
  }
  exported.apply(ctx)
  assert.equal(appended.length, 1)
  assert.equal(appended[0].id, 'dsh-meme-book/styles')
  assert.match(appended[0].textContent, /\.mbk-scroll\{[^}]*height:100%[^}]*min-height:0[^}]*overflow-y:auto[^}]*overflow-x:hidden\}/)
  assert.match(code, /return h\('div', \{ className: 'mbk-scroll' \},\s*h\('div', \{ className: 'mbk-page' \},/)
  assert.deepEqual(JSON.parse(JSON.stringify(registrations.map((r) => ({ ...r.config, ...(r.config.label ? { label: typeof r.config.label } : {}) })))), [
    { name: 'sidebar.panellist', id: 'dsh-meme-book', order: 24, label: 'function' },
    { name: 'main', key: 'dsh-meme-book' },
  ])
  assert.equal(registrations[0].config.label(), '梗本')
  assert.equal(typeof registrations[0].component, 'function')
  assert.equal(typeof registrations[1].component, 'function')

  const MB = exported.__MB
  const entryA = { term: '甲', aliases: ['甲别名'], category: '类', senses: [{ kind: 'meme', meaning: '原意', status: 'owner-confirmed' }, { kind: 'original', meaning: '字面', status: 'reference' }] }
  assert.equal(MB.matchesQuery(entryA, '甲别名'), true)
  assert.equal(MB.matchesQuery(entryA, '不存在'), false)
  assert.equal(JSON.stringify(MB.sortedSenses(entryA).map((s) => effective(s))), JSON.stringify(['owner-confirmed', 'reference']))
  function effective(s) { return MB.effectiveStatus(s) }
  assert.equal(MB.entryTone(entryA).label, '主人确认 · 最高优先')
  assert.equal(JSON.stringify(MB.splitLines('甲\n 乙 \n\n丙')), JSON.stringify(['甲', '乙', '丙']))
  const draft = MB.toDraft({ id: 'm1', term: '甲', aliases: ['乙', '丙'], senses: [{ id: 's1', kind: 'meme', meaning: '意思', examples: ['例1', '例2'], avoidWhen: ['禁1'] }], status: 'active', createdAt: 't0', updatedAt: 't1' }, 'v1')
  assert.equal(draft.aliases, '乙\n丙')
  assert.equal(draft.senses[0].examples, '例1\n例2')
  assert.equal(draft.senses[0].avoidWhen, '禁1')
  const payload = MB.draftSensesForSave([{ id: 's1', kind: 'meme', meaning: '新意思', usage: '', origin: '', examples: '例1', avoidWhen: '' }, { kind: 'original', meaning: '字面' }])
  assert.deepEqual({ ...payload[0] }, { id: 's1', kind: 'meme', meaning: '新意思', usage: '', origin: '', examples: '例1', avoidWhen: '' })
  assert.deepEqual({ ...payload[1] }, { kind: 'original', meaning: '字面' })
})

test('package manifest publishes the Host entry and browser client as one DSH bundle', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.name, 'dsh-meme-book')
  assert.equal(manifest.version, '0.6.1')
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./client'], './client.js')
  assert.ok(manifest.files.includes('client.js'))
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.client.immediately, true)
  assert.ok(Array.isArray(manifest.dsh.client.inject))
  assert.equal(fs.existsSync(new URL('../client.js', import.meta.url)), true)
})
