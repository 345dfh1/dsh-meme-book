// Bilibili public metadata + optional logged-in subtitles for video-assisted
// learning. This module only talks to bilibili.com endpoints and never reads a
// browser cookie jar: a cookie is used only when the caller explicitly supplies
// one via plugin config/environment.
import { createHash } from 'node:crypto'

export const BILI_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
const API = 'https://api.bilibili.com'
const MIXIN = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52]
const BV_RE = /\bBV[1-9A-HJ-NP-Za-km-z]{10}\b/
const AV_RE = /\bav(\d{3,})\b/i
const SHORT_HOSTS = new Set(['b23.tv', 'bili2233.cn', 'www.b23.tv'])
const VIDEO_HOSTS = new Set(['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'])

export class MemeLearnError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'MemeLearnError'
    this.code = code
  }
}

export function wbiSign(params, imgKey, subKey, now = Date.now()) {
  const raw = String(imgKey || '') + String(subKey || '')
  const mixin = MIXIN.map((i) => raw[i] || '').join('').slice(0, 32)
  const p = { ...params, wts: Math.round(now / 1000) }
  const query = Object.keys(p).sort().map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(p[k]).replace(/[!'()*]/g, ''))}`).join('&')
  return query + '&w_rid=' + createHash('md5').update(query + mixin).digest('hex')
}

function safeCookie(raw) {
  return String(raw || '').replace(/[\r\n]/g, ' ').trim()
}

function withTimeout(signal, ms) {
  const timeout = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function parseUrl(value) {
  try {
    const u = new URL(value)
    if (!/^https?:$/.test(u.protocol)) return null
    return u
  } catch { return null }
}

/** Recognize a Bilibili video reference from a URL, share text, BV id or av id. */
export function parseVideoRef(input) {
  const text = String(input || '').trim()
  if (!text) throw new MemeLearnError('BAD_INPUT', '请提供 B 站视频链接、分享文本或 BV 号。')
  const directBv = text.match(BV_RE)
  const embedded = text.match(/https?:\/\/[^\s<>"'）)】\]，。]+/i)
  const rawUrl = embedded?.[0]?.replace(/[.,;!?]+$/, '') || ''
  if (rawUrl) {
    const u = parseUrl(rawUrl)
    if (!u) throw new MemeLearnError('BAD_URL', '视频链接格式不正确。')
    if (SHORT_HOSTS.has(u.hostname.toLowerCase())) return { kind: 'short', url: u.href }
    if (!VIDEO_HOSTS.has(u.hostname.toLowerCase())) throw new MemeLearnError('UNSUPPORTED_HOST', '目前只支持 B 站视频链接（bilibili.com / b23.tv）。')
    const bv = rawUrl.match(BV_RE)?.[0] || directBv?.[0]
    const av = rawUrl.match(AV_RE)?.[1]
    if (!bv && !av) throw new MemeLearnError('BAD_URL', '这个 B 站链接里没有识别到视频 BV/av 号。')
    const p = Math.max(1, Math.min(9999, Number.parseInt(u.searchParams.get('p') || '1', 10) || 1))
    return { kind: 'video', ...(bv ? { bvid: bv } : { aid: av }), p, inputUrl: rawUrl }
  }
  if (directBv) return { kind: 'video', bvid: directBv[0], p: 1 }
  const av = text.match(AV_RE)?.[1]
  if (av) return { kind: 'video', aid: av, p: 1 }
  const short = text.match(/(?:https?:\/\/)?(?:www\.)?(?:b23\.tv|bili2233\.cn)\/[A-Za-z0-9]+/i)?.[0]
  if (short) return { kind: 'short', url: short.startsWith('http') ? short : 'https://' + short }
  throw new MemeLearnError('BAD_INPUT', '没有识别到 B 站视频。请粘贴视频链接、分享文本或 BV 号。')
}

/** Resolve b23.tv/bili2233.cn redirects without following arbitrary hosts. */
export async function resolveVideoRef(input, { fetchImpl = fetch, signal } = {}) {
  let ref = parseVideoRef(input)
  let hops = 0
  while (ref.kind === 'short') {
    if (++hops > 5) throw new MemeLearnError('BAD_URL', 'B 站短链跳转次数过多。')
    const r = await fetchImpl(ref.url, { redirect: 'manual', headers: { 'user-agent': BILI_UA, referer: 'https://www.bilibili.com/' }, signal: withTimeout(signal, 15000) })
    const location = r.headers?.get?.('location')
    if (!location) throw new MemeLearnError('BAD_URL', 'B 站短链没有返回目标地址。')
    const next = new URL(location, ref.url).href
    ref = parseVideoRef(next)
    if (ref.kind === 'video' && !ref.inputUrl) ref.inputUrl = next
  }
  return ref
}

async function apiGet(base, params, { fetchImpl, headers, signed, signal, allowCodes = [] }) {
  let url
  if (signed) {
    // Logged-out nav replies -101 ("not logged in") yet still carries the
    // anonymous WBI keys needed to sign public view/player requests.
    const nav = await apiGet(API + '/x/web-interface/nav', {}, { fetchImpl, headers, signed: false, signal, allowCodes: [-101] })
    const images = nav?.wbi_img || {}
    const keyOf = (value) => String(value || '').split('/').pop()?.split('.')[0] || ''
    const img = keyOf(images.img_url), sub = keyOf(images.sub_url)
    if (!img || !sub) throw new MemeLearnError('BAD_RESPONSE', '拿不到 B 站签名参数。')
    url = base + '?' + wbiSign(params, img, sub)
  } else {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') q.set(k, String(v))
    url = q.size ? base + '?' + q.toString() : base
  }
  let r
  try {
    r = await fetchImpl(url, { headers, signal: withTimeout(signal, 20000) })
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new MemeLearnError('TIMEOUT', 'B 站请求超时，请检查网络后再试。')
    throw new MemeLearnError('NETWORK', '连不上 B 站：' + String(error?.message || error))
  }
  let j
  try { j = await r.json() } catch { throw new MemeLearnError('BAD_RESPONSE', `B 站返回了无法解析的内容（HTTP ${r?.status ?? '?'}）。`) }
  if (!r?.ok && !j?.code) throw new MemeLearnError('HTTP_' + r.status, `B 站请求失败（HTTP ${r.status}）。`)
  if (j?.code !== 0 && !allowCodes.includes(j?.code)) throw new MemeLearnError('BILI_' + j?.code, `B 站返回 ${j?.code ?? '?'}${j?.message ? '：' + j.message : ''}`)
  return j.data
}

function stripCaption(text) {
  return String(text || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
}

async function fetchSubtitle({ bvid, aid, cid, fetchImpl, headers, signal, warnings }) {
  let player
  try {
    player = await apiGet(API + '/x/player/wbi/v2', { ...(bvid ? { bvid } : { aid }), cid }, { fetchImpl, headers, signed: true, signal })
  } catch (error) {
    warnings.push('字幕列表读取失败：' + String(error?.message || error))
    return null
  }
  const list = Array.isArray(player?.subtitle?.subtitles) ? player.subtitle.subtitles : []
  const pick = list.find((s) => /zh|中文/i.test(String(s?.lan || '') + ' ' + String(s?.lan_doc || ''))) || list[0]
  if (!pick?.subtitle_url) {
    if (player?.need_login_subtitle || player?.subtitle?.need_login_subtitle) warnings.push('这个视频的字幕需要 B 站登录 Cookie。')
    return null
  }
  const url = String(pick.subtitle_url).startsWith('//') ? 'https:' + pick.subtitle_url : String(pick.subtitle_url)
  try {
    const r = await fetchImpl(url, { headers: { 'user-agent': BILI_UA, referer: 'https://www.bilibili.com/' }, signal: withTimeout(signal, 15000) })
    if (!r?.ok) throw new Error('HTTP ' + r?.status)
    const j = await r.json()
    const text = (Array.isArray(j?.body) ? j.body : []).map((x) => stripCaption(x?.content)).filter(Boolean).join('\n').trim()
    if (!text) return null
    return { text, source: 'bilibili-subtitle', language: String(pick.lan_doc || pick.lan || '') }
  } catch (error) {
    warnings.push('字幕内容读取失败：' + String(error?.message || error))
    return null
  }
}

/**
 * Fetch one Bilibili video part's title/description/tags and, when available
 * (public captions or an explicitly supplied logged-in Cookie), its subtitle.
 */
export async function fetchVideoSource(input, { fetchImpl = fetch, cookie = '', p, signal } = {}) {
  const ref = await resolveVideoRef(input, { fetchImpl, signal })
  const headers = { 'user-agent': BILI_UA, referer: 'https://www.bilibili.com/', ...(safeCookie(cookie) ? { cookie: safeCookie(cookie) } : {}) }
  const view = await apiGet(API + '/x/web-interface/wbi/view', ref.bvid ? { bvid: ref.bvid } : { aid: ref.aid }, { fetchImpl, headers, signed: true, signal })
  if (!view?.bvid || !view?.cid) throw new MemeLearnError('BAD_RESPONSE', 'B 站没有返回完整的视频信息。')
  const pages = Array.isArray(view.pages) ? view.pages : []
  const wanted = Math.max(1, Math.trunc(Number(p) || ref.p || 1))
  const page = pages[wanted - 1] || null
  const cid = page?.cid || view.cid
  const warnings = []
  let tags = []
  try {
    const tagData = await apiGet(API + '/x/tag/archive/tags', { bvid: view.bvid }, { fetchImpl, headers, signed: false, signal })
    tags = (Array.isArray(tagData) ? tagData : []).map((x) => String(x?.tag_name || x?.name || '').trim()).filter(Boolean).slice(0, 24)
  } catch (error) {
    warnings.push('标签未读取：' + String(error?.message || error))
  }
  const transcript = await fetchSubtitle({ bvid: view.bvid, aid: view.aid, cid, fetchImpl, headers, signal, warnings })
  if (view.redirect_url) warnings.push('该视频发生了稿件重定向，已按返回的 BV 号为准。')
  const baseTitle = String(view.title || '').replace(/<[^>]+>/g, '').trim()
  const partTitle = page?.part ? String(page.part).trim() : ''
  const title = partTitle && pages.length > 1 ? `${baseTitle} · P${wanted} ${partTitle}` : baseTitle
  const canonical = `https://www.bilibili.com/video/${view.bvid}${wanted > 1 ? `?p=${wanted}` : ''}`
  return {
    platform: 'bilibili', bvid: view.bvid, aid: view.aid, cid, part: wanted, parts: Math.max(pages.length, 1),
    url: canonical, title, author: String(view.owner?.name || '').trim(),
    duration: Math.max(0, Number(view.duration) || 0), description: String(view.desc || '').trim(), tags,
    transcript, warnings,
  }
}
