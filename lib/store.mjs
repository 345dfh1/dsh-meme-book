import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { emptyBook, sanitizeBook } from './core.mjs'

export function resolveDataDir(config = {}) {
  if (typeof config?.dataDir === 'string' && config.dataDir.trim()) return path.resolve(config.dataDir.trim())
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'plugins-data', 'dsh-meme-book')
}

/** Local JSON store. Writes are atomic and keep the previous file as meme-library.json.bak. */
export function createStore(dataDir) {
  const dir = path.resolve(dataDir)
  const file = path.join(dir, 'meme-library.json')
  fs.mkdirSync(dir, { recursive: true })

  function load() {
    if (!fs.existsSync(file)) return emptyBook()
    let raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    const data = JSON.parse(raw)
    return sanitizeBook(data)
  }

  function save(book) {
    const body = JSON.stringify(book, null, 2) + '\n'
    if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak')
    const tmp = file + '.tmp-' + process.pid
    fs.writeFileSync(tmp, body, 'utf8')
    try {
      fs.renameSync(tmp, file)
    } catch (error) {
      try { fs.unlinkSync(tmp) } catch {}
      throw error
    }
  }

  return { dir, file, load, save }
}
