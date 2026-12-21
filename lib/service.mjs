import {
  addSourceRecord, canonicalishInput, findEntry, findLearnedSource, findMatches,
  injectionBlock, mergeExtraction, parseExtraction, renderEntry, searchEntries, shortHash, targetFromText, PUBLIC_SCOPE,
} from './core.mjs'
import { normalizeScopeId, scopedBook, statsScoped, teachScoped, forgetScoped } from './social.mjs'
import { fetchVideoSource } from './bilibili.mjs'
import { buildMaterial } from './extract.mjs'

function listOf(value) {
  if (Array.isArray(value)) return value.map((v) => String(v ?? '')).filter(Boolean)
  if (typeof value === 'string' && value.trim()) return value.split(/\r?\n/).map((v) => v.trim()).filter(Boolean)
  return []
}

function clampLimit(value, fallback = 5) {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(1, Math.min(10, Math.trunc(n))) : fallback
}

/**
 * Look up a word or a passage in the local book. Literal hits are preferred;
 * confirmed and owner-confirmed entries may also be offered as whole-word pinyin candidates.
 */
export function lookup(store, { text = '', limit, scopeId = PUBLIC_SCOPE } = {}) {
  const q = String(text ?? '').trim()
  if (!q) return { ok: false, found: false, count: 0, terms: [], text: '请提供要查的词、谐音写法或一句聊天内容。' }
  const max = clampLimit(limit)
  let book
  try { book = store.load() } catch (error) { return { ok: false, found: false, count: 0, terms: [], text: '读取梗本失败：' + String(error?.message || error) } }
  book = scopedBook(book, normalizeScopeId(scopeId) || PUBLIC_SCOPE)
  const hits = findMatches(book, q, { limit: max })
  if (hits.length) {
    return { ok: true, found: true, count: hits.length, terms: hits.map((h) => h.entry.term), text: injectionBlock(hits, 1800) }
  }
  const entries = searchEntries(book, q, max)
  if (entries.length) {
    return {
      ok: true, found: true, count: entries.length, terms: entries.map((e) => e.term),
      text: '【梗本检索结果】以下条目按词条、别名或释义匹配。多义项并存时先结合语境判断；涉及谐音、反讽或玩笑式骂人时，保留说话人的原意、对象和语气，不要照字面硬读，也不要擅自淡化或洗白。\n\n'
        + entries.map((e) => renderEntry(e, { detailed: true })).join('\n\n') + '\n【梗本结束】',
    }
  }
  return { ok: true, found: false, count: 0, terms: [], text: `梗本里暂时没有与「${q.slice(0, 60)}」匹配的词条。不要编造释义；可以请用户教你它的原意和用法。` }
}

export function teach(store, args = {}) {
  try {
    const result = teachScoped(store, {
      term: args.term,
      correction: args.meaning,
      aliases: listOf(args.aliases),
      category: args.category,
      originalMeaning: args.originalMeaning,
      usage: args.usage,
      avoidWhen: listOf(args.avoidWhen),
      examples: listOf(args.examples),
    }, { scopeId: args.scopeId, scopeLabel: args.scopeLabel })
    if (!result.ok) return { ok: false, text: result.message }
    return { ok: true, created: Boolean(result.created), localized: Boolean(result.localized), term: result.entry.term, text: result.message }
  } catch (error) {
    const reading = String(error?.message || error).includes('读取梗本失败')
    return { ok: false, text: (reading ? '读取梗本失败：' : '写入梗本失败：') + String(error?.message || error) }
  }
}

export function forget(store, { term = '', senseId = '', scopeId = PUBLIC_SCOPE } = {}) {
  try {
    const result = forgetScoped(store, { term, senseId }, { scopeId })
    if (!result.ok) return { ok: false, text: result.message }
    return { ok: true, localized: Boolean(result.localized), text: result.message }
  } catch (error) {
    return { ok: false, text: '保存梗本失败：' + String(error?.message || error) }
  }
}

export function stats(store, { scopeId = PUBLIC_SCOPE } = {}) {
  let book
  try { book = store.load() } catch (error) { return { ok: false, text: '读取梗本失败：' + String(error?.message || error) } }
  const scope = normalizeScopeId(scopeId) || PUBLIC_SCOPE
  const s = statsScoped(book, scope)
  return {
    ok: true,
    stats: s,
    dataFile: store.file,
    text: `梗本统计${scope === PUBLIC_SCOPE ? '（公共层）' : '（当前作用域＋公共层）'}：有效词条 ${s.entries} 条，其中自动已确认 ${s.confirmed} 个义项、主人确认 ${s.owner} 个、字面本义 ${s.originalSenses} 个，另有已遗忘词条 ${s.forgotten} 条。\n本地文件：${store.file}`,
  }
}

export function hasEntry(store, term, scopeId = PUBLIC_SCOPE) {
  return Boolean(findEntry(scopedBook(store.load(), normalizeScopeId(scopeId) || PUBLIC_SCOPE), term))
}

function describeLearnError(error) {
  return String(error?.message || error)
}

/**
 * Learn from one Bilibili video's metadata/subtitles, or from a supplied
 * transcript. Network/model work happens on local variables; the store is
 * written only after parsing and merging produced at least one real change.
 */
export async function learn(store, args = {}, {
  fetchImpl = globalThis.fetch, extract, cookie = '', maxTranscriptChars = 16000,
  now = () => new Date(), signal,
} = {}) {
  const rawUrl = String(args.url ?? '').trim()
  const suppliedTranscript = String(args.transcript ?? '').trim()
  const suppliedTitle = String(args.title ?? '').trim()
  const force = args.force === true
  if (!rawUrl && !suppliedTranscript) return { ok: false, text: '请提供 B 站视频链接/分享文本/BV号，或直接粘贴视频字幕、逐字稿再学习。' }
  if (suppliedTranscript.length > 600000) return { ok: false, text: '逐字稿太长了（上限 60 万字符）。请只保留需要学习的那段视频内容。' }
  if (!suppliedTranscript && !rawUrl) return { ok: false, text: '只有标题无法可靠提炼；请提供视频链接或字幕/逐字稿。' }

  let video = null
  const warnings = []
  if (rawUrl) {
    try {
      video = await fetchVideoSource(rawUrl, { fetchImpl, cookie, signal })
    } catch (error) {
      if (!suppliedTranscript) return { ok: false, text: '读取视频资料失败：' + describeLearnError(error) + ' 本次没有写入梗本。也可以直接把字幕/逐字稿粘贴给我学习。' }
      warnings.push('视频资料未读取（' + describeLearnError(error) + '），本次只用你提供的逐字稿。')
    }
  }
  const transcriptText = suppliedTranscript || video?.transcript?.text || ''
  const title = suppliedTitle.slice(0, 240) || video?.title || ''
  const url = video?.url || (rawUrl ? canonicalishInput(targetFromText(rawUrl)) : '')
  const sourceKey = url
    ? 'video:' + shortHash(canonicalishInput(url), 16)
    : 'text:' + shortHash(String(transcriptText).replace(/\s+/g, ' ').trim(), 16)
  const sourceTitle = title || (url ? 'B站视频' : '粘贴的字幕/逐字稿')

  let book
  try { book = store.load() } catch (error) { return { ok: false, text: '读取梗本失败：' + describeLearnError(error) } }
  const aliases = [sourceKey, url, rawUrl, video?.bvid || ''].filter(Boolean)
  const already = findLearnedSource(book, aliases)
  if (already && !force) {
    return {
      ok: true, skipped: true, learned: 0, terms: [], text: `这个视频已经学过（${already.title || sourceTitle}）。默认不重复花费模型调用；如果内容有更新，请加 force 重新提炼，或直接把新字幕作为 transcript 再学。`,
    }
  }
  if (typeof extract !== 'function') return { ok: false, text: '当前 DSH 环境没有可用的模型提炼能力，本次没有写入梗本。' }

  const source = {
    title: sourceTitle, author: video?.author || '', url, duration: video?.duration || 0,
    description: video?.description || '', tags: video?.tags || [],
    transcript: transcriptText ? { text: transcriptText, source: suppliedTranscript ? 'user-transcript' : video?.transcript?.source || 'transcript', language: suppliedTranscript ? '' : video?.transcript?.language || '' } : null,
  }
  const built = buildMaterial(source, { maxTranscriptChars: Math.max(1000, Math.min(60000, Number(maxTranscriptChars) || 16000)) })
  let raw = ''
  let parsed
  let lastParseError = null
  let truncated = false
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // A length-truncated attempt is retried with a smaller, stricter answer
      // contract; ordinary malformed output keeps the original one retry.
      raw = await extract(built.text, { compact: attempt > 0 && truncated, attempt })
    } catch (error) {
      if (error?.code === 'MEME_OUTPUT_TRUNCATED') {
        truncated = true
        lastParseError = error
        continue
      }
      return { ok: false, text: '模型提炼失败：' + describeLearnError(error) + ' 本次没有写入梗本。' }
    }
    try {
      parsed = parseExtraction(raw)
      lastParseError = null
      break
    } catch (error) {
      lastParseError = error
      if (error?.code === 'MEME_OUTPUT_TRUNCATED') truncated = true
    }
  }
  if (lastParseError) return { ok: false, text: '模型返回的内容被截断或不是合法的梗本 JSON，已重试一次仍未采用；本次没有写入梗本。' }

  const extractedAt = now().toISOString()
  const result = mergeExtraction(book, parsed, {
    id: sourceKey, kind: 'video', title: sourceTitle, url, learnedAt: extractedAt,
  })
  const changed = result.addedSenses + result.updatedSenses > 0
  if (!changed) {
    const terms = (parsed.memes || []).map((x) => x?.term).filter(Boolean)
    const none = !terms.length
    return {
      ok: true, learned: 0, added: 0, updated: 0, ignored: result.ignored, terms: [],
      warnings: [...(video?.warnings || []), ...warnings],
      text: none
        ? '这次没有提炼出足够可靠、能在视频材料里找到依据的梗或黑话，因此没有写入梗本。' + (transcriptText ? '' : '（没有取得字幕/逐字稿；可在插件配置中提供 B 站 Cookie 或直接粘贴 transcript 再试。）')
        : '提炼出的解释已在梗本中，但没有新增或更新内容（可能已被主人纠正、遗忘或已记录）。本次没有改写梗本。',
    }
  }
  const terms = result.touched.map((e) => e.term)
  addSourceRecord(book, sourceKey, {
    kind: 'video', title: sourceTitle, url, author: source.author, learnedAt: extractedAt, terms,
    material: transcriptText ? (suppliedTranscript ? 'user-transcript' : video?.transcript?.source || 'transcript') : 'metadata-only',
  })
  book.stats = { ...(book.stats || {}), learned: Number(book.stats?.learned || 0) + 1 }
  try { store.save(book) } catch (error) { return { ok: false, text: '保存梗本失败：' + describeLearnError(error) } }
  const warningsAll = [...(video?.warnings || []), ...warnings]
  const lines = [
    `从《${sourceTitle}》${transcriptText ? '学习完成' : '的标题/简介中学习完成'}：`,
    `涉及 ${result.touched.length} 个词条，新增 ${result.addedEntries.length} 个词条；新增义项 ${result.addedSenses}，更新义项 ${result.updatedSenses}，忽略旧解释 ${result.ignored} 条。`,
    '词条：' + terms.join('、'),
    '自动学到的解释按「已确认」保存并保留来源；之后你可以用管理页检查、纠正，或让梗本忘掉不准确的内容。',
  ]
  if (warningsAll.length) lines.push('提示：' + warningsAll.slice(0, 3).join('；'))
  return { ok: true, learned: result.touched.length, added: result.addedSenses, updated: result.updatedSenses, ignored: result.ignored, terms, source: sourceKey, warnings: warningsAll, text: lines.join('\n') }
}
