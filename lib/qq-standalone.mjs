// Minimal OneBot v11 forward-WebSocket listener used only when Aurabot is not
// installed (or when the user explicitly selects standalone mode). It uses the
// same shared owner-private channel and writes to the market plugin's store.
import { createMemeChannel } from './channel.mjs'

const RECONNECT_MIN = 2000
const RECONNECT_MAX = 30000
const MESSAGE_DEDUPE_MS = 60000

export function resolveQQConfig(config = {}, env = process.env) {
  const q = config.qq || {}
  const pick = (own, envName) => {
    if (own !== undefined && own !== null && String(own).trim() !== '') return String(own).trim()
    return env[envName] ? String(env[envName]).trim() : ''
  }
  return {
    enabled: q.enabled !== false,
    wsUrl: pick(q.wsUrl, 'DSH_MEME_BOOK_QQ_WS_URL'),
    httpUrl: pick(q.httpUrl, 'DSH_MEME_BOOK_QQ_HTTP_URL'),
    wsToken: pick(q.wsToken, 'DSH_MEME_BOOK_QQ_WS_TOKEN'),
    httpToken: pick(q.httpToken, 'DSH_MEME_BOOK_QQ_HTTP_TOKEN'),
    ownerQQ: pick(q.ownerQQ ?? config.ownerQQ, 'DSH_MEME_BOOK_OWNER_QQ'),
    autoDelayMs: q.autoDelayMs ?? config.autoDelayMs ?? 1400,
  }
}

function cleanCQ(text) {
  return String(text || '').replace(/\[CQ:[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Extract plain text from a OneBot v11 message event. */
export function messageTextOf(event) {
  if (typeof event?.raw_message === 'string' && event.raw_message) return cleanCQ(event.raw_message)
  if (Array.isArray(event?.message)) {
    return event.message.map((segment) => {
      if (segment?.type === 'text') return String(segment?.data?.text || '')
      if (segment?.type === 'at') return '@' + String(segment?.data?.qq || '')
      return ''
    }).join('').replace(/\s+/g, ' ').trim()
  }
  if (typeof event?.message === 'string') return cleanCQ(event.message)
  return ''
}

/**
 * Start the standalone listener. `learnImpl(target, { via })` is required and
 * normally closes over the market store + DSH LLM extraction.
 */
export function startStandaloneQQ({
  config = {}, store, learnImpl, logger, WebSocketImpl = globalThis.WebSocket, fetchImpl = globalThis.fetch,
} = {}) {
  const log = logger || {}
  const q = resolveQQConfig(config)
  const inactive = (reason) => ({ active: false, reason, dispose() {}, call: async () => { throw new Error('独立 QQ 模式未启动：' + reason) } })
  if (!q.enabled) return inactive('disabled')
  if (!q.wsUrl) return inactive('missing-ws-url')
  if (!q.ownerQQ) return inactive('missing-owner-qq')
  if (typeof WebSocketImpl !== 'function') return inactive('websocket-unavailable')
  if (typeof learnImpl !== 'function') throw new TypeError('startStandaloneQQ 需要 learnImpl')

  const channel = createMemeChannel({
    learnImpl,
    isOwner: (userId) => String(userId) === q.ownerQQ,
    store,
    logger: log,
    autoLearn: config.autoLearn !== false,
    autoDelayMs: q.autoDelayMs,
  })

  let ws = null
  let stopped = true
  let reconnectTimer = null
  let backoff = RECONNECT_MIN
  let hasConnected = false
  let echoSeq = 0
  const pending = new Map()
  const recentMessages = new Map()

  function rejectPending(error) {
    for (const [key, item] of pending) {
      clearTimeout(item.timer)
      item.reject(error)
      pending.delete(key)
    }
  }

  async function call(action, params = {}, { timeoutMs = 30000 } = {}) {
    if (q.httpUrl) {
      const headers = { 'content-type': 'application/json' }
      if (q.httpToken) headers.authorization = `Bearer ${q.httpToken}`
      let response
      try {
        response = await fetchImpl(`${q.httpUrl.replace(/\/+$/, '')}/${action}`, {
          method: 'POST', headers, body: JSON.stringify(params), signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (error) {
        throw new Error(`OneBot ${action} 请求失败：${String(error?.message || error)}`)
      }
      let data
      try { data = await response.json() } catch { throw new Error(`OneBot ${action} 返回了无法解析的内容（HTTP ${response?.status ?? '?'}）`) }
      if (data?.status === 'ok' || data?.retcode === 0) return data.data
      throw new Error(`OneBot ${action} 失败：${data?.message || data?.wording || data?.retcode || '未知错误'}`)
    }
    if (!ws || ws.readyState !== 1) throw new Error('独立 QQ 网关未连接')
    const echo = `dsh-meme-${Date.now()}-${++echoSeq}`
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(echo)
        reject(new Error(`OneBot ${action} 超时`))
      }, timeoutMs)
      timer.unref?.()
      pending.set(echo, { resolve, reject, timer })
      try { ws.send(JSON.stringify({ action, params, echo })) } catch (error) {
        clearTimeout(timer)
        pending.delete(echo)
        reject(error)
      }
    })
  }

  function duplicate(event) {
    const id = String(event?.message_id ?? '')
    if (!id || id === '0') return false
    const key = `${event?.message_type || ''}:${event?.user_id ?? ''}:${event?.group_id ?? ''}:${id}`
    const now = Date.now()
    const expires = recentMessages.get(key)
    if (expires && expires > now) return true
    recentMessages.set(key, now + MESSAGE_DEDUPE_MS)
    if (recentMessages.size > 1000) {
      for (const [k, at] of recentMessages) if (at <= now) recentMessages.delete(k)
      while (recentMessages.size > 1000) recentMessages.delete(recentMessages.keys().next().value)
    }
    return false
  }

  async function handleEvent(event) {
    if (!event || event.post_type !== 'message' || (event.message_type !== 'private' && event.message_type !== 'group')) return
    const userId = String(event.user_id ?? '')
    if (!userId || userId === String(event.self_id ?? '')) return
    if (duplicate(event)) return
    const isGroup = event.message_type === 'group'
    const groupId = String(event.group_id ?? '')
    if (isGroup && !groupId) return
    const sender = event.sender || {}
    const result = await channel.handleIncoming({
      kind: isGroup ? 'group' : 'private',
      chatId: isGroup ? 'group:' + groupId : 'private:' + userId,
      userId, groupId: isGroup ? groupId : undefined,
      senderName: sender.card || sender.nickname || event.sender_name || '',
      text: messageTextOf(event), messageId: String(event.message_id ?? ''),
    })
    if (!result?.reply) return
    try {
      if (isGroup) {
        await call('send_group_msg', { group_id: Number.isSafeInteger(Number(groupId)) ? Number(groupId) : groupId, message: result.reply })
      } else {
        await call('send_private_msg', { user_id: Number.isSafeInteger(Number(userId)) ? Number(userId) : userId, message: result.reply })
      }
    } catch (error) {
      log.warn?.('[dsh-meme-book] 独立 QQ 回复发送失败：' + String(error?.message || error))
    }
  }

  function onSocketMessage(sock, event) {
    if (sock !== ws) return
    let raw = event?.data
    if (typeof raw !== 'string') {
      try {
        if (raw instanceof ArrayBuffer) raw = Buffer.from(raw).toString('utf8')
        else if (ArrayBuffer.isView(raw)) raw = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('utf8')
        else raw = String(raw ?? '')
      } catch { return }
    }
    let data
    try { data = JSON.parse(raw) } catch { return }
    if (data?.echo && pending.has(data.echo)) {
      const item = pending.get(data.echo)
      pending.delete(data.echo)
      clearTimeout(item.timer)
      if (data.status === 'ok' || data.retcode === 0) item.resolve(data.data)
      else item.reject(new Error(`OneBot 调用失败：${data.message || data.wording || data.retcode || '未知错误'}`))
      return
    }
    if (data?.post_type) handleEvent(data).catch((error) => log.warn?.('[dsh-meme-book] 独立 QQ 消息处理失败：' + String(error?.message || error)))
  }

  function scheduleReconnect() {
    if (stopped) return
    clearTimeout(reconnectTimer)
    const wait = backoff
    backoff = Math.min(hasConnected ? RECONNECT_MAX : 3000, Math.max(RECONNECT_MIN, backoff * 2))
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connect() }, wait)
    reconnectTimer.unref?.()
  }

  function connect() {
    if (stopped) return
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return
    let url = q.wsUrl
    if (q.wsToken) url += (url.includes('?') ? '&' : '?') + 'access_token=' + encodeURIComponent(q.wsToken)
    let sock
    try { sock = new WebSocketImpl(url) } catch (error) {
      log.warn?.('[dsh-meme-book] 独立 QQ WebSocket 创建失败：' + String(error?.message || error))
      scheduleReconnect()
      return
    }
    ws = sock
    sock.onopen = () => {
      if (ws !== sock) return
      hasConnected = true
      backoff = RECONNECT_MIN
      log.info?.('[dsh-meme-book] 独立 QQ 模式已连上 OneBot 网关')
    }
    sock.onmessage = (event) => onSocketMessage(sock, event)
    sock.onerror = () => {}
    sock.onclose = (event) => {
      if (ws !== sock) return
      ws = null
      rejectPending(new Error('独立 QQ 网关连接已断开'))
      if (!stopped) {
        log.warn?.(`[dsh-meme-book] 独立 QQ 网关断开（code ${event?.code ?? ''}），将自动重连`)
        scheduleReconnect()
      }
    }
  }

  return {
    active: true,
    channel,
    qq: q,
    call,
    state: () => (ws?.readyState === 1 ? 'connected' : stopped ? 'stopped' : 'connecting'),
    start() {
      if (!stopped) return
      stopped = false
      backoff = RECONNECT_MIN
      connect()
    },
    dispose() {
      stopped = true
      clearTimeout(reconnectTimer)
      reconnectTimer = null
      rejectPending(new Error('独立 QQ 模式已停止'))
      const old = ws
      ws = null
      try { old?.close?.(1000, 'dsh-meme-book stopped') } catch {}
      channel.dispose()
    },
  }
}
