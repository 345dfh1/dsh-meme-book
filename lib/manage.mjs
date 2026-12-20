import { deleteEntry, saveEntryEdit, statsOf } from './core.mjs'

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
      entries: book.entries,
      updatedAt: book.updatedAt || '',
      stats: statsOf(book),
      dataFile: store.file,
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
  let book
  try {
    book = store.load()
  } catch (error) {
    return { ok: false, text: '读取梗本失败：' + errorText(error) }
  }
  const result = saveEntryEdit(book, payload || {})
  if (!result.ok) return { ok: false, text: result.message }
  try {
    store.save(book)
  } catch (error) {
    return { ok: false, text: '保存梗本失败：' + errorText(error) }
  }
  return {
    ok: true,
    created: Boolean(result.created),
    entry: result.entry,
    text: result.message,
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
