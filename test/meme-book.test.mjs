import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as plugin from '../index.js'
import { createStore, resolveDataDir } from '../lib/store.mjs'
import { lookup, teach, forget, stats } from '../lib/service.mjs'
import { applyTeaching, emptyBook, mergeExtraction, sanitizeBook, statsOf } from '../lib/core.mjs'

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-meme-book-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return createStore(dir)
}

test('teaches the original intent, tone, original meaning and context warnings', (t) => {
  const store = tempStore(t)
  const res = teach(store, {
    term: '傻鱼', aliases: ['啥鱼'], category: '谐音调侃',
    meaning: '表面写「啥鱼」，实际是谐音「傻鱼」，是在调侃、骂鱼傻，带玩笑口气；不是说鱼的品种。',
    originalMeaning: '字面是在问鱼的品种。',
    usage: '熟人之间拿来开涮、调侃；不要把它洗成夸奖。',
    avoidWhen: ['对方真的在问鱼的种类、品种时。'], examples: ['烧鹅：啥鱼'],
  })
  assert.equal(res.ok, true)
  assert.equal(res.created, true)
  const s = stats(store)
  assert.equal(s.stats.entries, 1)
  assert.equal(s.stats.owner, 1)
  assert.equal(s.stats.originalSenses, 1)
  assert.ok(fs.existsSync(store.file))
})

test('literal alias lookup surfaces owner-confirmed meaning with original stance', (t) => {
  const store = tempStore(t)
  teach(store, { term: '傻鱼', aliases: ['啥鱼'], meaning: '谐音「傻鱼」，是调侃骂鱼傻，不是问品种。', originalMeaning: '字面是在问鱼的品种。' })
  const res = lookup(store, { text: '烧鹅：啥鱼' })
  assert.equal(res.ok, true)
  assert.equal(res.found, true)
  assert.deepEqual(res.terms, ['傻鱼'])
  assert.match(res.text, /主人纠正/)
  assert.match(res.text, /不要擅自淡化、洗白/)
  assert.match(res.text, /原意/)
})

test('whole-word phonetic candidate is labelled as a candidate, never as a fact', (t) => {
  const store = tempStore(t)
  teach(store, { term: '傻鱼', aliases: ['啥鱼'], meaning: '谐音「傻鱼」，调侃骂鱼傻。' })
  const res = lookup(store, { text: '他刚才说沙鱼' })
  assert.equal(res.found, true)
  assert.deepEqual(res.terms, ['傻鱼'])
  assert.match(res.text, /同音候选·不是字面命中/)
  assert.match(res.text, /不代表对方一定在玩这个梗/)
})

test('teaching again replaces old meme sense and keeps literal reference', (t) => {
  const store = tempStore(t)
  teach(store, { term: '测试梗', meaning: '旧的注释会被替换。', originalMeaning: '字面本义。' })
  const second = teach(store, { term: '测试梗', meaning: '新的注释保留原本调侃和反讽的力度。' })
  assert.equal(second.ok, true)
  assert.equal(second.created, false)
  const res = lookup(store, { text: '测试梗' })
  assert.match(res.text, /新的注释保留原本调侃和反讽的力度/)
  assert.doesNotMatch(res.text, /旧的注释会被替换/)
  assert.match(res.text, /字面本义/)
})

test('forget marks an entry as forgotten and blocks it from lookup', (t) => {
  const store = tempStore(t)
  teach(store, { term: '测试梗', meaning: '一个测试释义。' })
  const removed = forget(store, { term: '测试梗' })
  assert.equal(removed.ok, true)
  assert.equal(stats(store).stats.entries, 0)
  assert.equal(stats(store).stats.forgotten, 1)
  assert.equal(lookup(store, { text: '测试梗' }).found, false)
})

test('invalid teach input is rejected without creating a data file', (t) => {
  const store = tempStore(t)
  assert.equal(teach(store, { term: '', meaning: 'x' }).ok, false)
  assert.equal(teach(store, { term: '测试梗', meaning: '' }).ok, false)
  assert.equal(fs.existsSync(store.file), false)
})

test('a single-source automatic sense is confirmed immediately and stays usable in lookup', (t) => {
  const store = tempStore(t)
  const book = store.load()
  const source = { id: 'BV-single', title: '示例视频', learnedAt: '2026-12-20T00:00:00.000Z' }
  const merged = mergeExtraction(book, { memes: [{ term: '示例梗', senses: [{ meaning: '这是在调侃对方爱接话，带轻松玩笑口气，不是正式批评。', strength: 'explicit', evidence: ['视频里的例子'] }] }] }, source)
  assert.equal(merged.addedSenses, 1)
  const sense = book.entries[0].senses[0]
  assert.equal(sense.status, 'confirmed')
  assert.equal(sense.sources.length, 1)
  assert.equal(sense.sources[0].id, 'BV-single')
  store.save(book)
  const counts = stats(store).stats
  assert.equal(counts.confirmed, 1)
  assert.equal(counts.pending, 0)
  assert.equal(counts.memeSenses, 1)
  const found = lookup(store, { text: '示例梗' })
  assert.equal(found.found, true)
  assert.match(found.text, /已确认/)
  assert.doesNotMatch(found.text, /待确认|多源确认|单源猜测/)
  assert.match(stats(store).text, /自动已确认 1 个义项/)
  assert.doesNotMatch(stats(store).text, /待确认|多源确认/)
})

test('automatic confirmation preserves every source and enables whole-word phonetic candidates', (t) => {
  const store = tempStore(t)
  const book = store.load()
  const first = { id: 'BV-first', title: '第一个视频', learnedAt: '2026-12-20T00:00:00.000Z' }
  const second = { id: 'BV-second', title: '第二个视频', learnedAt: '2026-12-20T01:00:00.000Z' }
  const payload = { memes: [{ term: '傻鱼', aliases: ['啥鱼'], senses: [{ meaning: '表面写啥鱼，实际是谐音傻鱼，用来调侃对方犯傻，带玩笑语气。', strength: 'explicit' }] }] }
  mergeExtraction(book, payload, first)
  const result = mergeExtraction(book, payload, second)
  assert.equal(result.addedSenses, 0)
  assert.equal(result.updatedSenses, 1)
  const sense = book.entries[0].senses[0]
  assert.equal(sense.status, 'confirmed')
  assert.deepEqual(sense.sources.map((s) => s.id).sort(), ['BV-first', 'BV-second'])
  store.save(book)
  assert.equal(stats(store).stats.confirmed, 1)
  const phonetic = lookup(store, { text: '他刚才说沙鱼' })
  assert.equal(phonetic.found, true)
  assert.match(phonetic.text, /同音候选·不是字面命中/)
})

test('legacy pending senses load as confirmed without losing sources while owner-confirmed stays highest priority', () => {
  const legacy = {
    version: 1,
    entries: [
      {
        id: 'm_legacy', term: '旧梗', status: 'active', aliases: [], category: '',
        senses: [{
          id: 's_legacy', kind: 'meme', status: 'pending', strength: 'contextual',
          meaning: '旧版把单视频自动学来的义项标成待确认，这里保留测试原意。', usage: '', origin: '', examples: [], avoidWhen: [],
          sources: [{ id: 'BV-old', kind: 'video', title: '旧视频', learnedAt: '2026-12-01T00:00:00.000Z', evidence: ['旧证据'] }],
        }],
      },
      {
        id: 'm_owner', term: '主人梗', status: 'active', aliases: [], category: '',
        senses: [
          { id: 's_owner', kind: 'owner', status: 'owner-confirmed', meaning: '主人纠正过的最高优先解释。', sources: [{ id: 'owner', kind: 'owner' }] },
          { id: 's_old_auto', kind: 'meme', status: 'pending', meaning: '自动学来的旧解释。', sources: [{ id: 'BV-other', kind: 'video' }] },
        ],
      },
    ],
    sources: {}, stats: {},
  }
  const clean = sanitizeBook(JSON.parse(JSON.stringify(legacy)))
  const [auto, mixed] = clean.entries
  assert.equal(auto.senses[0].status, 'confirmed')
  assert.equal(auto.senses[0].sources.length, 1)
  assert.equal(auto.senses[0].sources[0].id, 'BV-old')
  assert.deepEqual(auto.senses[0].sources[0].evidence, ['旧证据'])
  assert.equal(mixed.senses[0].status, 'owner-confirmed')
  assert.equal(mixed.senses[1].status, 'confirmed')
  const counts = statsOf(clean)
  assert.equal(counts.pending, 0)
  assert.equal(counts.confirmed, 2)
  assert.equal(counts.owner, 1)
  const taught = applyTeaching(clean, { term: '旧梗', correction: '主人现在明确纠正：这是反讽，不是真的骂人傻。' })
  assert.equal(taught.ok, true)
  const entry = clean.entries.find((e) => e.term === '旧梗')
  assert.equal(entry.senses.filter((s) => s.status !== 'reference' && s.status !== 'superseded').length, 1)
  assert.equal(entry.senses.find((s) => s.status === 'owner-confirmed').strength, 'owner')
  assert.equal(entry.senses.find((s) => s.id === 's_legacy').status, 'superseded')
  const afterTeaching = statsOf(clean)
  assert.equal(afterTeaching.pending, 0)
  assert.equal(afterTeaching.owner, 2)
  assert.equal(afterTeaching.confirmed, 1)
})

test('store persists across instances and keeps a .bak on overwrite', (t) => {
  const store = tempStore(t)
  teach(store, { term: '测试梗', meaning: '第一版原意。' })
  teach(store, { term: '测试梗', meaning: '第二版原意。' })
  assert.equal(fs.existsSync(store.file + '.bak'), true)
  const second = createStore(store.dir)
  assert.match(lookup(second, { text: '测试梗' }).text, /第二版原意/)
})

test('explicit dataDir wins; default is under DSH_HOME/plugins-data', () => {
  const old = process.env.DSH_HOME
  try {
    process.env.DSH_HOME = path.join(os.tmpdir(), 'fake-dsh-home')
    assert.equal(resolveDataDir({}), path.join(process.env.DSH_HOME, 'plugins-data', 'dsh-meme-book'))
    assert.equal(resolveDataDir({ dataDir: 'C:\\illustrative\\memes' }), path.resolve('C:\\illustrative\\memes'))
  } finally {
    if (old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
  }
})

test('plugin registers six DSH tools and works through the public execute interface', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-meme-book-plugin-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  assert.deepEqual(plugin.inject, ['tools'])
  const tools = new Map()
  const disposers = []
  const ctx = { tools: { register(def) { tools.set(def.name, def); const dispose = () => tools.delete(def.name); disposers.push(dispose); return dispose } } }
  plugin.apply(ctx, { dataDir: dir, mode: 'off' })
  assert.deepEqual([...tools.keys()].sort(), ['meme_book_forget', 'meme_book_learn', 'meme_book_lookup', 'meme_book_stats', 'meme_book_style', 'meme_book_teach'])
  for (const def of tools.values()) {
    assert.equal(def.parameters.type, 'object')
    assert.equal(def.parameters.additionalProperties, false)
    assert.equal(typeof def.execute, 'function')
  }
  const taught = await tools.get('meme_book_teach').execute({ term: '测试梗', meaning: '保留原意的测试释义。' })
  assert.equal(taught.ok, true)
  const found = await tools.get('meme_book_lookup').execute({ text: '测试梗' })
  assert.equal(found.found, true)
  assert.match(tools.get('meme_book_lookup').output.render({}, found)[0].text, /保留原意的测试释义/)
  assert.equal((await tools.get('meme_book_stats').execute({})).ok, true)
  assert.equal((await tools.get('meme_book_forget').execute({ term: '测试梗' })).ok, true)
  assert.equal((await tools.get('meme_book_lookup').execute({ text: '测试梗' })).found, false)
  for (const dispose of disposers) dispose()
  assert.equal(tools.size, 0)
})
