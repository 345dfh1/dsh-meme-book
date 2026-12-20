import { createStore, resolveDataDir } from './lib/store.mjs'
import { forget, learn, lookup, stats, teach } from './lib/service.mjs'
import { createRpcHandler, RPC_CHANNEL } from './lib/rpc.mjs'
import { runExtraction } from './lib/extract.mjs'
import { provisionAurabotModule } from './lib/aurabot-bridge.mjs'
import { startStandaloneQQ } from './lib/qq-standalone.mjs'
import { AURABOT_MODULE_VERSION } from './lib/aurabot-entry.mjs'

export const name = 'dsh-meme-book'
export const inject = ['tools']

const textOutput = {
  schema: {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      found: { type: 'boolean' },
      count: { type: 'integer' },
      terms: { type: 'array', items: { type: 'string' } },
      text: { type: 'string' },
    },
    required: ['ok', 'text'],
    additionalProperties: true,
  },
  render: (_args, value) => [{ type: 'text', text: String(value?.text ?? JSON.stringify(value, null, 2)) }],
}

export function apply(ctx, config = {}) {
  config = config || {}
  const store = createStore(resolveDataDir(config))
  const rpcHandler = createRpcHandler(store)
  const llmRuntime = { llm: null, defaultModel: null }
  const logger = ctx.logger || console
  const register = (definition) => ctx.tools.register({ ...definition, output: textOutput })
  const wrap = (fn) => async (args = {}) => {
    try { return await fn(args || {}) } catch (error) { return { ok: false, text: '梗本操作失败：' + String(error?.message || error) } }
  }
  const getService = (scope, key) => {
    try { return scope?.[key] ?? (typeof scope?.get === 'function' ? scope.get(key) : undefined) } catch { return undefined }
  }
  const learnOptions = () => ({
    fetchImpl: typeof config.fetchImpl === 'function' ? config.fetchImpl : globalThis.fetch,
    cookie: config.bilibiliCookie || process.env.DSH_MEME_BOOK_BILI_COOKIE || process.env.MEME_BOOK_BILI_COOKIE || '',
    maxTranscriptChars: config.maxTranscriptChars,
    extract: (material) => {
      const llm = llmRuntime.llm || getService(ctx, 'llm')
      const defaultModel = llmRuntime.defaultModel || getService(ctx, 'agentDefaultModel')
      return runExtraction({ llm, defaultModel, material, maxOutputTokens: config.maxOutputTokens, timeoutMs: config.llmTimeoutMs })
    },
  })
  const learnFromTarget = (target, { via } = {}) => {
    logger.debug?.(`[dsh-meme-book] 从聊天学习路径 ${via || 'chat'}：${target}`)
    return learn(store, { url: target }, learnOptions())
  }

  register({
    name: 'meme_book_lookup',
    description: '查本地中文梗本。词或整句聊天都可以：返回相关谐音梗、黑话、数字梗或反讽梗的原意、用法、语气、例子和不该套用的语境。遇到不熟悉或可能玩梗的表达时先查；命中只作理解参考，不代表对方一定在玩梗。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要查的词、谐音写法、别名，或包含黑话/梗的整句聊天内容。' },
        limit: { type: 'integer', minimum: 1, maximum: 10, description: '最多返回几条，默认 5。' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    execute: wrap((args) => lookup(store, args)),
  })

  register({
    name: 'meme_book_teach',
    description: '教梗本一条词或纠正旧解释，保存为用户确认的最高优先级义项。必须保留用户给出的原意、语气、对象和禁忌；谐音或玩笑式骂人不要被洗白，也不要只记成「是个谐音梗」。同一词再次教会用新解释替换旧的梗义，字面本义保留作对照。',
    parameters: {
      type: 'object',
      properties: {
        term: { type: 'string', description: '规范词条名，如原词、正字或常用写法，1~24 个字符。' },
        meaning: { type: 'string', description: '这条表达到底是什么意思、在调侃或指向谁、带什么语气；尽量保留原话的力度。' },
        aliases: { type: 'array', items: { type: 'string' }, description: '别名、谐音写法或变体，可选。' },
        category: { type: 'string', description: '分类，可选，如谐音调侃、数字梗/反讽、抽象短剧梗。' },
        originalMeaning: { type: 'string', description: '字面上或原领域的意思，可选；它只作对照，不会被当成玩梗。' },
        usage: { type: 'string', description: '在什么场景、对谁、用什么态度用，可选。' },
        avoidWhen: { type: 'array', items: { type: 'string' }, description: '什么时候不该按梗义理解，可选。' },
        examples: { type: 'array', items: { type: 'string' }, description: '原话例子，可选，最多 4 个。' },
      },
      required: ['term', 'meaning'],
      additionalProperties: false,
    },
    execute: wrap((args) => teach(store, args)),
  })

  register({
    name: 'meme_book_forget',
    description: '让本地梗本忘掉某个词条或其中某个义项。传 term 忘掉整条；同时传 senseId 只忘掉该义项。只是用户想忘掉某梗时使用。',
    parameters: {
      type: 'object',
      properties: {
        term: { type: 'string', description: '要忘掉的词条名或别名。' },
        senseId: { type: 'string', description: '只忘掉某一个义项时填它的编号，可选。' },
      },
      required: ['term'],
      additionalProperties: false,
    },
    execute: wrap((args) => forget(store, args)),
  })

  register({
    name: 'meme_book_stats',
    description: '查看本地梗本有多少有效词条、自动已确认义项、主人确认义项和本地数据文件位置。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: wrap(() => stats(store)),
  })

  register({
    name: 'meme_book_learn',
    description: '从一个 B 站视频的字幕/简介/标签（或用户直接提供的字幕、逐字稿）自动提炼梗和黑话并写入本地梗本。用户明确要“学这个视频里的梗/记住这个视频”时使用。只读取 B 站公开接口；字幕是否可取取决于公开字幕或插件配置的 B 站 Cookie。没有材料依据时不编造、不写入；同一视频默认不重复学习。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'B 站视频链接、分享文本或 BV 号。和 transcript 至少提供一个。' },
        transcript: { type: 'string', description: '可选：用户直接提供的视频字幕或逐字稿。没有可用字幕时，可让用户粘贴字幕再调用。' },
        title: { type: 'string', description: '可选：视频标题；仅传 transcript 时可附带。' },
        force: { type: 'boolean', description: '默认 false；同一视频已经学过时不重复调用模型。明确要求重新学习/内容有更新时传 true。' },
      },
      additionalProperties: false,
    },
    execute: wrap((args) => learn(store, args, learnOptions())),
  })

  // Optional Host services: headless compositions with only `tools` can still
  // register and use teach/lookup/forget/stats; learn reports a clear error if
  // no model service is present.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['llm', 'agentDefaultModel'], (scoped) => {
      const bind = () => {
        llmRuntime.llm = getService(scoped, 'llm') || llmRuntime.llm
        llmRuntime.defaultModel = getService(scoped, 'agentDefaultModel') || llmRuntime.defaultModel
      }
      bind()
      if (typeof scoped.effect === 'function') {
        scoped.effect(() => () => { llmRuntime.llm = null; llmRuntime.defaultModel = null }, 'dsh-meme-book: optional LLM runtime')
      }
    })
  }

  // Optional Host Connection channel for the visual management page. Keeping
  // this optional preserves headless/CLI compositions where only tools exist.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (scoped) => {
      let connection
      try {
        connection = scoped.connection ?? (typeof scoped.get === 'function' ? scoped.get('connection') : undefined)
      } catch {
        connection = undefined
      }
      if (!connection || typeof connection.rpc?.handle !== 'function') return
      const dispose = connection.rpc.handle(RPC_CHANNEL, rpcHandler)
      if (typeof scoped.effect === 'function') {
        scoped.effect(() => dispose, 'dsh-meme-book: management RPC')
      }
    })
  }

  // QQ integration. Preferred path: when Aurabot is installed, provision our
  // own extension in its user-modules directory so its QQ channel calls the
  // market plugin's tools/service/store. Existing legacy meme-book deployments
  // are deliberately left untouched. Without Aurabot (or with mode:
  // 'standalone'), an optional OneBot v11 listener handles owner-private chats
  // directly. See README for the config keys.
  const mode = config.mode || 'auto'
  let bridge = null
  let standalone = null
  if (mode !== 'off' && mode !== 'standalone') {
    bridge = provisionAurabotModule({
      config,
      logger,
      moduleOptions: {
        dataDir: store.dir,
        autoLearn: config.autoLearn !== false,
        autoDelayMs: config.autoDelayMs ?? 1400,
        bilibiliCookie: config.bilibiliCookie || '',
        maxTranscriptChars: config.maxTranscriptChars,
        maxOutputTokens: config.maxOutputTokens,
        injectTopK: config.injectTopK,
        injectMaxChars: config.injectMaxChars,
        version: AURABOT_MODULE_VERSION,
      },
    })
    if (bridge.reason === 'write-failed') logger.warn?.('[dsh-meme-book] Aurabot 桥接写入失败：' + String(bridge.error?.message || bridge.error))
  }
  const aurabotHandlesQQ = ['installed', 'legacy-present', 'occupied', 'write-failed'].includes(bridge?.reason)
  if (mode === 'standalone' || (mode === 'auto' && !aurabotHandlesQQ)) {
    standalone = startStandaloneQQ({ config, logger, learnImpl: learnFromTarget })
    if (standalone.active) logger.info?.('[dsh-meme-book] 独立 QQ 模式已启动（OneBot v11，仅主人私聊自动学梗/学梗命令）')
    else if (config.qq?.enabled === true) logger.warn?.(`[dsh-meme-book] 独立 QQ 模式未启动：${standalone.reason}`)
  }
  const disposeChannels = () => {
    try { standalone?.dispose?.() } catch (error) { logger.warn?.('[dsh-meme-book] 停止独立 QQ 模式失败：' + String(error?.message || error)) }
    try { bridge?.dispose?.() } catch (error) { logger.warn?.('[dsh-meme-book] 停止 Aurabot 桥接失败：' + String(error?.message || error)) }
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => disposeChannels, 'dsh-meme-book: QQ channels')
}
