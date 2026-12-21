// 本地梗本：纯数据与规则层（无网络依赖，方便离线测试）。
// 核心原则：多义项并存；视频自动学到的梗义默认已确认（保留来源数量）；主人纠正优先。
import { randomUUID, createHash } from 'node:crypto'
import { pinyin } from '../vendor/pinyin/index.mjs'

export const BOOK_VERSION = 1
export const ACTIVE_SENSE = new Set(['pending', 'confirmed', 'owner-confirmed', 'reference'])
export const PUBLIC_SCOPE = 'global'
export const STYLE_PRESETS = Object.freeze({
  balanced: { key: 'balanced', label: '接梗优先', hint: '优先听懂对方可能抛来的梗；该接时自然接住，一两句就够，不硬解释、不背出处，拿不准就正常回或问一句。' },
  playful: { key: 'playful', label: '玩梗优先', hint: '在不冒犯、不跑题、不硬凑的前提下，可以更主动地顺着玩、回敬或引用相关说法；对方没在玩梗、情绪认真或涉及伤害时立刻收敛，事实和分寸优先于抖机灵。' },
  minimal: { key: 'minimal', label: '少用梗', hint: '看懂就行，回复以清楚、自然、克制的日常表达为主；不主动使用黑话、谐音梗或反讽，除非用户在明确问梗或要求举例。' },
})

export function normalizeStyle(value, fallback = 'balanced') {
  const s = String(value ?? '').trim().toLowerCase()
  if (Object.prototype.hasOwnProperty.call(STYLE_PRESETS, s)) return s
  if (/^(接梗优先|接梗|自然|balanced|natural)$/.test(s)) return 'balanced'
  if (/^(玩梗优先|玩梗|主动玩梗|playful)$/.test(s)) return 'playful'
  if (/^(少用梗|少梗|克制|minimal|less)$/.test(s)) return 'minimal'
  return fallback
}
const STOP_TERMS = new Set([
  '这个', '那个', '什么', '怎么', '然后', '因为', '所以', '但是', '就是', '不是', '可以', '一个', '我们', '你们', '他们',
  '现在', '时候', '真的', '没有', '知道', '觉得', '已经', '还是', '如果', '自己', '这样', '那样', '这些', '那些', '这里',
  '那里', '其实', '可能', '应该', '或者', '而且', '不过', '只是', '一样', '东西', '事情', '大家', '今天', '明天', '昨天',
])
const GENERIC_ALIAS = new Set(['的', '了', '吗', '呢', '啊', '吧', '呀', '哦', '嗯', '是', '我', '你', '他', '她', '它', '这', '那', '在', '有', '和', '不', '也', '就', '都', '很', '太'])

export function emptyBook() {
  return {
    version: BOOK_VERSION, updatedAt: new Date().toISOString(), entries: [], sources: {}, stats: { learned: 0, failed: 0, empty: 0 },
    scopes: { styles: {}, labels: {} }, contributions: [], packs: {},
  }
}

export function canon(s) {
  return String(s ?? '').normalize('NFKC').trim().replace(/^[\s「」『』“”"'‘’《》【】\[\]()（）<>]+|[\s「」『』“”"'‘’《》【】\[\]()（）<>]+$/g, '').trim()
}

export function compact(s) {
  return canon(s).toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

const HAN_ONLY = /^[\u3400-\u9fff]+$/u
const PHONETIC_CACHE = new Map()

/** 忽略声调的拼音；只对 2~6 个汉字的词/片段启用，非汉字不参与近音匹配。 */
export function phoneticKey(text) {
  const t = compact(text)
  if (!t || t.length < 2 || t.length > 6 || !HAN_ONLY.test(t)) return ''
  if (PHONETIC_CACHE.has(t)) return PHONETIC_CACHE.get(t)
  let key = ''
  try {
    const parts = pinyin(t, { toneType: 'none', type: 'array' })
    key = (Array.isArray(parts) ? parts : [parts]).map((x) => String(x).toLowerCase().replace(/ü/g, 'v')).join(' ')
    if (!/^[a-z]+(?: [a-z]+)*$/.test(key)) key = ''
  } catch { key = '' }
  if (PHONETIC_CACHE.size > 4000) PHONETIC_CACHE.clear()
  PHONETIC_CACHE.set(t, key)
  return key
}

export function shortHash(s, n = 12) {
  return createHash('sha256').update(String(s)).digest('hex').slice(0, n)
}

function asArray(v) {
  if (Array.isArray(v)) return v
  if (v == null || v === '') return []
  return [v]
}

function clean(v, max = 180) {
  return String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

function cleanList(v, maxItems = 3, maxLen = 120) {
  const out = []
  for (const x of asArray(v)) {
    const s = clean(x, maxLen)
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= maxItems) break
  }
  return out
}

function validTerm(s) {
  const t = canon(s)
  const c = compact(t)
  if (!c || c.length > 24) return ''
  if (/^[0-9]+$/.test(c)) return ''
  if (STOP_TERMS.has(c)) return ''
  return t
}

export function validAlias(s, term) {
  const t = canon(s)
  const c = compact(t)
  if (!c || c.length > 24 || c === compact(term)) return ''
  if (GENERIC_ALIAS.has(c) || STOP_TERMS.has(c) || /^[0-9]+$/.test(c)) return ''
  return t
}

// 主人亲自教的词可以是纯数字（如“1927”）或数字+汉字，不能用视频提炼的过滤规则把它挡掉。
function validOwnerName(s) {
  const t = canon(s)
  if (!t || [...t].length > 24) return ''
  return clean(t, 24)
}

function normalizeStrength(v) {
  const s = clean(v, 20).toLowerCase()
  if (/^(explicit|strong|direct|明确|直接)/.test(s)) return 'explicit'
  if (/^(guess|weak|possible|speculative|猜测|推测)/.test(s)) return 'guess'
  return 'contextual'
}

const STRENGTH_RANK = { guess: 1, contextual: 2, explicit: 3, general: 0, owner: 4 }

function badExtraction(message, code = 'BAD_MEME_JSON') {
  const error = new Error(message)
  error.code = code
  return error
}

// Only used after strict parsing failed. A balanced root with a syntax error is
// "malformed", not length-truncated; an open container/string or an empty body
// after a reasoning model exhausted its budget is the shape we retry compactly.
function looksLikeTruncatedJson(text) {
  if (!text) return true
  const start = Math.min(...[text.indexOf('{'), text.indexOf('[')].filter((i) => i >= 0))
  if (!Number.isFinite(start)) return false
  const stack = []
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{' || ch === '[') stack.push(ch)
    else if (ch === '}' || ch === ']') {
      const expected = ch === '}' ? '{' : '['
      if (stack.pop() !== expected) return false
      // A complete root followed by extra prose is parsed by the candidates
      // above; if all failed, it is malformed trailing noise, not truncation.
      if (!stack.length && text.slice(i + 1).trim().length) return false
    }
  }
  return inString || escaped || stack.length > 0
}

/** 解析模型输出：容忍代码围栏、前后寒暄、顶层数组；仍失败则抛 BAD_MEME_JSON（疑似截断时附 MEME_OUTPUT_TRUNCATED）。 */
export function parseExtraction(raw) {
  const text = String(raw ?? '').trim()
  if (!text) throw badExtraction('BAD_MEME_JSON: 空输出', 'MEME_OUTPUT_TRUNCATED')
  const tryParse = (s) => JSON.parse(s)
  const candidates = [text]
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) candidates.push(fenced[1].trim())
  // 找最外层对象或数组（从第一个 { 或 [ 到最后一个 } 或 ]）
  const firstObj = text.indexOf('{'), firstArr = text.indexOf('[')
  let start = -1
  if (firstObj >= 0 && (firstArr < 0 || firstObj < firstArr)) start = firstObj
  else if (firstArr >= 0) start = firstArr
  if (start >= 0) {
    const endObj = text.lastIndexOf('}'), endArr = text.lastIndexOf(']')
    const end = Math.max(endObj, endArr)
    if (end > start) candidates.push(text.slice(start, end + 1))
  }
  for (const c of candidates) {
    try {
      let x = tryParse(c)
      if (Array.isArray(x)) x = { memes: x }
      if (x && typeof x === 'object' && Array.isArray(x.memes)) return x
    } catch {}
  }
  if (looksLikeTruncatedJson(text)) {
    throw badExtraction('BAD_MEME_JSON: 输出像被截断的未闭合 JSON', 'MEME_OUTPUT_TRUNCATED')
  }
  throw badExtraction('BAD_MEME_JSON: 不是合法 JSON 对象')
}

/** 把模型输出洗成受控结构；丢弃空/太泛/重复项。 */
export function normalizeExtraction(parsed) {
  const arr = Array.isArray(parsed?.memes) ? parsed.memes : []
  const out = []
  const seen = new Set()
  for (const raw of arr.slice(0, 16)) {
    if (!raw || typeof raw !== 'object') continue
    const term = validTerm(raw.term)
    if (!term) continue
    const ck = compact(term)
    if (seen.has(ck)) continue
    const aliases = []
    for (const a of asArray(raw.aliases)) {
      const v = validAlias(a, term)
      if (v && !aliases.some((x) => compact(x) === compact(v))) aliases.push(v)
      if (aliases.length >= 8) break
    }
    const senses = []
    for (const s of asArray(raw.senses).slice(0, 5)) {
      if (!s || typeof s !== 'object') continue
      const meaning = clean(s.meaning, 180)
      if (!meaning) continue
      const strength = normalizeStrength(s.strength)
      senses.push({
        kind: 'meme',
        meaning,
        usage: clean(s.usage, 180),
        origin: clean(s.origin, 180),
        examples: cleanList(s.examples, 2, 120),
        avoidWhen: cleanList(s.avoidWhen, 3, 120),
        evidence: cleanList(s.evidence, 3, 160),
        strength,
      })
    }
    const originalMeaning = clean(raw.originalMeaning, 180)
    // originalMeaning 只是给真实梗义做对照的辅助字段，不能单独算一条学到的梗。
    if (!senses.length) continue
    seen.add(ck)
    out.push({ term, aliases, originalMeaning, category: clean(raw.category, 24), senses })
  }
  return out
}

function bigrams(s) {
  const c = compact(s)
  if (c.length <= 1) return c ? [c] : []
  const out = []
  for (let i = 0; i < c.length - 1; i++) out.push(c.slice(i, i + 2))
  return out
}

/** 字面义相似度：字符二元组 Dice。 */
export function meaningSimilarity(a, b) {
  if (compact(a) === compact(b)) return 1
  const A = bigrams(a), B = bigrams(b)
  if (!A.length || !B.length) return 0
  const map = new Map()
  for (const x of A) map.set(x, (map.get(x) || 0) + 1)
  let inter = 0
  for (const x of B) {
    const n = map.get(x) || 0
    if (n > 0) { inter++; map.set(x, n - 1) }
  }
  return (2 * inter) / (A.length + B.length)
}

export function findEntry(book, term) {
  const c = compact(term)
  if (!c) return null
  return book.entries.find((e) => compact(e.term) === c) ||
    book.entries.find((e) => (e.aliases || []).some((a) => compact(a) === c)) || null
}

function sourceCount(sense) {
  const ids = new Set((sense.sources || []).filter((s) => s && s.kind !== 'owner').map((s) => s.id).filter(Boolean))
  return ids.size
}

function refreshStatus(sense) {
  if (sense.status === 'owner-confirmed' || sense.status === 'superseded' || sense.status === 'forgotten') return
  if (sense.kind === 'original') { sense.status = 'reference'; return }
  sense.status = 'confirmed'
}

function mergeList(oldList, incoming, max = 5) {
  const out = [...(oldList || [])]
  for (const x of asArray(incoming)) if (x && !out.includes(x)) out.push(x)
  return out.slice(0, max)
}

function upsertSense(entry, data, source) {
  const isOriginal = data.kind === 'original'
  const active = entry.senses.filter((s) => s.kind === data.kind || (isOriginal && s.kind === 'original'))
  let best = null, bestSim = -1
  for (const s of active) {
    const sim = meaningSimilarity(s.meaning, data.meaning)
    if (sim >= 0.66 && sim > bestSim) { best = s; bestSim = sim }
  }
  const now = new Date().toISOString()
  if (best) {
    // 主人删掉/纠正掉的旧解释，不会被自动提炼重新复活。
    if (best.status === 'superseded' || best.status === 'forgotten') return 'ignored'
    if (isOriginal) return 'duplicate'
    let changed = false
    for (const k of ['usage', 'origin', 'category']) {
      if (!best[k] && data[k]) { best[k] = data[k]; changed = true }
    }
    const ex = mergeList(best.examples, data.examples, 4)
    if (ex.length !== (best.examples || []).length) { best.examples = ex; changed = true }
    const av = mergeList(best.avoidWhen, data.avoidWhen, 5)
    if (av.length !== (best.avoidWhen || []).length) { best.avoidWhen = av; changed = true }
    let src = (best.sources || []).find((s) => s.id === source.id && s.kind !== 'owner')
    if (!src) {
      src = { id: source.id, kind: 'video', title: source.title || '', url: source.url || '', learnedAt: source.learnedAt || now, evidence: cleanList(data.evidence, 3, 180) }
      best.sources = [...(best.sources || []), src]; changed = true
    } else {
      const ev = mergeList(src.evidence, data.evidence, 4)
      if (ev.length !== (src.evidence || []).length) { src.evidence = ev; changed = true }
    }
    if ((STRENGTH_RANK[data.strength] || 0) > (STRENGTH_RANK[best.strength] || 0)) { best.strength = data.strength; changed = true }
    refreshStatus(best)
    if (changed) best.updatedAt = now
    return changed ? 'updated' : 'duplicate'
  }
  const sense = {
    id: 's_' + randomUUID().slice(0, 8),
    kind: isOriginal ? 'original' : 'meme',
    meaning: data.meaning,
    usage: data.usage || '',
    origin: data.origin || '',
    examples: cleanList(data.examples, 3, 120),
    avoidWhen: cleanList(data.avoidWhen, 4, 120),
    strength: isOriginal ? 'general' : data.strength,
    status: isOriginal ? 'reference' : 'confirmed',
    sources: isOriginal ? [] : [{ id: source.id, kind: 'video', title: source.title || '', url: source.url || '', learnedAt: source.learnedAt || now, evidence: cleanList(data.evidence, 3, 180) }],
    createdAt: now, updatedAt: now,
  }
  entry.senses.push(sense)
  return 'added'
}

/** 把一次视频提炼结果并入梗本；返回计数与涉及的词条。 */
export function mergeExtraction(book, parsed, source) {
  const items = normalizeExtraction(parsed)
  const result = { addedEntries: [], updatedEntries: [], addedSenses: 0, updatedSenses: 0, ignored: 0, touched: [] }
  const now = new Date().toISOString()
  for (const item of items) {
    let entry = findEntry(book, item.term)
    if (entry && entry.status === 'forgotten') { result.ignored++; continue }
    if (!entry) {
      entry = {
        id: 'm_' + shortHash(compact(item.term) + ':' + randomUUID(), 10),
        term: item.term, aliases: [], category: item.category || '', status: 'active', senses: [], createdAt: now, updatedAt: now,
      }
      book.entries.push(entry)
      result.addedEntries.push(entry)
    } else if (!result.updatedEntries.includes(entry)) result.updatedEntries.push(entry)
    // 别名不能抢别的词条的主词。
    for (const a of item.aliases) {
      const owner = findEntry(book, a)
      if (!owner && !entry.aliases.some((x) => compact(x) === compact(a))) entry.aliases.push(a)
    }
    if (!entry.category && item.category) entry.category = item.category
    let changed = false
    if (item.originalMeaning) {
      const r = upsertSense(entry, { kind: 'original', meaning: item.originalMeaning, strength: 'general' }, source)
      if (r === 'added') { result.addedSenses++; changed = true }
    }
    for (const s of item.senses) {
      const r = upsertSense(entry, s, source)
      if (r === 'added') { result.addedSenses++; changed = true }
      else if (r === 'updated') { result.updatedSenses++; changed = true }
      else if (r === 'ignored') result.ignored++
    }
    if (changed) { entry.updatedAt = now; if (!result.touched.includes(entry)) result.touched.push(entry) }
  }
  // 清掉建了但没加入任何有效内容的空词条。
  book.entries = book.entries.filter((e) => e.senses.length > 0)
  result.addedEntries = result.addedEntries.filter((e) => e.senses.length > 0)
  result.updatedEntries = result.updatedEntries.filter((e) => e.senses.length > 0)
  result.touched = result.touched.filter((e) => e.senses.length > 0)
  book.updatedAt = now
  return result
}

export function addSourceRecord(book, key, info) {
  book.sources[key] = { ...(book.sources[key] || {}), ...info, updatedAt: new Date().toISOString() }
}

export function findLearnedSource(book, aliases) {
  const set = new Set(aliases.map((x) => String(x || '').trim()).filter(Boolean))
  for (const [key, rec] of Object.entries(book.sources || {})) {
    if (set.has(key) || (rec.aliases || []).some((a) => set.has(a))) return { key, ...rec }
  }
  return null
}

const STATUS_TEXT = {
  confirmed: '已确认',
  'owner-confirmed': '主人确认（最高优先）',
  reference: '通用字面义·不是从视频学来的梗义',
  superseded: '已被主人纠正/替换',
  forgotten: '已遗忘',
}

function effectiveStatus(sense) {
  if (sense.kind === 'original' && sense.status === 'reference') return 'reference'
  if (sense.status === 'owner-confirmed') return 'owner-confirmed'
  if (sense.status === 'superseded' || sense.status === 'forgotten') return sense.status
  // 旧版单源 pending 与新版自动义项一律按已确认处理；来源明细和数量原样保留。
  return 'confirmed'
}

function renderOneSense(s, { detailed = false } = {}) {
  const lines = []
  const st = effectiveStatus(s)
  if (s.kind === 'original') {
    lines.push(`   · 字面/原领域义（${STATUS_TEXT.reference}）：${s.meaning}`)
    return lines
  }
  if (s.kind === 'owner') {
    lines.push(`   · 主人纠正（最高优先，覆盖旧解释；按原意理解，不擅自改写）：${s.meaning}`)
    if (s.usage) lines.push(`     怎么用/语气：${s.usage}`)
    if (s.origin) lines.push(`     出处：${s.origin}`)
    if (s.avoidWhen?.length) lines.push(`     别硬套：${s.avoidWhen.slice(0, 2).join('；')}`)
    if (s.examples?.length) lines.push(`     例：${s.examples.slice(0, detailed ? 2 : 1).map((x) => `「${x}」`).join(' ')}`)
    return lines
  }
  const label = STATUS_TEXT[st] || st
  lines.push(`   · 梗义［${label}］${detailed ? ` {${s.id}}` : ''}：${s.meaning}`)
  if (s.usage) lines.push(`     怎么用：${s.usage}`)
  if (s.origin) lines.push(`     出处（仅按视频里的说法）：${s.origin}`)
  if (s.avoidWhen?.length) lines.push(`     别硬套：${s.avoidWhen.slice(0, 2).join('；')}`)
  if (s.examples?.length) lines.push(`     例：${s.examples.slice(0, detailed ? 2 : 1).map((x) => `「${x}」`).join(' ')}`)
  if (detailed && s.sources?.length) {
    const vids = s.sources.filter((x) => x.kind !== 'owner')
    if (vids.length) lines.push(`     来源：${vids.map((x) => x.title || x.url || '视频').join('；')}`)
  }
  return lines
}

export function renderEntry(entry, { detailed = false } = {}) {
  if (!entry) return ''
  const lines = [`■ ${entry.term}${entry.aliases?.length ? `（也叫：${entry.aliases.join('、')}）` : ''}${detailed ? ` [${entry.id}]` : ''}`]
  if (entry.status === 'forgotten') { lines.push('   （主人已让遗忘这个词条）'); return lines.join('\n') }
  const senses = detailed ? entry.senses : entry.senses.filter((s) => ACTIVE_SENSE.has(effectiveStatus(s)))
  const ordered = [...senses].sort((a, b) => {
    const rank = { 'owner-confirmed': 0, confirmed: 1, reference: 2, superseded: 8, forgotten: 9 }
    return (rank[effectiveStatus(a)] ?? 5) - (rank[effectiveStatus(b)] ?? 5)
  })
  for (const s of ordered) lines.push(...renderOneSense(s, { detailed }))
  return lines.join('\n')
}

function metaQuestion(text) {
  return /(是什么梗|什么梗|啥梗|什么梗啊|什么意思|啥意思|是什么含义|什么含义|出处|来历|来头|什么来源|哪来的梗|怎么火|怎么来的|为什么叫|笑点在哪|梗在哪|是谁|怎么用|什么用法|什么语气|用来干吗|用来干嘛)/.test(text)
}

/**
 * 找本轮聊天文本提到的梗本条目。
 * 字面命中照旧；另外对自动已确认或主人确认的词条做忽略声调的整词同音匹配，
 * 只作为“读音候选”交给模型结合语境判断，绝不直接当成事实。
 */
export function findMatches(book, text, { limit = 3 } = {}) {
  const raw = String(text || '').normalize('NFKC').toLowerCase()
  const packed = compact(raw)
  if (!packed) return []
  const meta = metaQuestion(raw)
  const hits = []
  for (const entry of book.entries || []) {
    if (entry.status === 'forgotten') continue
    const active = (entry.senses || []).some((s) => s.kind !== 'original' && ['pending', 'confirmed', 'owner-confirmed'].includes(effectiveStatus(s)))
    if (!active) continue
    const names = [entry.term, ...(entry.aliases || [])].map((x) => ({ raw: String(x).normalize('NFKC').toLowerCase(), c: compact(x) })).filter((x) => x.c)
    const scores = (entry.senses || []).map(effectiveStatus)
    let matched = false
    let weight = 0
    let matchKind = 'literal'
    let matchedText = ''
    let matchedPinyin = ''
    let literalMatched = false
    for (const a of names) {
      if (a.c.length < 2) {
        if (meta && packed.includes(a.c)) { matched = true; weight = Math.max(weight, 3) }
        continue
      }
      if (packed.includes(a.c)) {
        matched = true
        literalMatched = true
        weight = Math.max(weight, a.c.length >= 3 ? 8 : 5)
        // 整词更可信
        if (compact(entry.term) === a.c) weight += 1
      }
    }
    // 只在没有字面命中、且词条已有已确认/主人确认的梗义时尝试拼音同音候选。
    // 声调不参与比较；只比整词，缺字/多字或只差声母韵母的模糊近音不自动联想，避免误报。
    if (!literalMatched && (scores.includes('owner-confirmed') || scores.includes('confirmed'))) {
      outer: for (const a of names) {
        if (!HAN_ONLY.test(a.c)) continue
        const key = phoneticKey(a.c)
        if (!key) continue
        for (let i = 0; i + a.c.length <= packed.length; i++) {
          const surface = packed.slice(i, i + a.c.length)
          if (!HAN_ONLY.test(surface)) continue
          if (phoneticKey(surface) === key) {
            matched = true
            matchKind = 'phonetic'
            matchedText = surface
            matchedPinyin = key
            weight = Math.max(weight, a.c.length >= 3 ? 7 : 4)
            break outer
          }
        }
      }
    }
    if (!matched) continue
    let score = weight + compact(entry.term).length
    if (scores.includes('owner-confirmed')) score += 60
    if (scores.includes('confirmed')) score += 30
    const hit = { entry, score, matchKind }
    if (matchKind === 'phonetic') { hit.matchedText = matchedText; hit.matchedPinyin = matchedPinyin }
    hits.push(hit)
  }
  hits.sort((a, b) => b.score - a.score || a.entry.term.length - b.entry.term.length)
  return hits.slice(0, Math.max(1, limit))
}

export function injectionBlock(hits, maxChars = 1800) {
  if (!hits?.length) return ''
  const head = [
    '【梗本·只作理解和接话的参考，不是必须用梗的指令】',
    '下面是你以前从视频里学来的可能相关条目。先判断对方此刻是在用原意、梗义，还是只是字面碰巧相同：结合聊天上下文、语气、标点、对象和关系；证据不足就按通常字面意思理解，或自然地问清楚，不要硬接、不要为了显摆主动提梗本或背出处。',
    '视频里自动学来的义项默认已确认，可以结合语境参考，但不要只因为出现同一个词就硬套；主人纠正过的优先。多个义项并存时不要擅自认定是哪一个。',
    '如果命中的是谐音、近音、数字或反讽梗：先还原说话人真正指向的词、意思、对象和语气（包括调侃、玩笑式的骂人、反讽），不要照字面硬读，也不要擅自淡化、洗白或换成别的意思。理解的是原意；回话用你自己的话，不用解释谐音，更不要把每个同音词都当梗或借机攻击对方。',
  ]
  let out = head.join('\n')
  let shown = 0
  for (const h of hits) {
    const note = h.matchKind === 'phonetic'
      ? `【同音候选·不是字面命中】本轮出现了「${clean(h.matchedText, 24)}」，忽略声调读音与这个词条的某个说法相同。只是发音撞上的候选，不代表对方一定在玩这个梗；先看是不是在说字面本义，只是在说本义就不要套用。`
      : ''
    const rendered = renderEntry(h.entry, { detailed: false })
    const block = note ? `${note}\n${rendered}` : rendered
    if (!block) continue
    if (shown > 0 && out.length + block.length + 2 > maxChars) break
    if (shown === 0 && out.length + block.length + 2 > maxChars) {
      out += '\n' + block.slice(0, Math.max(200, maxChars - out.length - 2))
      shown++
      break
    }
    out += '\n\n' + block
    shown++
  }
  return `${out}\n【梗本结束】`
}

/** 对方是否在明确问这个表达的梗义/用法/出处；只用于判断“值不值得附参考”，不改变答法。 */
export function isMetaQuestion(text) {
  return metaQuestion(String(text || '').normalize('NFKC').toLowerCase())
}

const SMALLTALK_ONLY = /^(?:6{3,}|9{3,}|哈{2,}|呵{2,}|嘿{2,}|嘻{2,}|嗯+|哦+|噢+|喔+|好(?:的|嘞|吧|滴)?|行吧?|可以|收到|谢谢(?:你)?|谢啦|ok(?:ay)?|草+|绷(?:不住)?|乐+|笑死(?:我了)?|绝了|太真实了|确实|对的?|是啊|是滴|不会吧|真的假的|牛(?:啊|哇|逼)?|啊+|呀+|哇+|诶+|欸+|哎+|嘿+|喵+|呜+)$/iu

/**
 * 纯附和、笑声、感叹或寒暄。没有在问梗时跳过自动注入，避免把一句“哈哈哈”当成引经据典的邀请。
 * 明确在问意思（例如“666是什么意思”）不算纯寒暄，仍可附参考。
 */
export function isPureSmalltalk(text) {
  const s = String(text || '').normalize('NFKC').trim().replace(/[\s~～!！。.，,、…?？]+$/u, '')
  if (!s) return true
  return SMALLTALK_ONLY.test(s)
}

function autoActiveMemes(entry) {
  return (entry?.senses || []).filter((s) => s.kind !== 'original' && ['confirmed', 'owner-confirmed'].includes(effectiveStatus(s)))
}

function autoHasConcreteUsage(sense) {
  return Boolean(String(sense?.usage || '').trim()) ||
    Boolean(sense?.examples?.length) ||
    Number(sourceCount(sense)) >= 2 ||
    sense?.strength === 'explicit'
}

/**
 * 自动注入的保守分级：
 * - 拼音候选：永远只是候选，只有消息本身明显在问梗/用法时才附上；
 * - 字面命中且有主人确认义项：最高优先，可以直接作为参考；
 * - 视频自动学习：多源、带用法/例句或明确释义算普通参考；单源且信息稀薄的算低热，只在问梗时附上。
 */
function autoEligibility(entry, hit, meta) {
  const active = autoActiveMemes(entry)
  const owner = active.filter((s) => effectiveStatus(s) === 'owner-confirmed')
  const auto = active.filter((s) => effectiveStatus(s) !== 'owner-confirmed')
  if (hit.matchKind === 'phonetic') return { tier: 'low', reason: 'phonetic', include: meta, owner: owner.length > 0, ownerSenses: owner, autoSenses: auto }
  if (owner.length) return { tier: 'owner', reason: 'owner', include: true, owner: true, ownerSenses: owner, autoSenses: auto }
  if (auto.some(autoHasConcreteUsage)) return { tier: 'normal', reason: 'concrete', include: true, owner: false, ownerSenses: [], autoSenses: auto }
  return { tier: 'low', reason: 'thin', include: meta, owner: false, ownerSenses: [], autoSenses: auto }
}

function renderAutoSense(s, { owner, detailed, total, index }) {
  const lines = []
  const prefix = total > 1 ? `   义项${index + 1}：` : '   '
  const usage = String(s.usage || '').trim()
  const examples = (s.examples || []).map((x) => String(x || '').trim()).filter(Boolean)
  const meaning = String(s.meaning || '').trim()
  const firstExample = examples[0] || ''
  // 先给“怎么用/怎么接”，再给简短意思和例句；自动参考不主动报出处。
  if (usage) lines.push(`${prefix}怎么用/语气：${usage}`)
  if (firstExample && !usage) lines.push(`${prefix}可以这样接：「${firstExample}」`)
  lines.push(`${prefix}${owner ? '意思' : '意思（仅按视频里的说法）'}：${meaning}`)
  if (firstExample && usage) lines.push(`      例：「${firstExample}」`)
  if (detailed && examples.length > (usage ? 1 : 0)) {
    const extra = examples.slice(1, 2)
    if (extra.length) lines.push(`      更多例：「${extra[0]}」`)
  }
  if (s.avoidWhen?.length) lines.push(`      别硬套：${s.avoidWhen.slice(0, 2).join('；')}`)
  if (detailed && s.origin) lines.push(`      出处（${owner ? '主人给的资料' : '仅按视频里的说法'}）：${s.origin}`)
  return lines
}

function renderAutoHit(hit, eligibility, { detailed }) {
  const entry = hit.entry
  const { ownerSenses, autoSenses } = eligibility
  const chosen = eligibility.owner
    ? (detailed ? [...ownerSenses, ...autoSenses].slice(0, 2) : ownerSenses.slice(0, 1))
    : autoSenses.slice(0, detailed ? 2 : 1)
  if (!chosen.length) return ''
  const lines = []
  if (hit.matchKind === 'phonetic') {
    lines.push(`【同音候选·不是字面命中】本轮出现了「${clean(hit.matchedText, 24)}」，只是忽略声调后和这个词条的某种说法读音相同，不代表对方一定在玩这个梗。先看是不是在说字面本义；只是在说本义就不要套用。`)
  }
  const tag = eligibility.owner
    ? '【主人确认·最高优先，按这个理解，不擅自改写】'
    : eligibility.tier === 'normal'
      ? '【视频自动学习·只作参考，不硬套】'
      : '【低热·仅因对方在明确问这个梗才附上，先确认是不是在问它】'
  lines.push(`■ ${entry.term}${entry.aliases?.length ? `（也叫：${entry.aliases.join('、')}）` : ''} ${tag}`)
  for (let i = 0; i < chosen.length; i++) {
    lines.push(...renderAutoSense(chosen[i], { owner: effectiveStatus(chosen[i]) === 'owner-confirmed', detailed, total: chosen.length, index: i }))
  }
  return lines.join('\n')
}

/**
 * 一轮消息的自动参考：默认最多 2 条、总量默认不超过 1200 字（含提示头）。
 * 返回的 block 为空字符串时，调用方不得注入任何提示。
 */
export function buildAutoInjection(book, text, { topK = 2, maxChars = 1200, style = 'balanced' } = {}) {
  const raw = String(text || '').normalize('NFKC').trim()
  const meta = isMetaQuestion(raw)
  const top = Math.min(5, Math.max(1, Math.trunc(Number(topK) || 2)))
  const budget = Math.min(4000, Math.max(160, Math.trunc(Number(maxChars) || 1200)))
  if (!compact(raw) || (!meta && isPureSmalltalk(raw))) return { block: '', terms: [], hits: [], meta }
  const candidates = findMatches(book, raw, { limit: Math.max(8, top * 3) })
  const selected = []
  for (const hit of candidates) {
    const eligibility = autoEligibility(hit.entry, hit, meta)
    if (!eligibility.include) continue
    selected.push({ hit, eligibility })
    if (selected.length >= top) break
  }
  if (!selected.length) return { block: '', terms: [], hits: [], meta }
  const styleKey = normalizeStyle(style)
  const styleHint = `本轮回复风格：${STYLE_PRESETS[styleKey].label}。${STYLE_PRESETS[styleKey].hint}`
  const head = (meta
    ? [
        '【梗本·对方像是在问梗，下面是少量相关参考；先分清是在问这个梗、字面意思还是别的】',
        '主人确认的最高优先，照原意、语气和禁忌理解；视频自动学习只按视频里的说法参考。回答时直接、简短地说清对方问的那一点，不要把全部义项都背出来。没问出处就别主动报出处，也别提“梗本/百科”，不要摆出教学腔。',
      ].join('\n')
    : [
        '【梗本·接话参考：有命中只表示对方可能提到了这个梗，不是必须用梗或解释的指令】',
        '先看语境。若确实在玩梗，优先顺着对方的话自然接住或顺着用，一两句就够；不主动背释义、出处，也别提“梗本/百科”。若更像字面意思或拿不准，就正常回或自然问一句，不硬套。主人确认优先于视频自动解释；同音候选、低热条目只当不确定的线索。',
      ].join('\n')) + '\n' + styleHint
  const footer = '\n【参考到此，自然回话，不要提这段提示】'
  let out = head
  let shown = 0
  const used = []
  for (const { hit, eligibility } of selected) {
    const block = renderAutoHit(hit, eligibility, { detailed: meta })
    if (!block) continue
    const sep = shown > 0 ? '\n\n' : '\n'
    const room = budget - out.length - footer.length - sep.length
    if (block.length <= room) {
      out += sep + block
      shown++
      used.push(hit)
      continue
    }
    if (shown === 0 && room >= 80) {
      out += sep + block.slice(0, room - 1).trimEnd() + '…'
      shown++
      used.push(hit)
    }
    break
  }
  if (!shown) return { block: '', terms: [], hits: [], meta }
  return { block: out + footer, terms: used.map((h) => h.entry.term), hits: used, meta }
}

export function searchEntries(book, query, limit = 8) {
  const q = compact(query)
  if (!q) return []
  const scored = []
  for (const e of book.entries || []) {
    if (e.status === 'forgotten') continue
    const names = [e.term, ...(e.aliases || [])].map(compact)
    let score = 0
    if (names.includes(q)) score = 100
    else if (names.some((n) => n.length >= 2 && (n.includes(q) || (q.length >= 2 && q.includes(n))))) score = 60
    else if ((e.senses || []).some((s) => ACTIVE_SENSE.has(effectiveStatus(s)) && compact(s.meaning).includes(q))) score = 30
    if (score) {
      if (e.status !== 'forgotten' && e.senses.some((s) => effectiveStatus(s) === 'owner-confirmed')) score += 5
      scored.push({ entry: e, score })
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.entry)
}

export function statsOf(book) {
  const entries = (book.entries || []).filter((e) => e.status !== 'forgotten')
  const counts = { entries: entries.length, pending: 0, confirmed: 0, owner: 0, forgotten: (book.entries || []).filter((e) => e.status === 'forgotten').length, sources: Object.keys(book.sources || {}).length }
  let memes = 0, originals = 0
  for (const e of entries) for (const s of e.senses || []) {
    const st = effectiveStatus(s)
    if (st === 'pending') { counts.pending++; memes++ }
    else if (st === 'confirmed') { counts.confirmed++; memes++ }
    else if (st === 'owner-confirmed') { counts.owner++; memes++ }
    else if (st === 'reference') originals++
  }
  counts.memeSenses = memes
  counts.originalSenses = originals
  return counts
}

export function applyCorrection(book, { term, senseId = '', correction = '' }) {
  const entry = findEntry(book, term)
  if (!entry) return { ok: false, message: `梗本里还没有「${canon(term) || term}」这个词条，不能纠正不存在的条目。` }
  const meaning = clean(correction, 300)
  if (!meaning) return { ok: false, message: '要纠正成什么？请把主人给出的正确解释写清楚。' }
  let targets = []
  if (senseId) {
    const s = entry.senses.find((x) => x.id === senseId)
    if (!s) return { ok: false, message: `没找到义项编号 ${senseId}。先用 search 查该词条的最新义项编号。` }
    if (s.kind === 'owner' || s.status === 'owner-confirmed') return { ok: false, message: '这条已经是主人确认的解释了；如要改，请直接在 search 结果基础上给新的纠正。' }
    targets = [s]
  } else {
    // 没指定义项：把所有旧的梗义（以及主人之前的纠正）标成已替换；通用字面义保留作对照。
    targets = entry.senses.filter((s) => effectiveStatus(s) !== 'reference' && effectiveStatus(s) !== 'superseded')
  }
  const now = new Date().toISOString()
  for (const s of targets) { s.status = 'superseded'; s.supersededAt = now; s.updatedAt = now }
  const ownerSense = {
    id: 's_' + randomUUID().slice(0, 8), kind: 'owner', meaning, usage: '', origin: '', examples: [], avoidWhen: [], strength: 'owner', status: 'owner-confirmed',
    sources: [{ id: 'owner', kind: 'owner', title: '主人的纠正', learnedAt: now, evidence: [meaning] }], createdAt: now, updatedAt: now,
  }
  entry.senses.push(ownerSense)
  if (entry.status === 'forgotten') entry.status = 'active'
  entry.updatedAt = now
  book.updatedAt = now
  return { ok: true, message: `已经按主人说的改正「${entry.term}」：${meaning}\n旧的解释不再作为参考；以后会优先按这条理解。`, entry }
}

/**
 * 主人亲自教/纠正一条表达：词条不存在也能新建（含“1927”这种纯数字梗）。
 * 原意、语气、用法与例子以主人给的为准，不改写成更“好听”的意思；旧梗义保留为 superseded，不参与注入。
 */
export function applyTeaching(book, { term = '', correction = '', aliases = [], category = '', originalMeaning = '', usage = '', avoidWhen = [], examples = [] } = {}) {
  const name = validOwnerName(term)
  if (!name) return { ok: false, message: '要教哪个词或梗？请把原话里的写法放在 term。' }
  const meaning = clean(correction, 600)
  if (!meaning) return { ok: false, message: '要记成什么意思？请保留主人说的原意和语气，不要只写“是谐音梗”。' }
  const now = new Date().toISOString()
  let entry = findEntry(book, name)
  let created = false
  if (!entry) {
    entry = {
      id: 'm_' + shortHash(compact(name) + ':' + randomUUID(), 10),
      term: name, aliases: [], category: clean(category, 24), status: 'active', senses: [], createdAt: now, updatedAt: now,
    }
    book.entries.push(entry)
    created = true
  } else if (entry.status === 'forgotten') {
    entry.status = 'active'
  }
  // 这份知识是主人亲口纠正的：旧梗义（包括主人以前的旧纠正）全部退为已替换，保留可追溯但不参与理解。
  for (const s of entry.senses || []) {
    if (effectiveStatus(s) !== 'reference' && effectiveStatus(s) !== 'superseded') {
      s.status = 'superseded'
      s.supersededAt = now
      s.updatedAt = now
    }
  }
  const cat = clean(category, 24)
  if (cat) entry.category = cat
  for (const rawAlias of asArray(aliases)) {
    const a = validOwnerName(rawAlias)
    if (!a || compact(a) === compact(entry.term)) continue
    const owner = findEntry(book, a)
    if (owner && owner !== entry) continue
    if (!entry.aliases.some((x) => compact(x) === compact(a))) entry.aliases.push(a)
  }
  const literal = clean(originalMeaning, 240)
  if (literal) {
    let ref = entry.senses.find((s) => s.kind === 'original' && s.status !== 'forgotten')
    if (!ref) {
      ref = {
        id: 's_' + randomUUID().slice(0, 8), kind: 'original', meaning: literal, usage: '', origin: '', examples: [], avoidWhen: [],
        strength: 'general', status: 'reference', sources: [], createdAt: now, updatedAt: now,
      }
      entry.senses.push(ref)
    } else {
      ref.meaning = literal
      ref.status = 'reference'
      ref.updatedAt = now
    }
  }
  const ownerSense = {
    id: 's_' + randomUUID().slice(0, 8), kind: 'owner', meaning, usage: clean(usage, 240), origin: '',
    examples: cleanList(examples, 4, 160), avoidWhen: cleanList(avoidWhen, 4, 160), strength: 'owner', status: 'owner-confirmed',
    sources: [{ id: 'owner', kind: 'owner', title: '主人的纠正', learnedAt: now, evidence: [meaning] }], createdAt: now, updatedAt: now,
  }
  entry.senses.push(ownerSense)
  entry.status = 'active'
  entry.updatedAt = now
  book.updatedAt = now
  return { ok: true, created, entry, message: `已经按主人说的${created ? '记下' : '改正'}「${entry.term}」：${meaning}\n以后遇到会优先按这条理解，保留原意和语气；旧的解释不再作为参考。` }
}

const editRows = (v) => Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/\r?\n/) : [])
const editTextLines = (v, maxItems = 4, maxLen = 160) => cleanList(editRows(v), maxItems, maxLen)
const editAliases = (v) => editRows(v).map((x) => clean(x, 80)).filter(Boolean)
const sameEditList = (a, b) => {
  const x = Array.isArray(a) ? a : []
  return x.length === b.length && x.every((v, i) => v === b[i])
}
const ownerSource = (title, now, meaning) => ({ id: 'owner-panel-edit', kind: 'owner', title, learnedAt: now, evidence: [meaning] })

function newEditSense(kind, fields, now, title = '主人在管理页添加') {
  const original = kind === 'original'
  return {
    id: 's_' + randomUUID().slice(0, 8), kind,
    meaning: fields.meaning, usage: fields.usage || '', origin: fields.origin || '', examples: fields.examples || [], avoidWhen: fields.avoidWhen || [],
    strength: original ? 'general' : 'owner', status: original ? 'reference' : 'owner-confirmed',
    sources: original ? [] : [ownerSource(title, now, fields.meaning)], createdAt: now, updatedAt: now,
  }
}

function stampOwnerEdit(sense, now) {
  const sources = Array.isArray(sense.sources) ? [...sense.sources] : []
  const own = sources.find((x) => x && x.id === 'owner-panel-edit')
  if (own) { own.title = '主人在管理页修改'; own.learnedAt = now; own.evidence = [sense.meaning] }
  else sources.push(ownerSource('主人在管理页修改', now, sense.meaning))
  Object.assign(sense, { status: 'owner-confirmed', strength: 'owner', updatedAt: now, sources })
  delete sense.supersededAt
  delete sense.forgottenAt
}

/**
 * 管理页里由主人直接新增/修改一整条词条。
 * - 新增或改动过的梗义统一升为 owner-confirmed（最高优先）；没改的义项原样保留。
 * - 字面本义仍是 reference，不会被当成玩梗；删掉某义项即从 senses 移除。
 * - 这里只做校验与改内存里的 book；调用方必须先备份、再写入磁盘。
 */
export function saveEntryEdit(book, payload = {}) {
  if (!book || !Array.isArray(book.entries)) return { ok: false, message: '梗本数据无效，不能保存。' }
  const expected = typeof payload.expectedUpdatedAt === 'string' ? payload.expectedUpdatedAt.trim() : ''
  if (expected && book.entries.length && book.updatedAt && expected !== book.updatedAt) {
    return { ok: false, message: '梗本刚刚有更新（可能刚学到了新内容或别处改了）。请先刷新，再重新修改；这次没有写入，避免覆盖新内容。' }
  }
  const id = typeof payload.id === 'string' ? payload.id.trim() : ''
  let entry = null
  if (id) {
    entry = book.entries.find((e) => e && e.id === id) || null
    if (!entry) return { ok: false, message: '要编辑的词条已经不存在了，可能刚被删掉。请取消后刷新列表。' }
  }
  const term = validOwnerName(payload.term)
  if (!term) return { ok: false, message: '请填写词条名称（1~24 个字符，不能只有标点空格）。' }
  const conflictWith = (name) => book.entries.find((e) => e !== entry && [e.term, ...(e.aliases || [])].some((x) => compact(x) === compact(name)))
  const termConflict = conflictWith(term)
  if (termConflict) return { ok: false, message: `「${term}」已经是词条「${termConflict.term}」的名称或别名了，不能重复占用。` }

  const aliases = []
  const rawAliases = editAliases(payload.aliases)
  if (rawAliases.length > 12) return { ok: false, message: '别名最多填 12 个，请合并同义写法。' }
  for (const raw of rawAliases) {
    const alias = validOwnerName(raw)
    if (!alias) continue
    if (compact(alias) === compact(term)) continue
    if (aliases.some((x) => compact(x) === compact(alias))) continue
    const other = conflictWith(alias)
    if (other) return { ok: false, message: `别名「${alias}」已经属于词条「${other.term}」，不能重复。` }
    aliases.push(alias)
  }
  const category = clean(payload.category, 24)

  const rawSenses = Array.isArray(payload.senses) ? payload.senses : null
  if (!rawSenses) return { ok: false, message: '义项列表格式不对，不能保存。' }
  if (rawSenses.length > 30) return { ok: false, message: '一个词条最多保留 30 个义项。' }
  const existing = entry ? (entry.senses || []) : []
  const existingById = new Map(existing.filter((s) => s && s.id).map((s) => [s.id, s]))
  const seenIds = new Set()
  const nextSenses = []
  const now = new Date().toISOString()
  for (let i = 0; i < rawSenses.length; i++) {
    const raw = rawSenses[i]
    if (!raw || typeof raw !== 'object') return { ok: false, message: `第 ${i + 1} 个义项格式不对，不能保存。` }
    const sid = typeof raw.id === 'string' ? raw.id.trim() : ''
    let old = null
    if (sid) {
      old = existingById.get(sid) || null
      if (!old) return { ok: false, message: `第 ${i + 1} 个义项的编号 ${sid} 在当前词条里找不到，请取消后刷新再改。` }
      if (seenIds.has(sid)) return { ok: false, message: `义项编号 ${sid} 重复出现了。` }
      seenIds.add(sid)
      // 在副本上改：即使后面的义项校验失败，也不会把内存里的原词条改到一半。
      old = structuredClone(old)
    }
    const kind = old ? (old.kind === 'original' ? 'original' : 'meme') : (raw.kind === 'original' ? 'original' : 'meme')
    const meaning = clean(raw.meaning, kind === 'original' ? 300 : 600)
    if (kind === 'original') {
      const blank = { meaning, usage: '', origin: '', examples: [], avoidWhen: [] }
      if (!old) { if (meaning) nextSenses.push(newEditSense('original', blank, now)); continue }
      if (old.meaning !== meaning || old.status !== 'reference' || old.kind !== 'original')
        Object.assign(old, blank, { kind: 'original', strength: 'general', status: 'reference', updatedAt: now })
      nextSenses.push(old)
      continue
    }
    const fields = {
      meaning, usage: clean(raw.usage, 300), origin: clean(raw.origin, 300),
      examples: editTextLines(raw.examples, 4, 160), avoidWhen: editTextLines(raw.avoidWhen, 4, 160),
    }
    if (!sid && !Object.values(fields).flat().some(Boolean)) continue
    if (!fields.meaning) return { ok: false, message: `第 ${i + 1} 个义项还没有填写「意思」。不想保留它的话，请点那只义项的「删除这个义项」。` }
    if (!old) { nextSenses.push(newEditSense('meme', fields, now)); continue }
    const changed = old.meaning !== fields.meaning || (old.usage || '') !== fields.usage || (old.origin || '') !== fields.origin ||
      !sameEditList(old.examples, fields.examples) || !sameEditList(old.avoidWhen, fields.avoidWhen)
    if (changed) {
      Object.assign(old, fields)
      stampOwnerEdit(old, now)
    }
    nextSenses.push(old)
  }
  if (!nextSenses.some((s) => s.kind !== 'original' && (s.status === 'owner-confirmed' || s.status === 'confirmed' || s.status === 'pending'))) {
    return { ok: false, message: '至少需要保留一条填写了「意思」的梗义/解释。如果整条都不要了，请取消编辑后用「删除整条」。' }
  }
  const hasActiveMeme = nextSenses.some((s) => s.kind !== 'original' && ACTIVE_SENSE.has(effectiveStatus(s)))
  const created = !entry
  if (created) {
    entry = {
      id: 'm_' + shortHash(compact(term) + ':' + randomUUID(), 10),
      term, aliases, category, status: 'active', senses: nextSenses, createdAt: now, updatedAt: now,
    }
    book.entries.push(entry)
  } else {
    entry.term = term
    entry.aliases = aliases
    entry.category = category
    entry.senses = nextSenses
    if (hasActiveMeme) entry.status = 'active'
    entry.updatedAt = now
  }
  book.updatedAt = now
  return {
    ok: true, created, entry,
    message: `已${created ? '新增' : '保存修改'}词条「${term}」：共 ${nextSenses.length} 个义项。新增或改动过的梗义已标记为「主人确认·最高优先」，没改的义项保持原状态。`,
  }
}

export function applyForget(book, { term, senseId = '' }) {
  const entry = findEntry(book, term)
  if (!entry) return { ok: false, message: `梗本里没有「${canon(term) || term}」。` }
  const now = new Date().toISOString()
  if (senseId) {
    const s = entry.senses.find((x) => x.id === senseId)
    if (!s) return { ok: false, message: `没找到义项编号 ${senseId}。` }
    s.status = 'forgotten'; s.updatedAt = now
    if (!entry.senses.some((x) => ACTIVE_SENSE.has(effectiveStatus(x)))) entry.status = 'forgotten'
    entry.updatedAt = now; book.updatedAt = now
    return { ok: true, message: `已经从梗本里忘掉「${entry.term}」的那一条解释；不会自动从旧视频里再把它学回来。` }
  }
  entry.status = 'forgotten'
  entry.senses.forEach((s) => { if (s.status !== 'superseded') s.status = 'forgotten'; s.updatedAt = now })
  entry.updatedAt = now; book.updatedAt = now
  return { ok: true, message: `已经把「${entry.term}」整个从梗本里忘掉；以后不会自动从旧视频里再学回来。` }
}

/**
 * 面板里的永久删除：把整条词条从 entries 中移除（不是只标成 forgotten）。
 * 调用方应在写入前自行备份；sources 记录保留，避免把看过的视频误当成没看过。
 */
export function deleteEntry(book, { id = '', term = '' } = {}) {
  const entries = Array.isArray(book?.entries) ? book.entries : []
  let index = -1
  if (id) index = entries.findIndex((e) => e && e.id === String(id))
  if (index < 0 && term) {
    const found = findEntry(book, term)
    if (found) index = entries.indexOf(found)
  }
  if (index < 0) return { ok: false, message: '梗本里找不到要删除的词条，可能已经被删掉了。' }
  const [removed] = entries.splice(index, 1)
  book.updatedAt = new Date().toISOString()
  return {
    ok: true, removed: { id: removed.id, term: removed.term },
    message: `已永久删除整条词条「${removed.term}」；以后不会再用到它，原文件已提前备份。`,
  }
}

export function sanitizeBook(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.entries)) return emptyBook()
  const b = { ...emptyBook(), ...raw }
  if (!b.sources || typeof b.sources !== 'object') b.sources = {}
  if (!b.stats || typeof b.stats !== 'object') b.stats = { learned: 0, failed: 0, empty: 0 }
  if (!b.scopes || typeof b.scopes !== 'object') b.scopes = { styles: {}, labels: {} }
  if (!b.scopes.styles || typeof b.scopes.styles !== 'object') b.scopes.styles = {}
  if (!b.scopes.labels || typeof b.scopes.labels !== 'object') b.scopes.labels = {}
  if (!Array.isArray(b.contributions)) b.contributions = []
  if (!b.packs || typeof b.packs !== 'object') b.packs = {}
  // 兼容手工写坏的情况：缺字段就补，不让整个梗本挂掉。
  for (const e of b.entries) {
    if (typeof e.scopeId !== 'string' || !e.scopeId.trim()) e.scopeId = PUBLIC_SCOPE
    if (!Array.isArray(e.aliases)) e.aliases = []
    if (!Array.isArray(e.senses)) e.senses = []
    for (const s of e.senses) {
      if (!Array.isArray(s.sources)) s.sources = []
      if (!Array.isArray(s.examples)) s.examples = []
      if (!Array.isArray(s.avoidWhen)) s.avoidWhen = []
      if (!s.status) s.status = s.kind === 'original' ? 'reference' : 'confirmed'
      else if (s.status === 'pending' && s.kind !== 'owner') s.status = 'confirmed'
    }
  }
  return b
}

export function targetFromText(text) {
  const raw = String(text || '').trim()
  if (!raw) return ''
  // 完整 URL
  const url = raw.match(/https?:\/\/[^\s<>'"）)】\]，。]+/i)
  if (url) return url[0].replace(/[.,;!?]+$/, '')
  // 裸 BV 号
  const bv = raw.match(/\b(BV[1-9A-HJ-NP-Za-km-z]{10})\b/)
  if (bv) return bv[1]
  // b23 裸短链
  const b23 = raw.match(/\b((?:b23\.tv|bili2233\.cn)\/[A-Za-z0-9]+)\b/i)
  if (b23) return 'https://' + b23[1]
  return raw
}

export function biliTargets(text) {
  const s = String(text || '')
  const out = []
  for (const m of s.matchAll(/https?:\/\/(?:[\w-]+\.)?(?:bilibili\.com\/video\/[A-Za-z0-9]+|b23\.tv\/[A-Za-z0-9]+|bili2233\.cn\/[A-Za-z0-9]+)/gi)) out.push(m[0])
  for (const m of s.matchAll(/(?<![A-Za-z0-9])(BV[1-9A-HJ-NP-Za-km-z]{10})(?![A-Za-z0-9])/g)) {
    if (!out.some((u) => u.includes(m[1]))) out.push('https://www.bilibili.com/video/' + m[1])
  }
  return [...new Set(out)]
}

export function canonicalishInput(target) {
  const t = String(target || '').trim()
  const bv = t.match(/(BV[1-9A-HJ-NP-Za-km-z]{10})/)
  if (bv) return 'https://www.bilibili.com/video/' + bv[1]
  return t.replace(/[?#].*$/, '').replace(/\/+$/, '')
}
