import { applyForget, applyTeaching, findEntry, findMatches, injectionBlock, renderEntry, searchEntries, statsOf } from './core.mjs'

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
 * owner-confirmed entries may also be offered as whole-word pinyin candidates.
 */
export function lookup(store, { text = '', limit } = {}) {
  const q = String(text ?? '').trim()
  if (!q) return { ok: false, found: false, count: 0, terms: [], text: '请提供要查的词、谐音写法或一句聊天内容。' }
  const max = clampLimit(limit)
  let book
  try { book = store.load() } catch (error) { return { ok: false, found: false, count: 0, terms: [], text: '读取梗本失败：' + String(error?.message || error) } }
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
  let book
  try { book = store.load() } catch (error) { return { ok: false, text: '读取梗本失败：' + String(error?.message || error) } }
  const result = applyTeaching(book, {
    term: args.term,
    correction: args.meaning,
    aliases: listOf(args.aliases),
    category: args.category,
    originalMeaning: args.originalMeaning,
    usage: args.usage,
    avoidWhen: listOf(args.avoidWhen),
    examples: listOf(args.examples),
  })
  if (!result.ok) return { ok: false, text: result.message }
  try { store.save(book) } catch (error) { return { ok: false, text: '保存梗本失败：' + String(error?.message || error) } }
  return { ok: true, created: Boolean(result.created), term: result.entry.term, text: result.message }
}

export function forget(store, { term = '', senseId = '' } = {}) {
  let book
  try { book = store.load() } catch (error) { return { ok: false, text: '读取梗本失败：' + String(error?.message || error) } }
  const result = applyForget(book, { term, senseId })
  if (!result.ok) return { ok: false, text: result.message }
  try { store.save(book) } catch (error) { return { ok: false, text: '保存梗本失败：' + String(error?.message || error) } }
  return { ok: true, text: result.message }
}

export function stats(store) {
  let book
  try { book = store.load() } catch (error) { return { ok: false, text: '读取梗本失败：' + String(error?.message || error) } }
  const s = statsOf(book)
  return {
    ok: true,
    stats: s,
    dataFile: store.file,
    text: `梗本统计：有效词条 ${s.entries} 条，其中待确认 ${s.pending} 个义项、多源确认 ${s.confirmed} 个、纠正确认 ${s.owner} 个、字面本义 ${s.originalSenses} 个，另有已遗忘词条 ${s.forgotten} 条。\n本地文件：${store.file}`,
  }
}

export function hasEntry(store, term) {
  return Boolean(findEntry(store.load(), term))
}
