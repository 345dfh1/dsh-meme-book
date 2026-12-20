import { createStore, resolveDataDir } from './lib/store.mjs'
import { forget, lookup, stats, teach } from './lib/service.mjs'
import { createRpcHandler, RPC_CHANNEL } from './lib/rpc.mjs'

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
  const store = createStore(resolveDataDir(config))
  const rpcHandler = createRpcHandler(store)
  const register = (definition) => ctx.tools.register({ ...definition, output: textOutput })
  const wrap = (fn) => async (args = {}) => {
    try { return fn(args || {}) } catch (error) { return { ok: false, text: '梗本操作失败：' + String(error?.message || error) } }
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
}
