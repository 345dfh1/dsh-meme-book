import { library, removeEntry, saveEntry } from './manage.mjs'

export const RPC_CHANNEL = '/meme-book'

function failure(code, message) {
  return { ok: false, error: { code, message } }
}

/**
 * Transport-neutral RPC table used by the Host Connection channel.
 * The handler never throws to the carrier; business failures stay in `value`
 * with a user-facing Chinese `text`, matching the four tool results.
 */
export function createRpcHandler(store) {
  const methods = Object.freeze({
    list: () => library(store),
    save: (payload) => saveEntry(store, payload),
    delete: (payload) => removeEntry(store, payload),
  })
  return async function handle(endpoint, payload) {
    try {
      if (typeof endpoint !== 'string' || !Object.prototype.hasOwnProperty.call(methods, endpoint)) {
        return failure('bad-request', '不支持的梗本操作。')
      }
      const value = await methods[endpoint](payload && typeof payload === 'object' ? payload : {})
      return { ok: true, value }
    } catch (error) {
      return failure('internal', '梗本服务异常：' + String(error?.message || error))
    }
  }
}
