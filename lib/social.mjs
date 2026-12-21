import { randomUUID } from 'node:crypto'
import {
  PUBLIC_SCOPE, STYLE_PRESETS, ACTIVE_SENSE, compact, shortHash, findEntry, statsOf, normalizeStyle,
  findMatches, buildAutoInjection, applyTeaching, applyForget, saveEntryEdit, deleteEntry,
} from './core.mjs'

const STYLE_KEYS = new Set(Object.keys(STYLE_PRESETS))
const SUBMITTER_PLATFORMS = new Set(['qq', 'dsh', 'local'])
const MAX_PACK_ENTRIES = 20000
const MAX_PENDING_PER_USER = 3

function cleanText(value, max = 300) {
  if (value === null || value === undefined) return ''
  return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').trim().slice(0, max)
}

function cleanLine(value, max = 160) {
  return cleanText(value, max).replace(/\s+/g, ' ').trim()
}

function cleanList(value, maxItems = 4, maxLen = 160) {
  const arr = Array.isArray(value) ? value : (typeof value === 'string' ? value.split(/[\n；;]+/) : [])
  const out = []
  const seen = new Set()
  for (const item of arr) {
    const s = cleanLine(item, maxLen)
    const k = compact(s)
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(s)
    if (out.length >= maxItems) break
  }
  return out
}

function nowIso() { return new Date().toISOString() }
function clone(value) { return structuredClone(value) }
function entryScope(entry) { return typeof entry?.scopeId === 'string' && entry.scopeId.trim() ? entry.scopeId.trim() : PUBLIC_SCOPE }
function isPublic(entry) { return entryScope(entry) === PUBLIC_SCOPE }
function entryNames(entry) { return [entry?.term, ...(entry?.aliases || [])].map(compact).filter(Boolean) }

function validTerm(value, max = 24) {
  const s = cleanLine(value, max)
  return s && compact(s) && !/[|｜]/.test(s) ? s : ''
}

export function normalizeScopeId(value) {
  const s = String(value ?? '').trim()
  if (!s || s === PUBLIC_SCOPE) return PUBLIC_SCOPE
  if (/^qq:(group|private):[A-Za-z0-9_@.\-]{1,100}$/.test(s)) return s
  if (/^dsh:(workspace|session):[a-z0-9]{6,32}$/.test(s)) return s
  return ''
}

export function qqScopeId(chat = {}) {
  const kind = String(chat?.kind || chat?.messageType || chat?.type || '').toLowerCase()
  if (kind === 'group' || kind === 'discuss') {
    const raw = String(chat.groupId || chat.chatId || chat.id || '').replace(/^group:/, '').trim()
    return raw ? (normalizeScopeId('qq:group:' + raw) || PUBLIC_SCOPE) : PUBLIC_SCOPE
  }
  if (kind === 'private' || kind === 'friend') {
    const raw = String(chat.userId || chat.chatId || chat.id || '').replace(/^private:/, '').trim()
    return raw ? (normalizeScopeId('qq:private:' + raw) || PUBLIC_SCOPE) : PUBLIC_SCOPE
  }
  return PUBLIC_SCOPE
}

function workspaceScopeFromCwd(cwd) {
  const norm = String(cwd || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  if (!norm) return ''
  return 'dsh:workspace:' + shortHash(norm, 16)
}

/** 从 DSH 运行时给的上下文里尽量拿会话与工作区；拿不到的字段留空，不猜。 */
export function dshScopesFromContext(info = {}) {
  const session = info?.session || info?.agent?.session || info?.context?.session || null
  const cwdCandidates = [
    info?.cwd, info?.workspaceRoot, info?.workspaceDir, info?.projectDir,
    session?.cwd, session?.workspaceRoot, session?.workspaceDir, session?.meta?.cwd, session?.header?.cwd,
    info?.agent?.cwd, info?.context?.cwd, info?.workspace?.cwd,
  ]
  const cwd = cwdCandidates.find((x) => typeof x === 'string' && x.trim()) || ''
  const sessionIds = [info?.sessionId, session?.id, session?.sessionId, info?.agent?.sessionId, info?.context?.sessionId]
  const sessionId = sessionIds.find((x) => typeof x === 'string' && x.trim()) || ''
  const workspace = workspaceScopeFromCwd(cwd)
  const sessionScope = sessionId ? 'dsh:session:' + shortHash(sessionId.trim(), 16) : ''
  const labels = {}
  if (workspace) labels[workspace] = cleanLine(cwd.replace(/\\/g, '/').split('/').filter(Boolean).pop() || cwd, 60) + ' · 工作区'
  if (sessionScope) labels[sessionScope] = '当前会话'
  return { workspace, session: sessionScope, cwd, labels }
}

export function getGlobalStyle(book) {
  const raw = book?.scopes?.styles?.[PUBLIC_SCOPE]
  return STYLE_KEYS.has(raw) ? raw : 'balanced'
}

export function styleOverride(book, scopeId) {
  const id = normalizeScopeId(scopeId)
  if (!id || id === PUBLIC_SCOPE) return ''
  const raw = book?.scopes?.styles?.[id]
  return STYLE_KEYS.has(raw) ? raw : ''
}

/** 优先级按 candidates 从前到后（例如 DSH：会话覆盖 > 工作区覆盖 > 全局）。 */
export function styleForScopes(book, candidates = []) {
  for (const id of candidates) {
    const own = styleOverride(book, id)
    if (own) return own
  }
  return getGlobalStyle(book)
}

export function getStyle(book, scopeId = PUBLIC_SCOPE) {
  return styleForScopes(book, [normalizeScopeId(scopeId) || PUBLIC_SCOPE])
}

export function setStyle(store, { scopeId = PUBLIC_SCOPE, style = '', label = '' } = {}) {
  const key = String(style || '').trim().toLowerCase()
  if (!STYLE_KEYS.has(key)) return { ok: false, message: '回复风格只能是：接梗优先(balanced)、玩梗优先(playful)、少用梗(minimal)。' }
  const id = normalizeScopeId(scopeId)
  if (!id) return { ok: false, message: '作用域格式不对；只支持全局、当前 QQ 群/私聊或当前 DSH 工作区/会话。' }
  const raw = store.load()
  raw.scopes.styles[id] = key
  if (id !== PUBLIC_SCOPE && cleanLine(label, 80)) raw.scopes.labels[id] = cleanLine(label, 80)
  return { ok: true, style: key, scopeId: id, label: STYLE_PRESETS[key].label, message: `已把${id === PUBLIC_SCOPE ? '全局' : '当前作用域'}的回复风格设为「${STYLE_PRESETS[key].label}」。` }
}

/** 风格设置实际落盘的包装，便于测试与 RPC 共用。 */
export function saveScopeStyle(store, payload = {}) {
  const raw = store.load()
  const res = setStyle({ load: () => raw, save: () => {} }, payload)
  if (res.ok) { raw.updatedAt = nowIso(); store.save(raw) }
  return res
}

export function clearScopeStyle(store, { scopeId = PUBLIC_SCOPE } = {}) {
  const id = normalizeScopeId(scopeId)
  if (!id) return { ok: false, message: '作用域格式不对。' }
  const raw = store.load()
  if (id === PUBLIC_SCOPE) raw.scopes.styles[PUBLIC_SCOPE] = 'balanced'
  else delete raw.scopes.styles[id]
  raw.updatedAt = nowIso()
  store.save(raw)
  return { ok: true, scopeId: id, style: id === PUBLIC_SCOPE ? 'balanced' : getGlobalStyle(raw), message: id === PUBLIC_SCOPE ? '已把全局回复风格恢复为默认「接梗优先」。' : '已清除当前作用域的单独风格，跟随全局默认。' }
}

export function effectiveEntries(raw, scopeId = PUBLIC_SCOPE) {
  const all = Array.isArray(raw?.entries) ? raw.entries : []
  const scope = normalizeScopeId(scopeId) || PUBLIC_SCOPE
  const publicEntries = all.filter(isPublic)
  if (scope === PUBLIC_SCOPE) return publicEntries
  const locals = all.filter((e) => entryScope(e) === scope)
  const shadowed = new Set(locals.flatMap(entryNames))
  return [...locals, ...publicEntries.filter((e) => !entryNames(e).some((n) => shadowed.has(n)))]
}

/** 给查询/统计用的只读视图；绝不拿它直接 store.save。 */
export function scopedBook(raw, scopeId = PUBLIC_SCOPE) {
  return { ...raw, entries: effectiveEntries(raw, scopeId) }
}

export function listScopes(raw) {
  const map = new Map()
  const add = (id, kind) => {
    const scopeId = normalizeScopeId(id)
    if (!scopeId) return null
    if (!map.has(scopeId)) map.set(scopeId, { id: scopeId, kind: kind || (scopeId === PUBLIC_SCOPE ? 'global' : scopeId.startsWith('qq:group:') ? 'qq-group' : scopeId.startsWith('qq:private:') ? 'qq-private' : scopeId.startsWith('dsh:workspace:') ? 'dsh-workspace' : 'dsh-session'), label: raw?.scopes?.labels?.[scopeId] || '', hasOverride: false })
    return map.get(scopeId)
  }
  add(PUBLIC_SCOPE, 'global')
  for (const e of raw?.entries || []) add(entryScope(e))
  for (const id of Object.keys(raw?.scopes?.styles || {})) add(id)
  for (const id of Object.keys(raw?.scopes?.labels || {})) add(id)
  for (const c of raw?.contributions || []) add(c.scopeId)
  for (const item of map.values()) {
    item.override = item.id === PUBLIC_SCOPE ? '' : (styleOverride(raw, item.id) || '')
    item.style = item.id === PUBLIC_SCOPE ? getGlobalStyle(raw) : (item.override || getGlobalStyle(raw))
    item.styled = item.id === PUBLIC_SCOPE ? true : Boolean(item.override)
    item.entries = item.id === PUBLIC_SCOPE ? (raw?.entries || []).filter(isPublic).length : (raw?.entries || []).filter((e) => entryScope(e) === item.id).length
    item.label = item.label || (item.id === PUBLIC_SCOPE ? '全局公共' : item.id)
  }
  return [...map.values()].sort((a, b) => (a.id === PUBLIC_SCOPE ? -1 : b.id === PUBLIC_SCOPE ? 1 : a.id.localeCompare(b.id)))
}

function mutationView(raw, scope) {
  const all = raw.entries || []
  const locals = all.filter((e) => entryScope(e) === scope)
  const localNames = new Set(locals.flatMap(entryNames))
  const publicVisible = all.filter((e) => isPublic(e) && !entryNames(e).some((n) => localNames.has(n)))
  const pairs = [...locals, ...publicVisible].map((src) => ({ src, scope: entryScope(src), entry: clone(src) }))
  return { view: { ...raw, entries: pairs.map((p) => p.entry), contributions: clone(raw.contributions || []), packs: clone(raw.packs || {}) }, origins: new Map(pairs.map((p) => [p.entry, p.scope])) }
}

function replaceEntry(raw, ref, next) {
  const idx = raw.entries.findIndex((e) => e === ref || (e.id === ref.id && entryScope(e) === entryScope(ref)))
  if (idx >= 0) raw.entries[idx] = next
  else raw.entries.push(next)
}

function commitGlobal(raw, view) {
  raw.entries = [...raw.entries.filter((e) => !isPublic(e)), ...view.entries.map((e) => { if (!e.scopeId) e.scopeId = PUBLIC_SCOPE; return e })]
  raw.updatedAt = view.updatedAt || nowIso()
}

export function teachScoped(store, args = {}, { scopeId = PUBLIC_SCOPE, scopeLabel = '' } = {}) {
  const scope = normalizeScopeId(scopeId)
  if (!scope) return { ok: false, message: '作用域格式不对。' }
  const raw = store.load()
  if (scopeLabel && scope !== PUBLIC_SCOPE) raw.scopes.labels[scope] = raw.scopes.labels[scope] || cleanLine(scopeLabel, 80)
  if (scope === PUBLIC_SCOPE) {
    const view = { ...raw, entries: raw.entries.filter(isPublic).map(clone) }
    const res = applyTeaching(view, args)
    if (!res.ok) return res
    commitGlobal(raw, view)
    store.save(raw)
    return res
  }
  const { view, origins } = mutationView(raw, scope)
  const res = applyTeaching(view, args)
  if (!res.ok) return res
  const entry = res.entry
  const origin = origins.get(entry)
  if (origin === PUBLIC_SCOPE) {
    entry.id = 'm_' + shortHash(compact(entry.term) + ':' + randomUUID(), 10)
    entry.scopeId = scope
    entry.locallyOverrides = true
    entry.updatedAt = nowIso()
    raw.entries.push(entry)
  } else if (origin === scope) {
    raw.entries[raw.entries.findIndex((e) => e.id === entry.id && entryScope(e) === scope)] = entry
  } else {
    entry.scopeId = scope
    raw.entries.push(entry)
  }
  raw.updatedAt = view.updatedAt || nowIso()
  store.save(raw)
  return { ...res, created: origin === PUBLIC_SCOPE || res.created, localized: origin === PUBLIC_SCOPE }
}

export function saveEntryScoped(store, payload = {}) {
  const raw = store.load()
  const id = typeof payload.id === 'string' ? payload.id.trim() : ''
  let scope = id ? entryScope(raw.entries.find((e) => e.id === id)) : normalizeScopeId(payload.scopeId || PUBLIC_SCOPE)
  if (!scope) return { ok: false, message: '作用域格式不对。' }
  if (id && !raw.entries.some((e) => e.id === id)) return { ok: false, message: '要编辑的词条已经不存在了，可能刚被删掉。请刷新列表。' }
  let view
  if (scope === PUBLIC_SCOPE) {
    view = { ...raw, entries: raw.entries.filter(isPublic).map(clone) }
  } else {
    view = mutationView(raw, scope).view
  }
  const target = id ? view.entries.find((e) => e.id === id) : null
  const src = id ? raw.entries.find((e) => e.id === id) : null
  const res = saveEntryEdit(view, payload)
  if (!res.ok) return res
  const entry = res.entry
  if (scope === PUBLIC_SCOPE) {
    if (src && entry.id === src.id) {
      entry.scopeId = PUBLIC_SCOPE
      if (src.packId) entry.locallyEdited = true
      raw.entries[raw.entries.findIndex((e) => e.id === src.id && isPublic(e))] = entry
    } else {
      // saveEntryEdit 已经把新词条放进 view.entries；这里只负责把它并回真实库，不能再 push 一次。
      entry.scopeId = PUBLIC_SCOPE
      raw.entries = [...raw.entries.filter((e) => !isPublic(e)), ...view.entries]
    }
    raw.updatedAt = view.updatedAt || nowIso()
  } else if (src) {
    if (entryScope(src) === scope) {
      entry.scopeId = scope
      raw.entries[raw.entries.findIndex((e) => e.id === src.id && entryScope(e) === scope)] = entry
    } else {
      // 在某个群/工作区里编辑公共词条 = 为当前作用域建立本地覆盖，公共原条目保持不动。
      entry.id = 'm_' + shortHash(compact(entry.term) + ':' + randomUUID(), 10)
      entry.scopeId = scope
      entry.locallyOverrides = true
      entry.createdAt = src.createdAt || entry.createdAt
      raw.entries.push(entry)
      res.created = true
      res.localized = true
    }
    raw.updatedAt = view.updatedAt || nowIso()
  } else {
    entry.scopeId = scope
    raw.entries.push(entry)
    raw.updatedAt = view.updatedAt || nowIso()
  }
  store.save(raw)
  return res
}

export function forgetScoped(store, args = {}, { scopeId = PUBLIC_SCOPE } = {}) {
  const scope = normalizeScopeId(scopeId)
  if (!scope) return { ok: false, message: '作用域格式不对。' }
  const raw = store.load()
  if (scope === PUBLIC_SCOPE) {
    const view = { ...raw, entries: raw.entries.filter(isPublic).map(clone) }
    const res = applyForget(view, args)
    if (!res.ok) return res
    commitGlobal(raw, view)
    store.save(raw)
    return res
  }
  const { view, origins } = mutationView(raw, scope)
  const target = findEntry(view, args.term)
  const res = applyForget(view, args)
  if (!res.ok) return res
  const origin = origins.get(target)
  if (origin === PUBLIC_SCOPE) {
    target.id = 'm_' + shortHash(compact(target.term) + ':' + randomUUID(), 10)
    target.scopeId = scope
    target.locallyOverrides = true
    target.updatedAt = nowIso()
    raw.entries.push(target)
  } else if (origin === scope) {
    raw.entries[raw.entries.findIndex((e) => e.id === target.id && entryScope(e) === scope)] = target
  }
  raw.updatedAt = view.updatedAt || nowIso()
  store.save(raw)
  return { ...res, localized: origin === PUBLIC_SCOPE }
}

export function lookupBook(raw, { text = '', limit = 5, scopeId = PUBLIC_SCOPE } = {}) {
  const book = scopedBook(raw, normalizeScopeId(scopeId) || PUBLIC_SCOPE)
  return { book, hits: findMatches(book, text, { limit }), fallback: findMatches(book, text, { limit }).length ? [] : book }
}

export function statsScoped(raw, scopeId = PUBLIC_SCOPE) {
  return statsOf(scopedBook(raw, scopeId))
}

export function autoInjectionFor(store, text, { scopeId = PUBLIC_SCOPE, styleScopes = [], style = '', topK = 2, maxChars = 1200 } = {}) {
  const raw = store.load()
  const scope = normalizeScopeId(scopeId) || PUBLIC_SCOPE
  const book = scopedBook(raw, scope)
  const resolvedStyle = STYLE_KEYS.has(style) ? style : styleForScopes(raw, [...styleScopes, scope])
  return buildAutoInjection(book, text, { topK, maxChars, style: resolvedStyle })
}

function normalizeSubmitter(input = {}) {
  const platform = SUBMITTER_PLATFORMS.has(input.platform) ? input.platform : 'local'
  return {
    platform,
    id: cleanLine(input.id || input.userId || 'local', 80) || 'local',
    name: cleanLine(input.name || input.nickname || '匿名群友', 40) || '匿名群友',
  }
}

export function submitContribution(store, payload = {}) {
  const raw = store.load()
  const term = validTerm(payload.term)
  if (!term) return { ok: false, message: '要补哪个词？词条名需要 1~24 个字，不能只有标点。' }
  const scopeId = normalizeScopeId(payload.scopeId || PUBLIC_SCOPE)
  if (!scopeId) return { ok: false, message: '投稿来源作用域格式不对。' }
  const meaning = cleanText(payload.meaning, 600)
  const usage = cleanText(payload.usage, 300)
  const origin = cleanText(payload.origin, 300)
  const note = cleanText(payload.note, 200)
  const examples = cleanList(payload.examples, 4, 160)
  const aliases = cleanList(payload.aliases, 6, 24)
  const category = cleanLine(payload.category, 24)
  if (!meaning && !usage && !origin && !note && !examples.length && !aliases.length) return { ok: false, message: '补充内容不能为空：写点解释、出处、用法或例子都可以。' }
  const submitter = normalizeSubmitter(payload.submitter || {})
  const pending = (raw.contributions || []).filter((c) => c.status === 'pending' && c.submitter?.platform === submitter.platform && c.submitter?.id === submitter.id)
  if (pending.length >= MAX_PENDING_PER_USER) return { ok: false, message: `你已经有 ${pending.length} 条投稿在等审核，先等主人处理完再补吧。` }
  const dup = pending.find((c) => compact(c.term) === compact(term) && c.scopeId === scopeId && compact(c.meaning) === compact(meaning) && compact(c.origin) === compact(origin) && compact(c.note) === compact(note) && compact((c.examples || []).join('')) === compact(examples.join('')))
  if (dup) return { ok: false, duplicate: true, message: '这条补充已经在待审核里了，不用重复提交。' }
  const existing = findEntry(scopedBook(raw, scopeId), term)
  let kind = ['correction', 'addition', 'supplement'].includes(payload.kind) ? payload.kind : ''
  if (!kind) kind = meaning ? (existing ? 'correction' : 'addition') : 'supplement'
  if ((kind === 'correction' || kind === 'addition') && !meaning) return { ok: false, message: '纠错或推荐新词需要填写解释（意思）。只补充出处/用法/例子可以不用。' }
  const now = nowIso()
  const contribution = {
    id: 'c_' + shortHash(compact(term) + ':' + randomUUID(), 10), kind, term, meaning, usage, origin, examples, aliases, category, note,
    targetSenseId: cleanLine(payload.targetSenseId, 30), scopeId, submitter, status: 'pending', createdAt: now, updatedAt: now,
  }
  if (payload.scopeLabel && scopeId !== PUBLIC_SCOPE) raw.scopes.labels[scopeId] = raw.scopes.labels[scopeId] || cleanLine(payload.scopeLabel, 80)
  raw.contributions.push(contribution)
  if (raw.contributions.length > 500) raw.contributions = raw.contributions.slice(-500)
  raw.updatedAt = now
  store.save(raw)
  return { ok: true, contribution, message: `已收到你对「${term}」的投稿，先放进待审核区；主人审核通过后才会并入正式梗本，不会直接改现有解释。` }
}

function senseState(sense) {
  if (!sense) return ''
  if (sense.status === 'owner-confirmed' || (sense.kind === 'owner' && sense.status !== 'superseded' && sense.status !== 'forgotten')) return 'owner-confirmed'
  return sense.status || ''
}

function validAliasName(raw, term) {
  const s = validTerm(raw, 24)
  return s && compact(s) !== compact(term) ? s : ''
}

function appendMergeAliases(view, entry, rawAliases, term) {
  let count = 0
  for (const raw of rawAliases || []) {
    const alias = validAliasName(raw, term)
    if (!alias) continue
    if ((entry.aliases || []).some((x) => compact(x) === compact(alias))) continue
    const other = view.entries.find((e) => e !== entry && [e.term, ...(e.aliases || [])].some((x) => compact(x) === compact(alias)))
    if (other) continue
    entry.aliases = [...(entry.aliases || []), alias]
    count++
  }
  return count
}

export function reviewContribution(store, { id = '', action = 'approve', edits = {}, note = '' } = {}) {
  const raw = store.load()
  const c = (raw.contributions || []).find((x) => x.id === id)
  if (!c) return { ok: false, message: '找不到这条投稿，可能记录已经被清理。' }
  if (c.status !== 'pending') return { ok: false, message: '这条投稿已经处理过了。' }
  const now = nowIso()
  const reviewNote = cleanLine(note, 200)
  if (action === 'reject') {
    c.status = 'rejected'; c.reviewedAt = now; c.reviewNote = reviewNote; c.updatedAt = now
    raw.updatedAt = now
    store.save(raw)
    return { ok: true, status: 'rejected', contribution: c, message: `已驳回「${c.term}」的投稿，正式梗本没有被改动。` }
  }
  if (action !== 'approve') return { ok: false, message: '审核动作只能是 approve 或 reject。' }
  const e = edits && typeof edits === 'object' ? edits : {}
  const term = validTerm(e.term ?? c.term)
  if (!term) return { ok: false, message: '词条名无效，无法合并。' }
  const meaning = cleanText(e.meaning ?? c.meaning, 600)
  const usage = cleanText(e.usage ?? c.usage, 300)
  const origin = cleanText(e.origin ?? c.origin, 300)
  const examples = cleanList(e.examples ?? c.examples, 4, 160)
  const aliases = cleanList(e.aliases ?? c.aliases, 6, 24)
  const category = cleanLine(e.category ?? c.category, 24)
  const scope = normalizeScopeId(c.scopeId) || PUBLIC_SCOPE
  const { view, origins } = mutationView(raw, scope)
  const existing = findEntry(view, term)
  const applied = []
  let entry = existing
  let mergedSenseId = ''
  let mergedAs = ''
  if (meaning) {
    if (existing && (existing.senses || []).some((s) => ['owner-confirmed', 'confirmed', 'pending'].includes(senseState(s)) && compact(s.meaning) === compact(meaning))) {
      return { ok: false, message: '梗本里已经有相同解释了，这次没有合并。' }
    }
    if (existing && (existing.senses || []).some((s) => senseState(s) === 'owner-confirmed')) {
      return { ok: false, message: '这个词条已有主人确认的解释，群友纠错不能直接覆盖；请驳回，或由主人手动编辑主人确认的义项。' }
    }
    if (existing && (c.kind === 'correction' || c.kind === 'addition')) {
      for (const s of existing.senses || []) {
        if (['pending', 'confirmed'].includes(senseState(s)) && s.kind !== 'original') { s.status = 'superseded'; s.supersededAt = now; s.updatedAt = now }
      }
    }
    const newSense = {
      id: 's_' + randomUUID().slice(0, 8), kind: 'meme', meaning, usage, origin, examples, avoidWhen: [], strength: 'contextual', status: 'confirmed',
      sources: [{ id: 'contribution:' + c.id, kind: 'contribution', title: '群友投稿·主人审核通过', learnedAt: now, evidence: [meaning] }], createdAt: now, updatedAt: now,
    }
    if (existing) {
      existing.senses = existing.senses || []
      existing.senses.push(newSense)
      existing.status = 'active'
      existing.updatedAt = now
      mergedSenseId = newSense.id; mergedAs = 'sense'
    } else {
      const safeAliases = aliases.filter((a) => validAliasName(a, term) && !view.entries.some((x) => entryNames(x).includes(compact(a))))
      entry = {
        id: 'm_' + shortHash(compact(term) + ':' + randomUUID(), 10), term, aliases: [...new Map(safeAliases.map((a) => [compact(a), a])).values()], category: category || '群友投稿',
        status: 'active', senses: [newSense], createdAt: now, updatedAt: now,
      }
      view.entries.push(entry)
      mergedSenseId = newSense.id; mergedAs = 'entry'; applied.push('新建词条')
    }
    if (usage) applied.push('用法')
    if (origin) applied.push('出处')
    if (examples.length) applied.push('例子')
  } else {
    if (!existing) return { ok: false, message: '梗本里还没有这个词条，只有出处/用法/例子没法单独入库；请补一句它是什么意思，或编辑后再通过。' }
    let target = c.targetSenseId ? existing.senses.find((s) => s.id === c.targetSenseId) : null
    if (!target) target = existing.senses.find((s) => senseState(s) === 'owner-confirmed' && s.kind !== 'original') || existing.senses.find((s) => ['confirmed', 'pending'].includes(senseState(s)) && s.kind !== 'original')
    if (!target) return { ok: false, message: '这个词条没有可补充的正式义项，无法合并。' }
    let changed = false
    if (usage && !target.usage) { target.usage = usage; applied.push('用法') }
    if (origin && !target.origin) { target.origin = origin; applied.push('出处') }
    const nextExamples = [...(target.examples || [])]
    for (const ex of examples) {
      if (nextExamples.length >= 4) break
      if (!nextExamples.some((x) => compact(x) === compact(ex))) { nextExamples.push(ex); applied.push('例子'); changed = true }
    }
    if (nextExamples.length !== (target.examples || []).length) target.examples = nextExamples
    if (appendMergeAliases(view, existing, aliases, existing.term)) { applied.push('别名'); changed = true }
    if (!applied.length) return { ok: false, message: '没有可合并的新信息：已有的内容不会被覆盖。可以直接驳回这条投稿。' }
    if (target.usage === usage || target.origin === origin) changed = true
    if (changed) { target.updatedAt = now; existing.updatedAt = now }
    entry = existing; mergedSenseId = target.id; mergedAs = 'supplement'
  }
  // 把视图里的变更安全写回原始作用域。
  if (scope === PUBLIC_SCOPE) {
    commitGlobal(raw, view)
  } else {
    const origin = origins.get(entry)
    if (origin === PUBLIC_SCOPE) {
      entry.id = 'm_' + shortHash(compact(entry.term) + ':' + randomUUID(), 10)
      entry.scopeId = scope
      entry.locallyOverrides = true
      raw.entries.push(entry)
    } else if (origin === scope) {
      raw.entries[raw.entries.findIndex((e) => e.id === entry.id && entryScope(e) === scope)] = entry
    } else {
      entry.scopeId = scope
      raw.entries.push(entry)
    }
    raw.updatedAt = now
  }
  c.status = 'approved'; c.reviewedAt = now; c.reviewNote = reviewNote; c.updatedAt = now; c.term = term
  c.applied = { as: mergedAs, entryId: entry.id, senseId: mergedSenseId, fields: [...new Set(applied)] }
  raw.updatedAt = now
  store.save(raw)
  return { ok: true, status: 'approved', contribution: c, entry, senseId: mergedSenseId, applied: c.applied.fields, message: `已审核通过：${mergedAs === 'entry' ? '新增' : mergedAs === 'sense' ? '补充了' : '补全了'}「${term}」，正式梗本已更新。` }
}

function emptyPackMeta() {
  return { ok: false, message: '' }
}

function parseEntryInput(raw) {
  if (!raw || typeof raw !== 'object') return { invalid: '不是对象' }
  const term = validTerm(raw.term)
  if (!term) return { invalid: '词条名为空或超过 24 字' }
  const rawSenses = Array.isArray(raw.senses) ? raw.senses : (raw.meaning ? [{ meaning: raw.meaning, usage: raw.usage, origin: raw.origin, examples: raw.examples, avoidWhen: raw.avoidWhen }] : [])
  if (!rawSenses.length) return { invalid: `「${term}」没有解释` }
  const senses = []
  for (const s of rawSenses) {
    if (!s || typeof s !== 'object') return { invalid: `「${term}」有格式不对的义项` }
    const meaning = cleanText(s.meaning, 600)
    if (!meaning) return { invalid: `「${term}」有条义项没有填写意思` }
    senses.push({
      meaning, usage: cleanText(s.usage, 300), origin: cleanText(s.origin, 300), examples: cleanList(s.examples, 4, 160),
      avoidWhen: cleanList(s.avoidWhen, 4, 160), strength: ['owner', 'normal', 'contextual'].includes(s.strength) ? s.strength : 'contextual',
    })
  }
  return {
    entry: { term, aliases: cleanList(raw.aliases, 12, 24), category: cleanLine(raw.category, 24) || '社区词库', senses },
  }
}

export function parseCommunityPack(input) {
  let raw = input
  if (typeof input === 'string') {
    if (input.length > 12 * 1024 * 1024) return { ok: false, message: '词库包太大（超过 12MB），已拒绝解析。' }
    try { raw = JSON.parse(input) } catch (err) { return { ok: false, message: '词库包不是有效的 JSON：' + String(err.message || err).slice(0, 120) } }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: '词库包必须是一个 JSON 对象。' }
  if (raw.format !== 'dsh-meme-book-pack') return { ok: false, message: '格式不符：format 必须是 "dsh-meme-book-pack"。' }
  if (raw.version !== 1) return { ok: false, message: '只支持词库包格式 version: 1。' }
  const rawId = cleanLine(raw.id, 80).toLowerCase()
  if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(rawId)) return { ok: false, message: '词库包 id 需要是 2~64 位小写字母、数字或 . _ -。' }
  const name = cleanLine(raw.name, 80)
  const packVersion = cleanLine(raw.packVersion, 30)
  const license = cleanLine(raw.license, 80)
  if (!name) return { ok: false, message: '词库包缺少名称 name。' }
  if (!packVersion) return { ok: false, message: '词库包缺少版本 packVersion。' }
  if (!license) return { ok: false, message: '词库包必须声明许可证 license，来源不清的包不导入。' }
  if (!Array.isArray(raw.entries) || !raw.entries.length) return { ok: false, message: '词库包没有任何词条 entries。' }
  if (raw.entries.length > MAX_PACK_ENTRIES) return { ok: false, message: `词库包词条太多（上限 ${MAX_PACK_ENTRIES} 条）。` }
  const warnings = []
  const byKey = new Map()
  let invalid = 0
  let duplicates = 0
  for (let i = 0; i < raw.entries.length; i++) {
    const parsed = parseEntryInput(raw.entries[i])
    if (parsed.invalid) {
      invalid++
      if (warnings.length < 12) warnings.push(`第 ${i + 1} 条已跳过：${parsed.invalid}`)
      continue
    }
    const key = compact(parsed.entry.term)
    const existing = byKey.get(key)
    if (existing) {
      duplicates++
      existing.senses.push(...parsed.entry.senses)
      for (const a of parsed.entry.aliases) if (!existing.aliases.some((x) => compact(x) === compact(a))) existing.aliases.push(a)
    } else byKey.set(key, parsed.entry)
  }
  const entries = [...byKey.values()]
  if (!entries.length) return { ok: false, message: '词库包里没有可导入的有效词条。', warnings }
  const meta = {
    id: rawId, name, packVersion, license, version: cleanLine(raw.releaseNotes || '', 120), description: cleanText(raw.description, 500),
    source: cleanLine(raw.source || raw.homepage || '', 300), homepage: cleanLine(raw.homepage || '', 300),
    digest: shortHash(JSON.stringify(entries) + '|' + name + '|' + packVersion + '|' + license, 16),
  }
  return { ok: true, pack: { meta, entries, rawCount: raw.entries.length, valid: entries.length, invalid, duplicates, warnings } }
}

function analyzePack(raw, parsed, replaceExisting = false) {
  const { meta, entries } = parsed.pack
  const previous = raw.packs?.[meta.id] || null
  const removeIds = new Set()
  let keptEdited = 0
  if (previous && replaceExisting) {
    for (const e of raw.entries || []) {
      if (!isPublic(e) || e.packId !== meta.id) continue
      if (e.locallyEdited) keptEdited++
      else removeIds.add(e.id)
    }
  }
  const remainingPublic = (raw.entries || []).filter((e) => isPublic(e) && !removeIds.has(e.id))
  const known = new Set()
  for (const e of remainingPublic) for (const n of entryNames(e)) known.add(n)
  // 私有群/工作区里的黑话不进公共层：社区包与私有词同名或撞别名时直接跳过，避免把私域说法公开化。
  const privateNames = new Set()
  for (const e of raw.entries || []) if (!isPublic(e)) for (const n of entryNames(e)) privateNames.add(n)
  for (const n of privateNames) known.add(n)
  const toAdd = []
  const conflicts = []
  for (const item of entries) {
    const key = compact(item.term)
    if (known.has(key)) {
      conflicts.push({ term: item.term, reason: privateNames.has(key) ? '与群/工作区的私有词条同名，不导入公共层，避免串用' : '已有同名公共词条（保留现有内容，不覆盖）' })
      continue
    }
    toAdd.push(item)
    known.add(key)
    for (const a of item.aliases || []) { const k = compact(a); if (k) known.add(k) }
  }
  return { previous, meta, entries, toAdd, conflicts, removeCount: removeIds.size, keptEdited, replaceExisting, warnings: parsed.pack.warnings }
}

function addPackPayload(input) {
  if (typeof input === 'string') return { text: input }
  if (input && typeof input.text === 'string') return { text: input.text, replaceExisting: Boolean(input.replaceExisting) }
  if (input && typeof input === 'object' && input.pack && typeof input.pack === 'object') return { pack: input.pack, replaceExisting: Boolean(input.replaceExisting) }
  return { pack: input, replaceExisting: Boolean(input?.replaceExisting) }
}

export function previewPack(store, input = {}) {
  const { text, pack, replaceExisting } = addPackPayload(input)
  const parsed = parseCommunityPack(text !== undefined ? text : pack)
  if (!parsed.ok) return parsed
  const raw = store.load()
  const plan = analyzePack(raw, parsed, Boolean(replaceExisting))
  return {
    ok: true, preview: true, pack: { ...parsed.pack.meta, rawCount: parsed.pack.rawCount, valid: parsed.pack.valid, invalid: parsed.pack.invalid, duplicates: parsed.pack.duplicates },
    existingPack: plan.previous ? { id: plan.previous.id, name: plan.previous.name, packVersion: plan.previous.packVersion, importedAt: plan.previous.importedAt, importedCount: plan.previous.importedCount } : null,
    replaceExisting: Boolean(replaceExisting), wouldImport: plan.toAdd.length, wouldSkip: plan.conflicts.length, wouldReplaceEntries: plan.removeCount, wouldKeepLocallyEdited: plan.keptEdited,
    addSample: plan.toAdd.slice(0, 8).map((e) => ({ term: e.term, senses: e.senses.length })), conflicts: plan.conflicts.slice(0, 20), warnings: plan.warnings,
    message: `词库包「${plan.meta.name}」${plan.meta.packVersion} 校验通过：有效 ${parsed.pack.valid} 条，将新增 ${plan.toAdd.length} 条，跳过同名 ${plan.conflicts.length} 条；不会覆盖现有解释或私有词条。` + (plan.previous ? (replaceExisting ? ` 更新同名包将替换旧包 ${plan.removeCount} 条未编辑词条，保留 ${plan.keptEdited} 条被本地编辑过的词条。` : ' 这个包已安装过；如需更新，请勾选更新已有同名包。') : ''),
  }
}

export function importPack(store, input = {}) {
  const { text, pack, replaceExisting } = addPackPayload(input)
  const parsed = parseCommunityPack(text !== undefined ? text : pack)
  if (!parsed.ok) return parsed
  const raw = store.load()
  const plan = analyzePack(raw, parsed, Boolean(replaceExisting))
  if (input?.preview) return previewPack(store, input)
  const now = nowIso()
  if (plan.previous && replaceExisting) {
    const kept = []
    for (const e of raw.entries) {
      if (!isPublic(e) || e.packId !== plan.meta.id) { kept.push(e); continue }
      if (e.locallyEdited) {
        delete e.packId; delete e.packVersion; delete e.packName; delete e.license; delete e.source; e.packDetachedFrom = plan.meta.id; kept.push(e)
      }
    }
    raw.entries = kept
    delete raw.packs[plan.meta.id]
  }
  const baseCoverage = new Set()
  for (const e of raw.entries.filter(isPublic)) for (const n of entryNames(e)) baseCoverage.add(n)
  // 别名也不能撞上任何群/工作区的私有写法，避免社区包在私域里顶掉本地词或被误带出去。
  for (const e of raw.entries.filter((x) => !isPublic(x))) for (const n of entryNames(e)) baseCoverage.add(n)
  const newIds = []
  const skippedNow = [...plan.conflicts]
  for (const item of plan.toAdd) {
    const key = compact(item.term)
    if (baseCoverage.has(key)) { skippedNow.push({ term: item.term, reason: '已有同名公共词条' }); continue }
    const safeAliases = item.aliases.filter((a) => { const k = compact(a); if (!k || k === key || baseCoverage.has(k)) return false; return true })
    for (const a of safeAliases) baseCoverage.add(compact(a))
    baseCoverage.add(key)
    const id = 'm_' + shortHash(key + ':' + plan.meta.id + ':' + randomUUID(), 10)
    const senses = item.senses.map((s) => ({
      id: 's_' + randomUUID().slice(0, 8), kind: 'meme', meaning: s.meaning, usage: s.usage, origin: s.origin, examples: [...s.examples], avoidWhen: [...s.avoidWhen],
      strength: s.strength, status: 'confirmed',
      sources: [{ id: 'pack:' + plan.meta.id, kind: 'pack', title: `${plan.meta.name} ${plan.meta.packVersion}（${plan.meta.license}）`, learnedAt: now, evidence: [s.meaning] }], createdAt: now, updatedAt: now,
    }))
    raw.entries.push({
      id, scopeId: PUBLIC_SCOPE, term: item.term, aliases: safeAliases, category: item.category, status: 'active', senses,
      packId: plan.meta.id, packName: plan.meta.name, packVersion: plan.meta.packVersion, license: plan.meta.license, source: plan.meta.source, createdAt: now, updatedAt: now,
    })
    newIds.push(id)
  }
  const prev = plan.previous
  raw.packs[plan.meta.id] = {
    id: plan.meta.id, name: plan.meta.name, packVersion: plan.meta.packVersion, license: plan.meta.license, source: plan.meta.source, homepage: plan.meta.homepage,
    description: plan.meta.description, digest: plan.meta.digest, importedAt: prev?.importedAt || now, updatedAt: now, entryIds: newIds, importedCount: newIds.length,
    skippedCount: skippedNow.length, detachedEditedCount: replaceExisting ? plan.keptEdited : 0, invalidCount: parsed.pack.invalid,
  }
  raw.updatedAt = now
  store.save(raw)
  return {
    ok: true, pack: raw.packs[plan.meta.id], imported: newIds.length, skipped: skippedNow.length, conflicts: skippedNow.slice(0, 20), replaced: plan.removeCount, keptLocallyEdited: plan.keptEdited,
    warnings: plan.warnings, message: `已导入「${plan.meta.name}」${plan.meta.packVersion}：新增 ${newIds.length} 条公共词条，跳过同名 ${skippedNow.length} 条` + (plan.previous && replaceExisting ? `，替换旧包 ${plan.removeCount} 条，保留本地编辑 ${plan.keptEdited} 条。` : '。'),
  }
}

export function removePack(store, { id = '' } = {}) {
  const packId = cleanLine(id, 80).toLowerCase()
  const raw = store.load()
  if (!packId || !raw.packs?.[packId]) return { ok: false, message: '没有找到这个已安装的词库包。' }
  let removed = 0, keptEdited = 0
  const kept = []
  for (const e of raw.entries) {
    if (isPublic(e) && e.packId === packId) {
      if (e.locallyEdited) {
        delete e.packId; delete e.packName; delete e.packVersion; delete e.license; delete e.source; e.packDetachedFrom = packId; keptEdited++; kept.push(e)
      } else removed++
    } else kept.push(e)
  }
  raw.entries = kept
  raw.packs[packId].removedAt = nowIso()
  delete raw.packs[packId]
  raw.updatedAt = nowIso()
  store.save(raw)
  return { ok: true, removed, keptLocallyEdited: keptEdited, message: `已移除词库包：删掉 ${removed} 条随包导入的公共词条` + (keptEdited ? `，保留 ${keptEdited} 条被本地编辑过的词条。` : '。') }
}

export function socialSummary(raw) {
  const pending = (raw.contributions || []).filter((c) => c.status === 'pending')
  return {
    styles: { global: getGlobalStyle(raw), presets: Object.values(STYLE_PRESETS).map(({ key, label, hint }) => ({ key, label, hint })) },
    scopes: listScopes(raw), contributions: raw.contributions || [], pendingContributions: pending.length, packs: Object.values(raw.packs || {}),
  }
}
