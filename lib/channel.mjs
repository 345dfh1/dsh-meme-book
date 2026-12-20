// Shared chat-channel rules for learning into the market plugin's own store.
// Aurabot and the standalone OneBot listener both feed normalized messages here,
// so permissions and auto-learning behavior cannot drift between transports.
import { parseVideoRef } from './bilibili.mjs'

const BILI_URL_RE = /https?:\/\/(?:[\w-]+\.)*(?:bilibili\.com|b23\.tv|bili2233\.cn)\/[^\s<>"'）)】\]，。]+/gi
const SHORT_URL_RE = /(?<![A-Za-z0-9])(?:www\.)?(?:b23\.tv|bili2233\.cn)\/[A-Za-z0-9]+/gi
const BV_RE = /\bBV[1-9A-HJ-NP-Za-km-z]{10}\b/g
const AV_RE = /\bav(\d{3,})\b/gi
const LEARN_COMMAND_RE = /^\/(?:学梗|记梗)\s*([\s\S]*)$/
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
    const command = parseLearnCommand(msg?.text)
    if (command !== null) {
      if (!msg || msg.kind !== 'private' || !isOwner(msg.userId)) return { handled: true, reply: null }
      return { handled: true, reply: await handleCommand(command, msg) }
    }
    return { handled: acceptMessage(msg), reply: null }
  }

  function dispose() {
    disposed = true
    for (const timer of [...timers]) {
      try { cancelFn(timer) } catch {}
    }
    timers.clear()
  }

  return { acceptMessage, handleCommand, handleIncoming, dispose }
}
