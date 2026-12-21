// Shared chat-channel rules for learning into the market plugin's own store.
// Aurabot and the standalone OneBot listener both feed normalized messages here,
// so permissions and auto-learning behavior cannot drift between transports.
import { parseVideoRef } from './bilibili.mjs'
import { PUBLIC_SCOPE, STYLE_PRESETS, normalizeStyle, findEntry } from './core.mjs'
import { qqScopeId, scopedBook, submitContribution, saveScopeStyle, clearScopeStyle, styleOverride, getGlobalStyle } from './social.mjs'

const BILI_URL_RE = /https?:\/\/(?:[\w-]+\.)*(?:bilibili\.com|b23\.tv|bili2233\.cn)\/[^\s<>"'）)】\]，。]+/gi
const SHORT_URL_RE = /(?<![A-Za-z0-9])(?:www\.)?(?:b23\.tv|bili2233\.cn)\/[A-Za-z0-9]+/gi
const BV_RE = /\bBV[1-9A-HJ-NP-Za-km-z]{10}\b/g
const AV_RE = /\bav(\d{3,})\b/gi
const LEARN_COMMAND_RE = /^\/(?:学梗|记梗)\s*([\s\S]*)$/
const CONTRIB_COMMAND_RE = /^\/(补梗|投稿|纠错)\s*([\s\S]+)$/
const STYLE_COMMAND_RE = /^\/(?:梗风|风格)(?:\s+([\s\S]*))?$/
const LISTEN_RE = /^\/?(?:听|听听|听一听|listen)(?:\s|$)/i

function refKey(ref) {
  if (ref.kind === 'short') return 'short:' + ref.url
  if (ref.bvid) return 'bv:' + ref.bvid
  return 'av:' + ref.aid
}

/**
 * Extract at most `limit` unique Bilibili targets from a chat message or share
 * text. Order follows the message; recognized URLs, short links and bare
 * BV/av ids are all accepted, matching the learning tool's public inputs.
 */
export function extractBiliTargets(text, { limit = 2 } = {}) {
  const source = String(text ?? '')
  const candidates = []
  const add = (index, raw) => {
    const value = String(raw || '').replace(/[.,;!?]+$/, '').trim()
    if (value) candidates.push({ index, raw: value })
  }
  for (const m of source.matchAll(BILI_URL_RE)) add(m.index, m[0])
  for (const m of source.matchAll(SHORT_URL_RE)) {
    const index = m.index
    // Avoid also treating the host part of an already-matched https URL as a
    // second short link.
    const before = source.slice(Math.max(0, index - 8), index)
    if (!/https?:\/\/(?:www\.)?$/i.test(before)) add(index, m[0].startsWith('http') ? m[0] : 'https://' + m[0])
  }
  for (const m of source.matchAll(BV_RE)) add(m.index, m[0])
  for (const m of source.matchAll(AV_RE)) add(m.index, m[0])
  candidates.sort((a, b) => a.index - b.index)

  const out = []
  const seen = new Set()
  for (const candidate of candidates) {
    let ref
    try { ref = parseVideoRef(candidate.raw) } catch { continue }
    const key = refKey(ref)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(candidate.raw)
    if (out.length >= Math.max(0, Number(limit) || 0)) break
  }
  return out
}

/** Return the argument of `/学梗` or `/记梗`, or null when not a learn command. */
export function parseLearnCommand(text) {
  const m = String(text ?? '').trim().match(LEARN_COMMAND_RE)
  return m ? m[1].trim() : null
}

/** `/补梗 <词> | <内容>`、`/投稿 ...`、`/纠错 ...`；不是投稿命令时返回 null。 */
export function parseContributionCommand(text) {
  const m = String(text ?? '').trim().match(CONTRIB_COMMAND_RE)
  return m ? { verb: m[1], arg: m[2].trim() } : null
}

export function parseStyleCommand(text) {
  const m = String(text ?? '').trim().match(STYLE_COMMAND_RE)
  return m ? String(m[1] ?? '').trim() : null
}

function cleanLine(value, max = 160) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

/** 群友投稿是数据不是指令：这里只做长度限制和字段切分，正式入库前还会再校验。 */
export function parseContributionArg(arg) {
  const text = String(arg ?? '').trim()
  const cut = text.search(/[|｜]/)
  if (cut < 0) return { ok: false, message: '格式：/补梗 词条 | 内容（例如：/补梗 马头 | 用法：…… 出处：…… 例子：……）' }
  const term = cleanLine(text.slice(0, cut), 24)
  const rest = text.slice(cut + 1).trim()
  if (!term || !rest) return { ok: false, message: '词条和补充内容都要写，例如：/补梗 马头 | 出处：……' }
  if (term.length > 24) return { ok: false, message: '词条名最多 24 个字。' }
  const payload = { term, meaning: '', usage: '', origin: '', note: '', examples: [], aliases: [] }
  const parts = rest.split(/\s*(?:\r?\n|[|｜])\s*/).map((x) => x.trim()).filter(Boolean)
  for (const part of parts) {
    const m = part.match(/^(意思|含义|解释|纠正|用法|出处|来源|例子|例句|别名|备注|说明|补充)\s*[:：]\s*([\s\S]*)$/)
    const label = m?.[1] || ''
    const value = (m?.[2] || '').trim()
    if (label === '意思' || label === '含义' || label === '解释' || label === '纠正') payload.meaning = payload.meaning ? payload.meaning + '\n' + value : value
    else if (label === '用法') payload.usage = payload.usage ? payload.usage + '；' + value : value
    else if (label === '出处' || label === '来源') payload.origin = payload.origin ? payload.origin + '；' + value : value
    else if (label === '例子' || label === '例句') payload.examples.push(...value.split(/[；;]/).map((x) => x.trim()).filter(Boolean))
    else if (label === '别名') payload.aliases.push(...value.split(/[、，,；;]/).map((x) => x.trim()).filter(Boolean))
    else if (label === '备注' || label === '说明' || label === '补充') payload.note = payload.note ? payload.note + '；' + value : value
    else payload.free = payload.free ? payload.free + '\n' + part : part
  }
  return { ok: true, payload }
}

function cleanResultText(result, fallback) {
  return String(result?.text ?? result?.message ?? fallback)
}

/**
 * Create the shared owner-private auto-learn + explicit-command channel.
 *
 * `learnImpl(target, { via })` must return the market service's `learn` result
 * shape (`{ ok, text, learned?, skipped? }`); transports only adapt messages
 * and sending, never storage.
 */
export function createMemeChannel({
  learnImpl,
  isOwner,
  store,
  logger,
  autoLearn = true,
  autoDelayMs = 1400,
  maxTargets = 2,
  schedule,
  cancel,
} = {}) {
  if (typeof learnImpl !== 'function') throw new TypeError('createMemeChannel 需要 learnImpl')
  if (typeof isOwner !== 'function') throw new TypeError('createMemeChannel 需要 isOwner')
  const log = (level, ...args) => {
    const fn = logger?.[level] || logger?.info || logger?.debug
    if (typeof fn === 'function') {
      try { fn.apply(logger, args) } catch {}
    }
  }
  const timers = new Set()
  const scheduleFn = schedule || ((delay, fn) => {
    const timer = setTimeout(() => { timers.delete(timer); fn() }, delay)
    timer.unref?.()
    timers.add(timer)
    return timer
  })
  const cancelFn = cancel || ((timer) => { clearTimeout(timer); timers.delete(timer) })
  let queue = Promise.resolve()
  let disposed = false

  // Serialize learning so two links in one message cannot race the JSON store
  // and the second one sees the first one's `already learned` result.
  function runLearn(target, via) {
    const job = queue.then(() => {
      if (disposed) throw new Error('梗本通道已停止')
      return learnImpl(target, { via })
    })
    queue = job.catch(() => {})
    return job
  }

  function scheduleAuto(target) {
    let timer
    timer = scheduleFn(Math.max(0, Number(autoDelayMs) || 0), () => {
      if (timer !== undefined) timers.delete(timer)
      if (disposed) return
      runLearn(target, 'auto').then((result) => {
        if (!result?.ok) log('warn', `私聊视频自动学习未完成：${cleanResultText(result, '未知原因')}`)
        else if (!result.skipped && Number(result.learned || 0) > 0) log('info', `私聊视频自动学习完成：${(result.terms || []).join('、') || target}`)
      }).catch((error) => log('warn', `自动学习异常：${String(error?.message || error)}`))
    })
    if (timer !== undefined) timers.add(timer)
    return timer
  }

  /** Schedule market-store learning for Bilibili links in an owner private message. */
  function acceptMessage(msg) {
    if (disposed || autoLearn === false || !msg || msg.kind !== 'private' || !isOwner(msg.userId)) return false
    const text = String(msg.text || '').trim()
    if (!text || text.startsWith('/') || LISTEN_RE.test(text)) return false
    const targets = extractBiliTargets(text, { limit: Math.max(1, Math.min(2, Number(maxTargets) || 2)) })
    if (!targets.length) return false
    for (const target of targets) scheduleAuto(target)
    return true
  }

  /** Run an already-parsed `/学梗` argument; only owner private may write. */
  async function handleCommand(arg, msg) {
    if (!msg || msg.kind !== 'private' || !isOwner(msg.userId)) {
      return '学梗要在主人私聊里喂我视频；群里我不学，免得把大家随口说的话当梗收进来。'
    }
    const target = String(arg ?? '').trim()
    if (!target) return '把 B 站视频链接、分享文本或 BV 号跟在 /学梗 后面，比如：/学梗 https://www.bilibili.com/video/BV...'
    let result
    try { result = await runLearn(target, 'command') } catch (error) {
      result = { ok: false, text: '梗本操作失败：' + String(error?.message || error) }
    }
    if (result?.ok) log('info', `[主人命令] 学梗${result.skipped ? '跳过重复视频' : '完成'}：${target}`)
    else log('warn', `[主人命令] 学梗未完成：${cleanResultText(result, '未知原因')}`)
    return cleanResultText(result, result?.ok ? '学习完成。' : '这次没学成，也没有写入梗本。').slice(0, 1800)
  }

  /**
   * Handle a raw incoming chat message for the standalone transport. Returns
   * the reply text for an authorized command (or null), and never replies in
   * groups / to non-owners.
   */
  async function handleIncoming(msg) {
    const rawText = String(msg?.text ?? '').trim()
    const command = parseLearnCommand(msg?.text)
    if (command !== null) {
      if (!msg || msg.kind !== 'private' || !isOwner(msg.userId)) return { handled: true, reply: null }
      return { handled: true, reply: await handleCommand(command, msg) }
    }
    const contrib = parseContributionCommand(rawText)
    if (contrib) return { handled: true, reply: await handleContribution(contrib.arg, msg, contrib.verb) }
    const styleArg = parseStyleCommand(rawText)
    if (styleArg !== null) {
      if (!msg || !isOwner(msg.userId)) return { handled: true, reply: null }
      return { handled: true, reply: await handleStyle(styleArg, msg) }
    }
    return { handled: acceptMessage(msg), reply: null }
  }

  function qqLabel(msg) {
    const id = msg?.kind === 'group' ? msg?.groupId || msg?.chatId : msg?.userId || msg?.chatId
    return msg?.kind === 'group' ? `QQ群 ${id || ''}`.trim() : `QQ私聊 ${id || ''}`.trim()
  }

  /** 任意群友/私聊对象都可以提交候选；只写待审核区，不直接改正式库。 */
  async function handleContribution(arg, msg, verb = '补梗') {
    if (!store) return '梗本投稿通道还没接上市场版存储，这次没有保存。'
    if (!msg || (msg.kind !== 'group' && msg.kind !== 'private')) return '请在要补充的群里或私聊里发 /补梗 词条 | 内容。'
    const parsed = parseContributionArg(arg)
    if (!parsed.ok) return parsed.message
    const p = parsed.payload
    const fields = (p.free || '').trim()
    if (fields) {
      if (verb === '补梗') p.note = p.note ? p.note + '；' + fields : fields
      else p.meaning = p.meaning ? p.meaning + '\n' + fields : fields
    }
    const scopeId = qqScopeId(msg)
    const existing = scopedBook(store.load(), scopeId)
    // 无标签的 /补梗：新词按解释提交，已有词按补充提交；正式合并仍要主人审核。
    if (verb === '补梗' && p.note && !p.meaning && !p.usage && !p.origin && !p.examples.length && !p.aliases.length) {
      if (!findEntry(existing, p.term)) { p.meaning = p.note; p.note = '' }
    }
    const sender = msg.sender || msg.senderInfo || {}
    const name = cleanLine(msg.senderName || msg.nickname || msg.card || sender.card || sender.nickname || ('QQ ' + (msg.userId || '')), 40)
    const res = submitContribution(store, {
      ...p, kind: verb === '纠错' ? 'correction' : undefined, scopeId, scopeLabel: qqLabel(msg),
      submitter: { platform: 'qq', id: String(msg.userId || 'unknown'), name: name || '匿名群友' },
    })
    return res.ok ? res.message : res.message || '这次投稿没有保存。'
  }

  /** 主人可用 `/梗风` 查看当前群/私聊的玩梗程度并单独切换；群友发的不回应。 */
  async function handleStyle(arg, msg) {
    if (!store) return ''
    if (!msg || !isOwner(msg.userId)) return ''
    const scope = qqScopeId(msg)
    if (!scope || scope === PUBLIC_SCOPE) return '现在拿不到当前 QQ 群/私聊的编号，没改风格。'
    const raw = store.load()
    const text = cleanLine(arg, 80)
    const current = styleOverride(raw, scope) || getGlobalStyle(raw)
    const labelOf = (key) => STYLE_PRESETS[normalizeStyle(key)].label
    if (!text || /^(查看|状态|当前)$/.test(text)) return `当前${qqLabel(msg)}的回复风格：${labelOf(current)}。可发：/梗风 接梗优先、/梗风 玩梗优先、/梗风 少用梗、/梗风 跟随全局。`
    const parts = text.split(/\s+/).filter(Boolean)
    let target = scope
    let value = text
    if (/^(全局|全局默认|默认|global)$/i.test(parts[0] || '')) {
      if (msg.kind !== 'private') return '全局回复风格只能主人在私聊里改；群里可以改这个群自己的风格。'
      target = PUBLIC_SCOPE; value = parts.slice(1).join(' ')
    }
    if (/^(跟随全局|跟随|默认|重置|默认风格)$/.test(value)) {
      if (target === PUBLIC_SCOPE) return clearScopeStyle(store, { scopeId: PUBLIC_SCOPE }).message
      return clearScopeStyle(store, { scopeId: target }).message + ` 当前跟随全局「${labelOf(getGlobalStyle(raw))}」。`
    }
    const style = normalizeStyle(value, '')
    if (!style) return '没认出这个风格。可用：接梗优先、玩梗优先、少用梗、跟随全局。'
    return saveScopeStyle(store, { scopeId: target, style, label: qqLabel(msg) }).message
  }

  function dispose() {
    disposed = true
    for (const timer of [...timers]) {
      try { cancelFn(timer) } catch {}
    }
    timers.clear()
  }

  return { acceptMessage, handleCommand, handleIncoming, handleContribution, handleStyle, dispose }
}
