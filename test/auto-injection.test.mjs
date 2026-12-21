import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStore } from '../lib/store.mjs'
import { emptyBook, applyTeaching, mergeExtraction, buildAutoInjection, isMetaQuestion, isPureSmalltalk } from '../lib/core.mjs'
import { library, setAutoInject } from '../lib/manage.mjs'
import { createRpcHandler } from '../lib/rpc.mjs'
import { apply, lastUserTextFromMessages } from '../index.js'

function tempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function seedBook() {
  const book = emptyBook()
  const taught = applyTeaching(book, {
    term: '测试梗',
    correction: '熟人之间半开玩笑的调侃，不是认真夸奖',
    aliases: ['试梗'],
    usage: '熟人开玩笑时顺着调侃，不要夸成认真夸奖',
    examples: ['你又来这套，测试梗是吧', '别夸了，这不就是测试梗'],
    avoidWhen: ['对方认真求助时别用'],
  })
  assert.equal(taught.ok, true)
  const ownerSense = taught.entry.senses.find((s) => s.status === 'owner-confirmed')
  ownerSense.origin = '主人之前保存的测试说明'

  const hot = {
    term: '热梗',
    senses: [{
      meaning: '形容场面突然很热闹的玩笑说法',
      usage: '群里热闹起来时轻松调侃一句',
      origin: '这是视频里的出处说明',
      examples: ['这下真成热梗现场了'],
      strength: 'explicit',
    }],
  }
  assert.equal(mergeExtraction(book, { memes: [hot] }, { id: 'BVhot1', title: '视频甲', url: 'https://example.invalid/hot' }).addedEntries.length, 1)
  assert.equal(mergeExtraction(book, { memes: [hot] }, { id: 'BVhot2', title: '视频乙', url: 'https://example.invalid/hot2' }).updatedSenses, 1)

  const cold = {
    term: '冷门梗',
    senses: [{ meaning: '某个非常小众圈子的自嘲说法', strength: 'contextual' }],
  }
  assert.equal(mergeExtraction(book, { memes: [cold] }, { id: 'BVcold', title: '视频丙', url: 'https://example.invalid/cold' }).addedEntries.length, 1)

  const phonetic = applyTeaching(book, {
    term: '傻鱼',
    correction: '熟人间带着笑意的调侃，不是真的骂人笨',
    usage: '关系好的人互相打趣时用，带笑意',
    examples: ['你这条傻鱼又忘带钥匙了'],
  })
  assert.equal(phonetic.ok, true)
  return book
}

test('shared auto-inject switch defaults off, validates input and persists without touching the library', async (t) => {
  const root = tempDir(t, 'dsh-meme-settings-')
  const store = createStore(root)
  const book = emptyBook()
  applyTeaching(book, { term: '测试梗', correction: '只在测试里用的说法' })
  store.save(book)
  const before = fs.readFileSync(store.file, 'utf8')

  assert.deepEqual(store.loadSettings(), { autoInject: false })
  assert.deepEqual(library(store).settings, { autoInject: false })
  assert.equal(setAutoInject(store, { enabled: 'yes' }).ok, false)
  assert.equal(setAutoInject(store, {}).ok, false)
  assert.equal(store.loadSettings().autoInject, false)
  assert.equal(fs.existsSync(store.settingsFile), false)

  const on = setAutoInject(store, { enabled: true })
  assert.equal(on.ok, true)
  assert.equal(on.autoInject, true)
  assert.match(on.text, /DSH 和 QQ 共用/)
  assert.equal(fs.readFileSync(store.file, 'utf8'), before)
  assert.equal(fs.existsSync(store.file + '.bak'), false)
  assert.deepEqual(createStore(root).loadSettings(), { autoInject: true })
  assert.equal(library(createStore(root)).settings.autoInject, true)

  const rpc = createRpcHandler(store)
  const off = await rpc('setAutoInject', { enabled: false })
  assert.equal(off.ok, true)
  assert.equal(off.value.ok, true)
  assert.equal(off.value.autoInject, false)
  assert.equal((await rpc('list', {})).value.settings.autoInject, false)
  assert.equal((await rpc('setAutoInject', { enabled: 1 })).value.ok, false)

  fs.writeFileSync(store.settingsFile, '{broken', 'utf8')
  assert.equal(store.loadSettings().autoInject, false, 'malformed settings fail closed')
})

test('auto reference is gated by status, evidence and the kind of message', () => {
  const book = seedBook()

  const ownerBrief = buildAutoInjection(book, '他刚才说测试梗')
  assert.deepEqual(ownerBrief.terms, ['测试梗'])
  assert.match(ownerBrief.block, /主人确认·最高优先/)
  assert.match(ownerBrief.block, /怎么用\/语气：熟人开玩笑时顺着调侃/)
  assert.match(ownerBrief.block, /意思：熟人之间半开玩笑的调侃/)
  assert.match(ownerBrief.block, /例：「你又来这套，测试梗是吧」/)
  assert.ok(ownerBrief.block.indexOf('怎么用/语气') < ownerBrief.block.indexOf('意思：'))
  assert.ok(ownerBrief.block.indexOf('意思：') < ownerBrief.block.indexOf('例：'))
  assert.doesNotMatch(ownerBrief.block, /主人之前保存的测试说明/, 'ordinary chat does not volunteer the origin')
  assert.ok(ownerBrief.block.length <= 1200)

  const ownerMeta = buildAutoInjection(book, '测试梗是什么意思？')
  assert.equal(ownerMeta.meta, true)
  assert.match(ownerMeta.block, /对方像是在问梗/)
  assert.match(ownerMeta.block, /主人之前保存的测试说明/)
  assert.match(ownerMeta.block, /别硬套：对方认真求助时别用/)

  const hotBrief = buildAutoInjection(book, '刚才群里有人说热梗')
  assert.deepEqual(hotBrief.terms, ['热梗'])
  assert.match(hotBrief.block, /视频自动学习·只作参考/)
  assert.match(hotBrief.block, /怎么用\/语气：群里热闹起来时轻松调侃一句/)
  assert.match(hotBrief.block, /可以这样接|例：/)
  assert.doesNotMatch(hotBrief.block, /这是视频里的出处说明/)
  const hotMeta = buildAutoInjection(book, '热梗是什么梗')
  assert.match(hotMeta.block, /这是视频里的出处说明/)

  assert.equal(buildAutoInjection(book, '他刚才提到冷门梗').block, '', 'thin single-source entry is withheld from ordinary chat')
  const coldMeta = buildAutoInjection(book, '冷门梗是什么意思')
  assert.deepEqual(coldMeta.terms, ['冷门梗'])
  assert.match(coldMeta.block, /低热·仅因对方在明确问这个梗才附上/)

  assert.equal(buildAutoInjection(book, '他刚才说沙鱼').block, '', 'phonetic match is withheld from ordinary chat')
  const phoneticMeta = buildAutoInjection(book, '沙鱼是什么意思')
  assert.deepEqual(phoneticMeta.terms, ['傻鱼'])
  assert.match(phoneticMeta.block, /同音候选·不是字面命中/)
  assert.match(phoneticMeta.block, /主人确认·最高优先/)
  assert.match(phoneticMeta.block, /熟人间带着笑意的调侃/)
})

test('pure reactions do not trigger auto reference, while an explicit meaning question still can', () => {
  const book = emptyBook()
  applyTeaching(book, { term: '666', correction: '夸人很厉害、操作很亮眼', usage: '看到厉害操作时夸一句' })
  assert.equal(isPureSmalltalk('哈哈哈哈！'), true)
  assert.equal(isPureSmalltalk('666'), true)
  assert.equal(isPureSmalltalk('今天天气不错'), false)
  assert.equal(isMetaQuestion('666是什么意思'), true)
  assert.equal(buildAutoInjection(book, '666').block, '')
  assert.equal(buildAutoInjection(book, '哈哈哈哈').block, '')
  const asked = buildAutoInjection(book, '666是什么意思')
  assert.deepEqual(asked.terms, ['666'])
  assert.match(asked.block, /夸人很厉害/)
})

test('auto reference enforces the character budget including its prompt header', () => {
  const book = emptyBook()
  for (const term of ['长梗甲', '长梗乙', '长梗丙', '长梗丁']) {
    const long = '这是一段较长的测试释义用来确认自动参考不会把整本梗本塞进提示里'.repeat(5)
    mergeExtraction(book, { memes: [{ term, senses: [{ meaning: long, usage: long, examples: [long], strength: 'explicit' }] }] }, { id: 'BV-' + term, title: '测试视频', url: 'https://example.invalid/' + term })
  }
  const result = buildAutoInjection(book, '长梗甲长梗乙长梗丙长梗丁', { topK: 5, maxChars: 400 })
  assert.ok(result.block.length > 0)
  assert.ok(result.block.length <= 400, `block length ${result.block.length}`)
  assert.ok(result.hits.length < 4, 'too many entries should be trimmed instead of exceeding the budget')
  assert.match(result.block, /【梗本·接话参考/)
  const defaults = buildAutoInjection(book, '长梗甲长梗乙长梗丙长梗丁', { topK: 5 })
  assert.ok(defaults.block.length <= 1200)
})

test('DSH systemPrompt section and the management RPC share the same default-off switch', async (t) => {
  const root = tempDir(t, 'dsh-meme-plugin-')
  const tools = []
  const sections = []
  const disposers = []
  let rpcHandler = null
  const logger = { info() {}, debug() {}, warn() {} }
  const ctx = {
    logger,
    tools: { register(definition) { tools.push(definition); return () => {} } },
    effect(fn) { disposers.push(fn()) },
    inject(names, fn) {
      if (names.includes('systemPrompt')) {
        fn({
          systemPrompt: { section(definition) { sections.push(definition); return () => {} } },
          effect(callback) { disposers.push(callback()) },
        })
      } else if (names.includes('connection')) {
        fn({
          connection: { rpc: { handle(_name, handler) { rpcHandler = handler; return () => {} } } },
          effect(callback) { disposers.push(callback()) },
        })
      }
    },
  }
  apply(ctx, { dataDir: root, mode: 'off' })
  t.after(() => { for (const dispose of disposers) { try { if (typeof dispose === 'function') dispose() } catch {} } })

  assert.equal(tools.length, 6)
  assert.equal(sections.length, 1)
  assert.equal(typeof sections[0].text, 'function')
  assert.equal(typeof rpcHandler, 'function')
  const teachTool = tools.find((tool) => tool.name === 'meme_book_teach')
  const taught = await teachTool.execute({ term: '测试梗', meaning: '熟人间的玩笑调侃', usage: '熟人打趣时用，不带恶意', examples: ['你又来测试梗了'] })
  assert.equal(taught.ok, true)

  const deriveMessages = () => [{ role: 'user', content: [{ type: 'text', text: '他刚才说测试梗' }] }]
  const context = { session: { deriveMessages } }
  assert.equal(sections[0].text(context), '', 'disabled by default')
  assert.equal((await rpcHandler('list', {})).value.settings.autoInject, false)

  const enabled = await rpcHandler('setAutoInject', { enabled: true })
  assert.equal(enabled.value.ok, true)
  assert.equal(enabled.value.autoInject, true)
  const injected = sections[0].text(context)
  assert.match(injected, /【梗本·接话参考/)
  assert.match(injected, /测试梗/)
  assert.match(injected, /熟人间的玩笑调侃/)
  assert.equal(sections[0].text({ session: { deriveMessages: () => [{ role: 'user', content: [{ type: 'text', text: '哈哈哈' }] }] } }), '')
  assert.equal(sections[0].text({ session: { deriveMessages: () => [{ role: 'user', content: [{ type: 'image', url: 'x' }] }] } }), '')

  assert.equal(lastUserTextFromMessages([{ role: 'assistant', content: 'a' }, { role: 'user', content: '第一句' }, { role: 'assistant', content: 'b' }, { role: 'user', content: [{ type: 'text', text: '最后一句' }] }]), '最后一句')
  assert.equal(lastUserTextFromMessages([{ role: 'assistant', content: '只有回复' }]), '')

  const disabled = await rpcHandler('setAutoInject', { enabled: false })
  assert.equal(disabled.value.ok, true)
  assert.equal(sections[0].text(context), '')
})
