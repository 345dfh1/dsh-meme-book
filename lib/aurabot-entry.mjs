// Aurabot extension entry (Aurabot API 1). The DSH host plugin provisions a
// tiny generated module that imports this file and passes the market plugin's
// config; all data still goes through the market plugin's own store/service.
import { createStore, resolveDataDir } from './store.mjs'
import { forget, learn, lookup, stats, teach } from './service.mjs'
import { buildAutoInjection, findMatches, PUBLIC_SCOPE } from './core.mjs'
import { qqScopeId, scopedBook, styleForScopes } from './social.mjs'
import { EXTRACTION_SYSTEM, EXTRACTION_SYSTEM_COMPACT, resolveExtractionMaxTokens } from './extract.mjs'
import { createMemeChannel } from './channel.mjs'

export const AURABOT_MODULE_ID = 'dsh-meme-book'
export const AURABOT_MODULE_VERSION = '0.6.1'

function errorText(error) {
  return String(error?.message || error)
}

function summaryText(store, scopeId = PUBLIC_SCOPE) {
  try {
    const result = stats(store, { scopeId })
    const book = scopedBook(store.load(), scopeId)
    const entries = book.entries.filter((entry) => entry.status !== 'forgotten')
    const s = result.stats || {}
    const lines = [
      `本地梗本（市场版）：${s.entries ?? entries.length} 个有效词条｜主人确认 ${s.owner ?? 0} 个｜看过 ${s.sources ?? 0} 个视频。`,
    ]
    const recent = Object.values(book.sources || {}).filter((source) => source.ok)
      .sort((a, b) => String(b.learnedAt || '').localeCompare(String(a.learnedAt || '')))
      .slice(0, 5)
    if (recent.length) lines.push('最近看过：' + recent.map((source) => `《${source.title || source.url || '视频'}》`).join('、'))
    if (entries.length) lines.push('我会的梗：' + entries.slice(0, 30).map((entry) => entry.term).join('、') + (entries.length > 30 ? '…' : ''))
    else lines.push('梗本还是空的。主人私聊发 B 站视频链接，或者发 /学梗 <链接或 BV 号> 就可以开始喂我。')
    return lines.join('\n')
  } catch (error) {
    return '读取梗本失败：' + errorText(error)
  }
}

/**
 * Build the Aurabot module definition. `deps.learnImpl` / `deps.extract` are
 * optional test seams; the generated production entry only passes config.
 */
export function createAurabotModule(config = {}, deps = {}) {
  const store = createStore(resolveDataDir(config))
  return {
    id: AURABOT_MODULE_ID,
    name: '梗本（市场版）',
    version: AURABOT_MODULE_VERSION,
    api: 1,
    description: '接入 Aurabot 的 QQ 主人私聊自动学梗与 /学梗 命令；数据写入 dsh-meme-book 自己的梗库。',

    setup(api) {
      const cookie = config.bilibiliCookie || process.env.DSH_MEME_BOOK_BILI_COOKIE || process.env.MEME_BOOK_BILI_COOKIE || ''
      let channel
      async function marketLearn(target, { via = 'command' } = {}) {
        const maxOutputTokens = resolveExtractionMaxTokens(config.maxOutputTokens)
        const result = await learn(store, { url: target }, {
          fetchImpl: typeof config.fetchImpl === 'function' ? config.fetchImpl : globalThis.fetch,
          cookie,
          maxTranscriptChars: config.maxTranscriptChars,
          extract: async (material, options = {}) => {
            const raw = await api.ask({
              system: options.compact ? EXTRACTION_SYSTEM_COMPACT : EXTRACTION_SYSTEM,
              text: material,
              maxTokens: maxOutputTokens,
              temperature: 0.15,
            })
            return typeof raw === 'string' ? raw : String(raw?.text ?? raw ?? '')
          },
        })
        api.log?.debug?.(`[梗本市场版] 学习路径 ${via}：${target}`)
        return result
      }
      const learnImpl = deps.learnImpl || marketLearn
      channel = createMemeChannel({
        learnImpl,
        isOwner: (userId) => Boolean(api.isOwner?.(userId)),
        store,
        logger: api.log,
        autoLearn: config.autoLearn !== false,
        autoDelayMs: config.autoDelayMs ?? 1400,
        maxTargets: 2,
      })
      api.onDispose?.(() => channel.dispose())

      api.command({
        name: '学梗',
        aliases: ['记梗'],
        desc: '让鱼看一个 B 站视频并把学到的梗/黑话收进市场版本地梗本：/学梗 <B站链接、分享文本或BV号>。只在主人私聊可用；主人私聊直接发B站链接也会自动学。',
        run: async (arg, msg) => channel.handleCommand(arg, msg),
      })

      api.command({
        name: '梗本',
        aliases: ['梗库', '我的梗本'],
        desc: '看市场版本地梗本里现在有什么：词条数、主人确认数量、最近看过的视频。',
        run: async (_arg, msg) => summaryText(store, qqScopeId(msg || {})).slice(0, 1800),
      })

      api.command({
        name: '补梗',
        desc: '向市场版梗本投一条补充/新词候选，主人审核后才会写入正式库：/补梗 词条 | 用法：…… 出处：…… 例子：……。群友也可以提交。',
        run: async (arg, msg) => channel.handleContribution(arg, msg, '补梗'),
      })

      api.command({
        name: '投稿',
        desc: '向当前群/私聊的梗本提交一条新词或补充候选：/投稿 词条 | 意思：…… 用法：……。需主人审核。',
        run: async (arg, msg) => channel.handleContribution(arg, msg, '投稿'),
      })

      api.command({
        name: '纠错',
        desc: '向当前群/私聊的梗本提交一条纠错候选：/纠错 词条 | 正确意思：……。需主人审核，不会直接覆盖主人确认的解释。',
        run: async (arg, msg) => channel.handleContribution(arg, msg, '纠错'),
      })

      api.command({
        name: '梗风',
        aliases: ['风格'],
        desc: '主人查看或切换当前 QQ 群/私聊的回复风格：/梗风 接梗优先|玩梗优先|少用梗|跟随全局。也可私聊发 /梗风 全局 玩梗优先。',
        run: async (arg, msg) => channel.handleStyle(arg, msg),
      })

      api.on('message', (msg) => {
        if (!msg || msg.isSelf) return undefined
        channel.acceptMessage(msg)
        return undefined
      })

      api.on('prompt', async (content, info) => {
        const kind = info?.chat?.kind
        if (kind !== 'private' && kind !== 'group') return undefined
        const query = String(info?.queryText || '').trim()
        if (!query) return undefined
        try {
          // 与 DSH Host 共用同一个默认关闭的开关：settings.json 的 autoInject。
          if (store.loadSettings().autoInject !== true) return undefined
          const topK = Math.max(1, Math.min(5, Number(config.injectTopK) || 2))
          const maxChars = Math.max(400, Math.min(2000, Number(config.injectMaxChars) || 1200))
          const raw = store.load()
          const scopeId = qqScopeId(info?.chat || {})
          const style = styleForScopes(raw, [scopeId])
          const { block } = buildAutoInjection(scopedBook(raw, scopeId), query, { topK, maxChars, style })
          if (!block) return undefined
          return [...(Array.isArray(content) ? content : []), { type: 'text', text: block }]
        } catch (error) {
          api.log?.warn?.('[梗本市场版] 注入梗本参考失败：' + errorText(error))
          return undefined
        }
      })

      api.rule((kind) => {
        if (kind === 'system') return []
        return [
          '- 你有一本本地梗本（市场版）：有从 B 站视频学来的，也有主人亲自纠正/教的。相关条目只作为理解参考，主人确认优先；先看语境、语气和对象，证据不足或只是同音候选就按字面理解或自然问一句，不硬套、不解释、不背出处。',
          '- 主人在私聊里纠正某个梗/黑话，或教你一句新说法时，用 meme_book 的 correct 记成主人确认的解释，保留原意、语气和例子；不要洗白玩笑式骂人或改成你自己的理解。',
        ]
      })

      api.tool(({ chat, sessionId }) => {
        if (chat.kind === 'system') return []
        const scopeId = qqScopeId(chat || {})
        const canManageNow = () => chat.kind === 'private' && Boolean(api.isOwner?.(chat.userId))
          && Boolean(api.core?.hub?.turnSendersAllOwner?.(sessionId))
        return api.defineTool({
          name: 'meme_book',
          description: '本地梗本（市场版）。普通聊天不用调用（相关词条会自动作为参考出现）。用于：search=查有没有学过某个梗及详细义项；list/stats=看梗本内容；learn=主人要求时现场看 B 站视频并学习（主人私聊专属）；correct=按主人的纠正改某词条或教新梗（主人私聊专属）；forget=忘掉某词条的某个义项或整个词条（主人私聊专属）。',
          properties: {
            action: { type: 'string', enum: ['search', 'list', 'stats', 'learn', 'correct', 'forget'], description: '要做的动作' },
            term: { type: 'string', description: 'search/correct/forget 的目标词；learn 时也可放 B 站链接或 BV 号' },
            url: { type: 'string', description: 'learn 的 B 站视频链接或 BV 号' },
            senseId: { type: 'string', description: 'correct/forget 可选：只作用于这个义项编号' },
            correction: { type: 'string', description: 'correct 必填：主人给出的正确意思、用法和语气，尽量保留原话力度' },
            aliases: { type: 'array', items: { type: 'string' }, description: 'correct 可选：别名或谐音写法' },
            category: { type: 'string', description: 'correct 可选：简短分类' },
            originalMeaning: { type: 'string', description: 'correct 可选：字面义或原领域义' },
            usage: { type: 'string', description: 'correct 可选：使用场景和态度' },
            avoidWhen: { type: 'array', items: { type: 'string' }, description: 'correct 可选：不该按梗义理解的语境' },
            examples: { type: 'array', items: { type: 'string' }, description: 'correct 可选：例句' },
            limit: { type: 'integer', description: 'search/list 返回条数，默认 8，最多 10' },
          },
          required: ['action'],
          execute: async ({ action, term, url, senseId, correction, aliases, category, originalMeaning, usage, avoidWhen, examples, limit } = {}) => {
            try {
              const asTool = (result) => ({ ok: Boolean(result?.ok), message: String(result?.text ?? result?.message ?? '') })
              if (action === 'stats') return asTool(stats(store, { scopeId }))
              if (action === 'list') {
                const book = scopedBook(store.load(), scopeId)
                const n = Math.min(10, Math.max(1, Number(limit) || 8))
                const entries = book.entries.filter((entry) => entry.status !== 'forgotten').slice(0, n)
                const lines = entries.map((entry, index) => `${index + 1}. ${entry.term}${entry.category ? '（' + entry.category + '）' : ''}`)
                return { ok: true, message: summaryText(store, scopeId) + (lines.length ? '\n' + lines.join('\n') : '') }
              }
              if (action === 'search') return asTool(lookup(store, { text: term || '', limit, scopeId }))
              if (action === 'learn') {
                if (!canManageNow()) return { ok: false, message: '只有主人在私聊里才能让你现场学视频。' }
                const text = await channel.handleCommand(url || term || '', { kind: 'private', userId: chat.userId, chatId: chat.chatId })
                return { ok: true, message: text }
              }
              if (action === 'correct') {
                if (!canManageNow()) return { ok: false, message: '只有主人在私聊里才能纠正或新教梗。' }
                return asTool(teach(store, {
                  term, meaning: correction ?? '', aliases, category, originalMeaning, usage, avoidWhen, examples,
                  scopeId, scopeLabel: 'QQ ' + chat.kind,
                }))
              }
              if (action === 'forget') {
                if (!canManageNow()) return { ok: false, message: '只有主人在私聊里才能让梗本忘掉内容。' }
                return asTool(forget(store, { term: term || '', senseId: senseId || '', scopeId }))
              }
              return { ok: false, message: '不认识的 action：' + String(action || '') }
            } catch (error) {
              return { ok: false, message: '梗本操作失败：' + errorText(error) }
            }
          },
        })
      })

      return {
        version: AURABOT_MODULE_VERSION,
        store,
        channel,
        getSettings: () => store.loadSettings(),
        setAutoInject: (enabled) => store.saveSettings({ autoInject: enabled === true }),
        summary: () => summaryText(store),
        learn: async (target, opts = {}) => {
          try { return await learnImpl(String(target), { via: 'command', ...(opts || {}) }) } catch (error) { return { ok: false, text: errorText(error) } }
        },
        findMatches: (text, opts) => findMatches(store.load(), text, opts),
        dispose: () => channel.dispose(),
      }
    },
  }
}

export default createAurabotModule
