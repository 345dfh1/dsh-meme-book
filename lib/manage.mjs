import { deleteEntry, statsOf, PUBLIC_SCOPE } from './core.mjs'
import {
  saveEntryScoped, saveScopeStyle, clearScopeStyle, submitContribution as submitContributionRecord, reviewContribution as reviewContributionRecord,
  previewPack as previewPackRecord, importPack as importPackRecord, removePack as removePackRecord, socialSummary,
} from './social.mjs'

function errorText(error) {
  return String(error?.message || error)
}

/**
 * Read the local book for the management UI. The returned entries are a fresh
 * in-memory copy from store.load(), so edits made by the UI never mutate the
 * file until an explicit save succeeds.
 */
export function library(store) {
  try {
    const book = store.load()
    return {
      ok: true,
      entries: book.entries.filter((e) => (e.scopeId || PUBLIC_SCOPE) === PUBLIC_SCOPE),
      updatedAt: book.updatedAt || '',
      stats: statsOf({ ...book, entries: book.entries.filter((e) => (e.scopeId || PUBLIC_SCOPE) === PUBLIC_SCOPE) }),
      dataFile: store.file,
      settings: { autoInject: store.loadSettings().autoInject === true },
      ...socialSummary(book),
    }
  } catch (error) {
    return { ok: false, text: '读取梗本失败：' + errorText(error) }
  }
}

/**
 * Create or update one entry from the management UI. Validation happens on a
 * fresh copy; only a successful, fully validated edit is written to disk.
 * store.save() keeps the previous file as a .bak before the atomic replace.
 */
export function saveEntry(store, payload = {}) {
  try {
    const result = saveEntryScoped(store, payload || {})
    if (!result.ok) return { ok: false, text: result.message }
    return { ok: true, created: Boolean(result.created), entry: result.entry, text: result.message }
  } catch (error) {
    return { ok: false, text: '保存梗本失败：' + errorText(error) }
  }
}

/** Permanently remove one whole entry after checking for concurrent changes. */
export function removeEntry(store, { id = '', expectedUpdatedAt = '' } = {}) {
  let book
  try {
    book = store.load()
  } catch (error) {
    return { ok: false, text: '读取梗本失败：' + errorText(error) }
  }
  const expected = typeof expectedUpdatedAt === 'string' ? expectedUpdatedAt.trim() : ''
  if (expected && book.updatedAt && expected !== book.updatedAt) {
    return { ok: false, text: '梗本刚刚有更新。请刷新列表后再删除；这次没有写入，避免误删新内容。' }
  }
  const result = deleteEntry(book, { id })
  if (!result.ok) return { ok: false, text: result.message }
  try {
    store.save(book)
  } catch (error) {
    return { ok: false, text: '保存梗本失败：' + errorText(error) }
  }
  return { ok: true, removed: result.removed, text: result.message }
}

/**
 * Toggle the single shared automatic-reference switch. settings.json is
 * separate from meme-library.json, so flipping it never touches entries,
 * backups, teach/forget decisions or the personal library.
 */
export function setAutoInject(store, { enabled } = {}) {
  if (typeof enabled !== 'boolean') return { ok: false, text: '自动接梗参考开关的状态无效，这次没有修改。' }
  try {
    const saved = store.saveSettings({ autoInject: enabled })
    return {
      ok: true,
      autoInject: saved.autoInject,
      text: saved.autoInject
        ? '已开启自动接梗参考：DSH 和 QQ 共用，下一条消息起按各自语境少量附带参考。'
        : '已关闭自动接梗参考：DSH 和 QQ 都不再自动附带，手动查梗本不受影响。',
    }
  } catch (error) {
    return { ok: false, text: '保存自动接梗参考开关失败：' + errorText(error) }
  }
}

function wrap(action, readText = '读取梗本失败：') {
  try {
    const res = action()
    if (!res.ok) return { ...res, text: res.message || '操作没有完成。' }
    return { ...res, text: res.message || '完成。' }
  } catch (error) {
    return { ok: false, text: readText + errorText(error) }
  }
}

export function setStyle(store, payload = {}) {
  return wrap(() => saveScopeStyle(store, payload || {}))
}

export function clearStyle(store, payload = {}) {
  return wrap(() => clearScopeStyle(store, payload || {}))
}

export function submitContribution(store, payload = {}) {
  return wrap(() => submitContributionRecord(store, payload || {}))
}

export function reviewContribution(store, payload = {}) {
  return wrap(() => reviewContributionRecord(store, payload || {}))
}

export function previewPack(store, payload = {}) {
  return wrap(() => previewPackRecord(store, payload || {}))
}

export function importPack(store, payload = {}) {
  return wrap(() => importPackRecord(store, payload || {}))
}

export function removePack(store, payload = {}) {
  return wrap(() => removePackRecord(store, payload || {}))
}
