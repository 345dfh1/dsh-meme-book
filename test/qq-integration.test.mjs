import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createMemeChannel, extractBiliTargets, parseLearnCommand } from '../lib/channel.mjs'
import { createAurabotModule, AURABOT_MODULE_ID, AURABOT_MODULE_VERSION } from '../lib/aurabot-entry.mjs'
import { provisionAurabotModule, resolveAurabotModulesDir } from '../lib/aurabot-bridge.mjs'
import { startStandaloneQQ, resolveQQConfig, messageTextOf } from '../lib/qq-standalone.mjs'
import { EXTRACTION_SYSTEM, EXTRACTION_SYSTEM_COMPACT, DEFAULT_MAX_OUTPUT_TOKENS } from '../lib/extract.mjs'

const BV1 = 'BV1GJ411x7h7'
const BV2 = 'BV1xx411c7mD'
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

function tempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('Bilibili target extraction handles shares, short links, duplicates and command syntax', () => {
  const text = `看看 https://www.bilibili.com/video/${BV1}/?p=2 还有 ${BV1}、av170001、https://b23.tv/abcd123`
  assert.deepEqual(extractBiliTargets(text, { limit: 3 }), [
    `https://www.bilibili.com/video/${BV1}/?p=2`, 'av170001', 'https://b23.tv/abcd123',
  ])
  assert.deepEqual(extractBiliTargets(`x ${BV1} y ${BV2}`, { limit: 1 }), [BV1])
  assert.deepEqual(extractBiliTargets('没有链接的普通聊天'), [])
  assert.equal(parseLearnCommand(' /学梗  https://b23.tv/abcd123 '), 'https://b23.tv/abcd123')
  assert.equal(parseLearnCommand('/记梗'), '')
  assert.equal(parseLearnCommand('/梗本'), null)
  assert.equal(parseLearnCommand('学梗 BV1GJ411x7h7'), null)
})

test('shared channel auto-learns only owner private links, serially, and answers /学梗 only to the owner', async (t) => {
  const scheduled = []
  const calls = []
  const channel = createMemeChannel({
    isOwner: (id) => id === 'owner',
    learnImpl: async (target, { via }) => {
      calls.push({ target, via })
      if (via === 'auto' && calls.length === 1) await tick(10)
      return { ok: true, learned: 1, terms: ['测试梗'], text: `学好 ${target}` }
    },
    autoDelayMs: 25,
    schedule: (delay, fn) => { const item = { delay, fn, cancelled: false }; scheduled.push(item); return item },
    cancel: (item) => { item.cancelled = true },
  })
  t.after(() => channel.dispose())
  const message = (text, userId = 'owner', kind = 'private') => ({ text, userId, kind, chatId: `${kind}:${userId}` })

  assert.equal(channel.acceptMessage(message(`看图 ${BV1} ${BV2}`, 'guest')), false)
  assert.equal(channel.acceptMessage(message(`看图 ${BV1}`, 'owner', 'group')), false)
  assert.equal(channel.acceptMessage(message(`/学梗 ${BV1}`)), false)
  assert.equal(channel.acceptMessage(message(`/听听 ${BV1}`)), false)
  assert.equal(channel.acceptMessage(message(`听歌 ${BV1}`)), true) // only the /听… command is excluded
  assert.equal(scheduled.length, 1)
  assert.equal(channel.acceptMessage(message(`看看 ${BV1} 和 ${BV2} 以及 ${BV1}`)), true)
  assert.equal(scheduled.length, 3)
  assert.equal(scheduled[1].delay, 25)
  scheduled[1].fn()
  scheduled[2].fn()
  await tick(30)
  assert.deepEqual(calls, [{ target: BV1, via: 'auto' }, { target: BV2, via: 'auto' }])

  const denied = await channel.handleIncoming(message(`/学梗 ${BV1}`, 'guest'))
  assert.deepEqual(denied, { handled: true, reply: null })
  const groupDenied = await channel.handleIncoming(message(`/学梗 ${BV1}`, 'owner', 'group'))
  assert.deepEqual(groupDenied, { handled: true, reply: null })
  assert.equal(calls.length, 2)
  const reply = await channel.handleIncoming(message(`/学梗 ${BV2}`))
  assert.equal(reply.handled, true)
  assert.match(reply.reply, /学好/)
  assert.deepEqual(calls.at(-1), { target: BV2, via: 'command' })
  assert.match(await channel.handleCommand('', message('', 'owner')), /把 B 站视频链接/)

  // A custom synchronous scheduler must not trigger a temporal-dead-zone error.
  const sync = createMemeChannel({
    isOwner: () => true,
    learnImpl: async () => ({ ok: true, learned: 0 }),
    schedule: (_delay, fn) => { fn(); return 'sync-handle' },
    cancel: () => {},
  })
  assert.equal(sync.acceptMessage(message(`sync ${BV1}`)), true)
  await tick(0)
  sync.dispose()
})

test('Aurabot entry registers owner-only commands/tools and serves the market store', async (t) => {
  const dir = tempDir(t, 'dsh-meme-aura-')
  const calls = []
  const handlers = {}
  const commands = []
  const rules = []
  const tools = []
  const toolFactories = []
  const disposers = []
  const moduleDef = createAurabotModule(
    { dataDir: dir, autoDelayMs: 0 },
    {
      learnImpl: async (target, { via }) => {
        calls.push({ target, via })
        return { ok: true, learned: 1, terms: ['测试梗'], text: `学好了：${target}` }
      },
    },
  )
  assert.equal(moduleDef.id, AURABOT_MODULE_ID)
  assert.equal(AURABOT_MODULE_ID, 'dsh-meme-book')
  assert.equal(moduleDef.api, 1)
  assert.equal(moduleDef.version, AURABOT_MODULE_VERSION)
  const api = {
    on(event, fn) { (handlers[event] ||= []).push(fn) },
    command(def) { commands.push(def) },
    rule(fn) { rules.push(fn) },
    defineTool(def) { return def },
    tool(factory) {
      toolFactories.push(factory)
      const privateOwner = factory({ chat: { kind: 'private', userId: '100', chatId: 'private:100' }, sessionId: 's1' })
      if (privateOwner) tools.push(privateOwner)
    },
    isOwner: (id) => id === '100',
    core: { hub: { turnSendersAllOwner: () => true } },
    ask: async () => { throw new Error('ask must not be called when learnImpl is injected') },
    log: { info() {}, warn() {}, debug() {} },
    onDispose(fn) { disposers.push(fn) },
  }
  const instance = moduleDef.setup(api)
  assert.equal(instance.store.load().entries.length, 0)
  assert.deepEqual(commands.map((c) => c.name), ['学梗', '梗本', '补梗', '投稿', '纠错', '梗风'])
  assert.deepEqual(commands[0].aliases, ['记梗'])
  assert.deepEqual(commands[1].aliases, ['梗库', '我的梗本'])
  assert.equal(tools.length, 1)
  assert.equal(tools[0].name, 'meme_book')
  assert.deepEqual(rules[0]('system'), [])
  assert.ok(rules[0]('chat').some((line) => line.includes('meme_book')))

  const corrected = await tools[0].execute({ action: 'correct', term: '测试梗', correction: '熟人玩笑时的调侃，不是夸人。' })
  assert.equal(corrected.ok, true)
  assert.equal(instance.store.load().entries[0].term, '测试梗')
  const found = await tools[0].execute({ action: 'search', term: '测试梗' })
  assert.equal(found.ok, true)
  assert.match(found.message, /熟人玩笑时的调侃/)
  const forgot = await tools[0].execute({ action: 'forget', term: '测试梗' })
  assert.equal(forgot.ok, true)
  assert.equal(instance.store.load().entries.filter((e) => e.status !== 'forgotten').length, 0)

  handlers.message[0]({ kind: 'group', userId: '100', text: `群 ${BV1}` })
  handlers.message[0]({ kind: 'private', userId: '999', text: `路人 ${BV1}` })
  handlers.message[0]({ kind: 'private', userId: '100', text: `主人 ${BV1}` })
  assert.equal(calls.length, 0)
  await tick(15)
  assert.deepEqual(calls, [{ target: BV1, via: 'auto' }])
  assert.match(await commands[0].run(BV2, { kind: 'private', userId: '100' }), /学好了/)
  assert.deepEqual(calls.at(-1), { target: BV2, via: 'command' })
  assert.equal((await instance.learn(BV1)).ok, true)
  assert.equal(calls.length, 3)

  await tools[0].execute({ action: 'correct', term: '测试梗', correction: '熟人玩笑时的调侃，不是夸人。' })
  assert.equal(instance.getSettings().autoInject, false)
  const ownerChat = { kind: 'private', userId: '100', chatId: 'private:100' }
  const offPrompt = await handlers.prompt[0]([{ type: 'text', text: '原提示' }], { chat: ownerChat, queryText: '测试梗' })
  assert.equal(offPrompt, undefined)
  instance.setAutoInject(true)
  const injected = await handlers.prompt[0]([{ type: 'text', text: '原提示' }], { chat: ownerChat, queryText: '测试梗' })
  assert.equal(injected.length, 2)
  assert.match(injected[1].text, /测试梗/)
  assert.match(injected[1].text, /主人确认/)
  assert.equal(await handlers.prompt[0]([{ type: 'text', text: '原提示' }], { chat: ownerChat, queryText: '哈哈哈' }), undefined)
  instance.setAutoInject(false)
  assert.equal(await handlers.prompt[0]([{ type: 'text', text: '原提示' }], { chat: ownerChat, queryText: '测试梗' }), undefined)
  assert.match(await commands[1].run(), /本地梗本（市场版）/)
  assert.ok(fs.existsSync(instance.store.file))
  assert.ok(instance.store.file.startsWith(dir))

  // System sessions get no tool; even if the tool is invoked in a group or by
  // a non-owner, the mutation branches refuse it.
  assert.deepEqual(toolFactories[0]({ chat: { kind: 'system' }, sessionId: 's1' }), [])
  const groupTool = toolFactories[0]({ chat: { kind: 'group', userId: '100' }, sessionId: 's1' })
  const deniedGroup = await groupTool.execute({ action: 'correct', term: '群里不该写', correction: '群里不能写。' })
  assert.equal(deniedGroup.ok, false)
  const otherPrivateTool = toolFactories[0]({ chat: { kind: 'private', userId: '999' }, sessionId: 's1' })
  assert.equal(otherPrivateTool.name, 'meme_book')
  const deniedCorrect = await otherPrivateTool.execute({ action: 'correct', term: '不该写', correction: '非主人不能写。' })
  assert.equal(deniedCorrect.ok, false)
  assert.equal(instance.store.load().entries.some((e) => e.term === '不该写'), false)
  for (const fn of disposers) fn()
})

test('Aurabot production extraction gives the model enough room and retries truncated output compactly', async (t) => {
  const dir = tempDir(t, 'dsh-meme-aura-llm-')
  const json = (data) => ({ ok: true, status: 200, json: async () => data })
  const keys = { img_url: 'https://i0.hdslb.com/bfs/wbi/' + 'a'.repeat(32) + '.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/' + 'b'.repeat(32) + '.png' }
  const fetchImpl = async (rawUrl) => {
    const url = String(rawUrl)
    if (url.includes('/x/web-interface/nav')) return json({ code: -101, message: '未登录', data: { wbi_img: keys } })
    if (url.includes('/x/web-interface/wbi/view')) return json({ code: 0, data: {
      bvid: BV1, aid: 1, cid: 1001, title: '《完整梗测试》', desc: '介绍完整梗。', duration: 30, owner: { name: '测试作者' },
      pages: [{ cid: 1001, part: '正片' }],
    } })
    if (url.includes('/x/tag/archive/tags')) return json({ code: 0, data: [{ tag_name: '梗百科' }] })
    if (url.includes('/x/player/wbi/v2')) return json({ code: 0, data: { need_login_subtitle: false, subtitle: { subtitles: [{ lan: 'ai-zh', lan_doc: '中文（自动生成）', subtitle_url: '//aisubtitle.hdslb.com/test.json' }] } } })
    if (url === 'https://aisubtitle.hdslb.com/test.json') return json({ body: [{ content: '完整梗就是夸人很有条理，例句：你真是完整梗。' }] })
    throw new Error('unexpected fixture URL: ' + url)
  }
  const asked = []
  const partial = '{"memes":[{"term":"半截梗","senses":[{"meaning":"还没写完'
  const valid = '{"memes":[{"term":"完整梗","category":"夸赞","senses":[{"meaning":"夸人做事很有条理","examples":["你真是完整梗"],"evidence":["完整梗就是夸人很有条理"],"strength":"explicit"}]}]}'
  const moduleDef = createAurabotModule({ dataDir: dir, autoLearn: false, fetchImpl, maxOutputTokens: 16000 })
  const instance = moduleDef.setup({
    on() {}, command() {}, rule() {}, defineTool(def) { return def }, tool() {}, isOwner: () => true, core: { hub: {} },
    ask: async (options) => { asked.push(options); return asked.length === 1 ? partial : valid },
    log: { info() {}, warn() {}, debug() {} }, onDispose() {},
  })
  const result = await instance.learn('BV1GJ411x7h7')
  assert.equal(result.ok, true)
  assert.equal(result.learned, 1)
  assert.equal(asked.length, 2)
  assert.equal(asked[0].maxTokens, 16000)
  assert.ok(asked[0].maxTokens > 4000)
  assert.equal(asked[0].temperature, 0.15)
  assert.equal(asked[0].system, EXTRACTION_SYSTEM)
  assert.equal(asked[1].maxTokens, asked[0].maxTokens)
  assert.equal(asked[1].system, EXTRACTION_SYSTEM_COMPACT)
  assert.ok(DEFAULT_MAX_OUTPUT_TOKENS > 4000)
  assert.equal(instance.store.load().entries.some((entry) => entry.term === '完整梗'), true)
})

test('Aurabot bridge respects legacy/foreign modules, installs only its own module, and removes it on dispose', async (t) => {
  const root = tempDir(t, 'dsh-meme-bridge-')
  const modules = path.join(root, 'modules')
  fs.mkdirSync(path.join(modules, 'meme-book'), { recursive: true })
  const legacyFile = path.join(modules, 'meme-book', 'index.mjs')
  fs.writeFileSync(legacyFile, '// legacy module, must stay byte-identical\n')
  const before = fs.readFileSync(legacyFile, 'utf8')
  const config = { aurabot: { modulesDir: modules }, dataDir: path.join(root, 'data') }
  const legacy = provisionAurabotModule({ config, moduleOptions: { dataDir: config.dataDir } })
  assert.equal(legacy.installed, false)
  assert.equal(legacy.reason, 'legacy-present')
  assert.equal(fs.existsSync(path.join(modules, 'dsh-meme-book')), false)
  assert.equal(fs.readFileSync(legacyFile, 'utf8'), before)
  assert.equal(resolveAurabotModulesDir(config), modules)
  assert.equal(resolveAurabotModulesDir({ aurabot: { modulesDir: modules + path.sep } }), modules)

  const missing = provisionAurabotModule({ config: { aurabot: { modulesDir: path.join(root, 'no-such-dir') } } })
  assert.equal(missing.reason, 'aurabot-not-found')
  assert.equal(fs.existsSync(path.join(root, 'no-such-dir')), false)

  const cleanModules = path.join(root, 'clean-modules')
  fs.mkdirSync(cleanModules)
  const cleanConfig = { aurabot: { modulesDir: cleanModules } }
  const installed = provisionAurabotModule({ config: cleanConfig, moduleOptions: { dataDir: config.dataDir, autoDelayMs: 1 } })
  assert.equal(installed.installed, true)
  assert.equal(installed.changed, true)
  assert.equal(installed.target, path.join(cleanModules, 'dsh-meme-book'))
  const generated = fs.readFileSync(path.join(installed.target, 'index.mjs'), 'utf8')
  assert.match(generated, /createAurabotModule/)
  assert.match(generated, /\.\/runtime\/lib\/aurabot-entry\.mjs/)
  assert.match(generated, /dsh-meme-book/)
  assert.ok(fs.existsSync(path.join(installed.target, '.dsh-meme-book-bridge.json')))
  assert.ok(fs.existsSync(path.join(installed.target, 'runtime', 'lib', 'extract.mjs')))
  assert.ok(fs.existsSync(path.join(installed.target, 'runtime', 'vendor', 'pinyin', 'index.mjs')))
  const loaded = await import(pathToFileURL(path.join(installed.target, 'index.mjs')).href + '?t=' + Date.now())
  assert.equal(loaded.default.id, 'dsh-meme-book')
  assert.equal(loaded.default.api, 1)
  assert.equal(loaded.default.version, AURABOT_MODULE_VERSION)
  const again = provisionAurabotModule({ config: cleanConfig, moduleOptions: { dataDir: config.dataDir, autoDelayMs: 1 } })
  assert.equal(again.installed, true)
  assert.equal(again.changed, false)
  assert.notEqual(installed.dispose, again.dispose)
  installed.dispose()
  assert.equal(fs.existsSync(installed.target), false)
  again.dispose()

  const foreignModules = path.join(root, 'foreign-modules')
  const foreignTarget = path.join(foreignModules, 'dsh-meme-book')
  fs.mkdirSync(foreignTarget, { recursive: true })
  fs.writeFileSync(path.join(foreignTarget, 'index.mjs'), '// hand-written\n')
  const occupied = provisionAurabotModule({ config: { aurabot: { modulesDir: foreignModules } } })
  assert.equal(occupied.installed, false)
  assert.equal(occupied.reason, 'occupied')
  assert.equal(fs.readFileSync(path.join(foreignTarget, 'index.mjs'), 'utf8'), '// hand-written\n')
  occupied.dispose()
  assert.ok(fs.existsSync(foreignTarget))

  const off = provisionAurabotModule({ config: { mode: 'off', aurabot: { modulesDir: cleanModules } } })
  assert.equal(off.reason, 'disabled-by-mode')
})

class FakeWebSocket {
  static instances = []
  static reset() { FakeWebSocket.instances = [] }
  constructor(url) {
    this.url = url
    this.readyState = 0
    this.sent = []
    FakeWebSocket.instances.push(this)
    queueMicrotask(() => {
      if (this.readyState !== 0) return
      this.readyState = 1
      this.onopen?.({})
    })
  }
  send(raw) { this.sent.push(JSON.parse(raw)) }
  close(code = 1000) {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code })
  }
  emit(obj) { this.onmessage?.({ data: JSON.stringify(obj) }) }
}

test('standalone OneBot listener only handles owner private messages and sends replies through HTTP', async (t) => {
  FakeWebSocket.reset()
  const calls = []
  const httpCalls = []
  const fetchImpl = async (url, init) => {
    httpCalls.push({ url, init, body: JSON.parse(init.body) })
    return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { message_id: 1 } }) }
  }
  const instance = startStandaloneQQ({
    config: {
      autoLearn: true,
      qq: { enabled: true, wsUrl: 'ws://onebot.test/ws', wsToken: 'ws-secret', httpUrl: 'http://onebot.test/', httpToken: 'http-secret', ownerQQ: '100', autoDelayMs: 5 },
    },
    WebSocketImpl: FakeWebSocket,
    fetchImpl,
    logger: { info() {}, warn() {}, debug() {} },
    learnImpl: async (target, { via }) => {
      calls.push({ target, via })
      return { ok: true, learned: 1, terms: ['测试梗'], text: `学好了 ${target}` }
    },
  })
  t.after(() => instance.dispose())
  assert.equal(instance.active, true)
  instance.start()
  assert.equal(FakeWebSocket.instances.length, 1)
  const ws = FakeWebSocket.instances[0]
  assert.match(ws.url, /^ws:\/\/onebot\.test\/ws\?access_token=ws-secret$/)
  await tick(0)
  assert.equal(instance.state(), 'connected')

  ws.emit({ post_type: 'message', message_type: 'group', user_id: 100, group_id: 5, message_id: 10, raw_message: `群 ${BV1}` })
  ws.emit({ post_type: 'message', message_type: 'private', user_id: 999, message_id: 11, raw_message: `路人 ${BV1}` })
  ws.emit({ post_type: 'message', message_type: 'private', user_id: 100, message_id: 12, raw_message: `主人看 ${BV1}` })
  ws.emit({ post_type: 'message', message_type: 'private', user_id: 100, message_id: 12, raw_message: `重复 ${BV2}` })
  ws.emit({ post_type: 'message', message_type: 'private', user_id: 100, message_id: 13, raw_message: '这不是 B 站链接' })
  await tick(25)
  assert.deepEqual(calls, [{ target: BV1, via: 'auto' }])
  assert.equal(httpCalls.length, 0)

  ws.emit({ post_type: 'message', message_type: 'private', user_id: 999, message_id: 14, raw_message: `/学梗 ${BV2}` })
  await tick(10)
  assert.equal(httpCalls.length, 0)
  ws.emit({ post_type: 'message', message_type: 'private', user_id: 100, message_id: 15, raw_message: `/学梗 ${BV2}` })
  await tick(25)
  assert.deepEqual(calls, [{ target: BV1, via: 'auto' }, { target: BV2, via: 'command' }])
  assert.equal(httpCalls.length, 1)
  assert.equal(httpCalls[0].url, 'http://onebot.test/send_private_msg')
  assert.equal(httpCalls[0].body.user_id, 100)
  assert.equal(httpCalls[0].body.message, `学好了 ${BV2}`)
  assert.equal(httpCalls[0].init.headers.authorization, 'Bearer http-secret')
  const info = await instance.call('get_login_info')
  assert.deepEqual(info, { message_id: 1 })
  assert.equal(httpCalls.at(-1).url, 'http://onebot.test/get_login_info')
  instance.dispose()
  assert.equal(instance.state(), 'stopped')
})

test('standalone WS echo calls and config fallbacks are wired', async (t) => {
  FakeWebSocket.reset()
  const env = { DSH_MEME_BOOK_QQ_WS_URL: 'ws://env.test', DSH_MEME_BOOK_OWNER_QQ: '777' }
  const q = resolveQQConfig({}, env)
  assert.equal(q.wsUrl, 'ws://env.test')
  assert.equal(q.ownerQQ, '777')
  assert.equal(q.enabled, true)
  const off = resolveQQConfig({ qq: { enabled: false } }, env)
  assert.equal(off.enabled, false)
  const instance = startStandaloneQQ({
    config: { qq: { wsUrl: 'ws://echo.test', ownerQQ: '777' } },
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async () => { throw new Error('HTTP should not be used in WS mode') },
    learnImpl: async () => ({ ok: true }),
  })
  t.after(() => instance.dispose())
  instance.start()
  await tick(0)
  const ws = FakeWebSocket.instances[0]
  assert.equal(instance.state(), 'connected')
  const pending = instance.call('get_status')
  assert.equal(ws.sent.length, 1)
  assert.equal(ws.sent[0].action, 'get_status')
  ws.emit({ status: 'ok', retcode: 0, data: { online: true }, echo: ws.sent[0].echo })
  assert.deepEqual(await pending, { online: true })
  instance.dispose()

  FakeWebSocket.reset()
  const reconnect = startStandaloneQQ({
    config: { qq: { wsUrl: 'ws://retry.test', ownerQQ: '777' } },
    WebSocketImpl: FakeWebSocket,
    learnImpl: async () => ({ ok: true }),
  })
  t.after(() => reconnect.dispose())
  reconnect.start()
  await tick(0)
  const first = FakeWebSocket.instances[0]
  const closed = reconnect.call('get_status')
  first.close(1006)
  await assert.rejects(closed, /断开/)
  assert.equal(reconnect.state(), 'connecting')
  reconnect.dispose()
})

test('standalone helper normalizes OneBot string/array messages and refuses incomplete config', () => {
  assert.equal(messageTextOf({ raw_message: '看[CQ:image,file=x] https://b23.tv/a ' }), '看 https://b23.tv/a')
  assert.equal(messageTextOf({ message: [{ type: 'text', data: { text: ' /学梗 ' } }, { type: 'at', data: { qq: '1' } }] }), '/学梗 @1')
  const missing = startStandaloneQQ({ config: {}, learnImpl: async () => ({ ok: true }) })
  assert.equal(missing.active, false)
  assert.equal(missing.reason, 'missing-ws-url')
  const noOwner = startStandaloneQQ({ config: { qq: { wsUrl: 'ws://x' } }, learnImpl: async () => ({ ok: true }), WebSocketImpl: FakeWebSocket })
  assert.equal(noOwner.reason, 'missing-owner-qq')
})
