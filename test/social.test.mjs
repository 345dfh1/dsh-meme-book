import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStore } from '../lib/store.mjs'
import { lookup, stats, teach } from '../lib/service.mjs'
import {
  scopedBook, styleForScopes, saveScopeStyle, clearScopeStyle, submitContribution, reviewContribution,
  parseCommunityPack, previewPack, importPack, removePack,
} from '../lib/social.mjs'
import { createMemeChannel } from '../lib/channel.mjs'
import { createRpcHandler } from '../lib/rpc.mjs'

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-meme-book-social-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return createStore(dir)
}

test('layered scopes: public is shared, QQ/DSH private slang stays isolated, and same-name terms prefer the local scope', (t) => {
  const store = tempStore(t)
  teach(store, { term: '马头', meaning: '公共解释：原指马的头，也用作通用调侃。' })
  teach(store, { term: '马头', meaning: 'A 群内部才懂的叫法。', scopeId: 'qq:group:A', scopeLabel: 'A 群' })
  teach(store, { term: 'A群暗号', meaning: '只在 A 群内部使用。', scopeId: 'qq:group:A' })

  const a = lookup(store, { text: 'A群暗号', scopeId: 'qq:group:A' })
  assert.equal(a.found, true)
  assert.match(a.text, /只在 A 群内部使用/)
  assert.equal(lookup(store, { text: 'A群暗号', scopeId: 'qq:group:B' }).found, false)
  assert.equal(lookup(store, { text: 'A群暗号' }).found, false)

  const localA = lookup(store, { text: '马头', scopeId: 'qq:group:A' })
  assert.match(localA.text, /A 群内部才懂的叫法/)
  assert.doesNotMatch(localA.text, /公共解释/)
  const localB = lookup(store, { text: '马头', scopeId: 'dsh:workspace:abcdef12' })
  assert.match(localB.text, /公共解释/)
  assert.doesNotMatch(localB.text, /A 群内部才懂的叫法/)
  assert.equal(stats(store, { scopeId: 'qq:group:A' }).stats.entries, 2)
  assert.equal(stats(store).stats.entries, 1)
  const raw = store.load()
  assert.equal(raw.entries.filter((e) => (e.scopeId || 'global') === 'global').length, 1)
  assert.equal(raw.entries.filter((e) => e.scopeId === 'qq:group:A').length, 2)
})

test('reply styles: global default, per-scope overrides, precedence, clear, and RPC persistence', async (t) => {
  const store = tempStore(t)
  const rpc = createRpcHandler(store)
  assert.equal(styleForScopes(store.load(), ['qq:group:A']), 'balanced')
  assert.equal((await rpc('setStyle', { scopeId: 'qq:group:A', style: 'playful', label: 'A 群' })).value.ok, true)
  assert.equal(styleForScopes(store.load(), ['qq:group:A']), 'playful')
  assert.equal(styleForScopes(store.load(), ['qq:group:B']), 'balanced')
  assert.equal((await rpc('setStyle', { scopeId: 'dsh:workspace:abcdef12', style: 'minimal' })).value.ok, true)
  assert.equal((await rpc('setStyle', { scopeId: 'dsh:session:abcdef12', style: 'playful' })).value.ok, true)
  assert.equal(styleForScopes(store.load(), ['dsh:session:abcdef12', 'dsh:workspace:abcdef12']), 'playful')
  assert.equal(styleForScopes(store.load(), ['dsh:session:zzzzzzzz', 'dsh:workspace:abcdef12']), 'minimal')
  assert.equal((await rpc('setStyle', { scopeId: 'qq:group:A', style: '不存在的风格' })).value.ok, false)
  const cleared = await rpc('clearStyle', { scopeId: 'qq:group:A' })
  assert.equal(cleared.value.ok, true)
  assert.equal(styleForScopes(store.load(), ['qq:group:A']), 'balanced')
  saveScopeStyle(store, { scopeId: 'global', style: 'minimal' })
  assert.equal(styleForScopes(store.load(), ['qq:group:B']), 'minimal')
  clearScopeStyle(store, { scopeId: 'global' })
  assert.equal(styleForScopes(store.load(), ['qq:group:B']), 'balanced')
})

test('group contributions enter a pending queue, stay private to that group, and never overwrite owner-confirmed meanings', async (t) => {
  const store = tempStore(t)
  teach(store, { term: '已有梗', meaning: '主人确认的原意，不能由群友纠错覆盖。' })
  const channel = createMemeChannel({ store, isOwner: (id) => id === '100', learnImpl: async () => ({ ok: false }), logger: { info() {}, warn() {}, debug() {} } })
  const member = { kind: 'group', groupId: '777', userId: '200', senderName: '群友甲' }
  const owner = { kind: 'group', groupId: '777', userId: '100', senderName: '主人' }

  const reply = await channel.handleIncoming({ ...member, text: '/补梗 群内新梗 | 意思：本群内部玩笑\n用法：熟人打趣\n例子：你又来群内新梗了' })
  assert.match(reply.reply, /待审核/)
  let raw = store.load()
  assert.equal(raw.entries.length, 1)
  assert.equal(raw.contributions.length, 1)
  assert.equal(raw.contributions[0].status, 'pending')
  assert.equal(raw.contributions[0].scopeId, 'qq:group:777')
  assert.equal(raw.contributions[0].submitter.id, '200')
  assert.equal(lookup(store, { text: '群内新梗', scopeId: 'qq:group:777' }).found, false)

  assert.deepEqual(await channel.handleIncoming({ ...member, text: '/梗风 玩梗优先' }), { handled: true, reply: null })
  assert.equal(await channel.handleIncoming({ ...owner, text: '/梗风 玩梗优先' }).then((x) => x.handled), true)
  assert.equal(styleForScopes(store.load(), ['qq:group:777']), 'playful')
  assert.equal(styleForScopes(store.load(), ['qq:group:888']), 'balanced')

  const rpc = createRpcHandler(store)
  const approved = await rpc('reviewContribution', { id: raw.contributions[0].id, action: 'approve' })
  assert.equal(approved.value.ok, true)
  assert.equal(lookup(store, { text: '群内新梗', scopeId: 'qq:group:777' }).found, true)
  assert.equal(lookup(store, { text: '群内新梗', scopeId: 'qq:group:888' }).found, false)
  assert.equal(lookup(store, { text: '群内新梗' }).found, false)
  raw = store.load()
  const localEntry = raw.entries.find((e) => e.term === '群内新梗')
  assert.equal(localEntry.scopeId, 'qq:group:777')
  assert.equal(localEntry.senses[0].status, 'confirmed')
  assert.equal(localEntry.senses[0].sources[0].title.includes('群友投稿'), true)
  assert.equal(JSON.stringify(localEntry).includes('群友甲'), false)

  const bad = submitContribution(store, { term: '已有梗', meaning: '群友想覆盖主人解释', kind: 'correction', scopeId: 'qq:group:777', submitter: { platform: 'qq', id: '200', name: '群友甲' } })
  assert.equal(bad.ok, true)
  const blocked = reviewContribution(store, { id: bad.contribution.id, action: 'approve' })
  assert.equal(blocked.ok, false)
  assert.match(blocked.message, /主人确认/)
  assert.match(lookup(store, { text: '已有梗' }).text, /主人确认的原意/)
  assert.equal(store.load().contributions.find((c) => c.id === bad.contribution.id).status, 'pending')

  const rejected = reviewContribution(store, { id: bad.contribution.id, action: 'reject', note: '保留主人确认版' })
  assert.equal(rejected.ok, true)
  assert.equal(store.load().contributions.find((c) => c.id === bad.contribution.id).status, 'rejected')
})

test('community packs: strict validation, preview, no overwrite, scoped privacy, update keeps local edits, remove is reversible-by-original-data safe', (t) => {
  const store = tempStore(t)
  teach(store, { term: '马头', meaning: '主人确认的本地解释。' })
  teach(store, { term: '群私货', meaning: '只在某个群里的解释。', scopeId: 'qq:group:A', aliases: ['群内暗号'] })
  const invalid = parseCommunityPack({ format: 'dsh-meme-book-pack', version: 1, id: 'bad-pack', name: '没有许可证', packVersion: '1.0.0', entries: [{ term: '甲', meaning: '乙' }] })
  assert.equal(invalid.ok, false)
  assert.match(invalid.message, /许可证/)

  const pack = (packVersion, entries) => ({ format: 'dsh-meme-book-pack', version: 1, id: 'community-demo', name: '示例社区词库', packVersion, license: 'CC-BY-4.0', source: 'https://example.org/demo', entries })
  const v1 = pack('1.0.0', [
    { term: '马头', meaning: '包里的解释不能覆盖主人。', aliases: ['包别名'] },
    { term: '群私货', meaning: '包里的公共解释也不能盖掉群作用域。' },
    { term: '包新梗', meaning: '随包导入的公共解释。', aliases: ['宝心耿', '群内暗号'] },
    { term: '坏词条', meaning: '' },
  ])
  const before = fs.readFileSync(store.file, 'utf8')
  const preview = previewPack(store, { text: JSON.stringify(v1) })
  assert.equal(preview.ok, true)
  assert.equal(preview.pack.valid, 3)
  assert.equal(preview.pack.invalid, 1)
  assert.equal(preview.wouldImport, 1)
  assert.equal(preview.wouldSkip, 2)
  assert.equal(fs.readFileSync(store.file, 'utf8'), before)

  const imported = importPack(store, { text: JSON.stringify(v1) })
  assert.equal(imported.ok, true)
  assert.equal(imported.imported, 1)
  assert.equal(imported.skipped, 2)
  assert.match(lookup(store, { text: '马头' }).text, /主人确认的本地解释/)
  assert.match(lookup(store, { text: '群私货', scopeId: 'qq:group:A' }).text, /只在某个群里的解释/)
  assert.equal(lookup(store, { text: '群私货' }).found, false)
  const packed = lookup(store, { text: '宝心耿' })
  assert.equal(packed.found, true)
  assert.match(packed.text, /随包导入的公共解释/)
  assert.equal(lookup(store, { text: '群内暗号' }).found, false)
  let raw = store.load()
  assert.deepEqual(raw.entries.find((e) => e.term === '包新梗').aliases, ['宝心耿'])
  assert.equal(raw.packs['community-demo'].packVersion, '1.0.0')
  assert.match(raw.entries.find((e) => e.term === '包新梗').senses[0].sources[0].title, /CC-BY-4.0/)

  // 本地把它改成主人确认：以后更新或卸载都应保留，而不是被包覆盖/删掉。
  teach(store, { term: '包新梗', meaning: '主人后来改过的解释。' })
  raw = store.load()
  raw.entries.find((e) => e.term === '包新梗').locallyEdited = true
  store.save(raw)
  const v2 = pack('2.0.0', [
    { term: '包新梗', meaning: '新版包想覆盖。' },
    { term: '包第二条', meaning: '新版新增的公共词条。' },
  ])
  const updatePreview = previewPack(store, { text: JSON.stringify(v2), replaceExisting: true })
  assert.equal(updatePreview.ok, true)
  assert.equal(updatePreview.wouldKeepLocallyEdited, 1)
  assert.equal(updatePreview.wouldImport, 1)
  const updated = importPack(store, { text: JSON.stringify(v2), replaceExisting: true })
  assert.equal(updated.ok, true)
  assert.equal(updated.keptLocallyEdited, 1)
  assert.equal(updated.imported, 1)
  assert.match(lookup(store, { text: '包新梗' }).text, /主人后来改过的解释/)
  assert.equal(lookup(store, { text: '包第二条' }).found, true)
  raw = store.load()
  const detached = raw.entries.find((e) => e.term === '包新梗')
  assert.equal(detached.packId, undefined)
  assert.equal(detached.packDetachedFrom, 'community-demo')
  assert.equal(raw.packs['community-demo'].packVersion, '2.0.0')

  const removed = removePack(store, { id: 'community-demo' })
  assert.equal(removed.ok, true)
  assert.equal(removed.removed, 1)
  assert.equal(removed.keptLocallyEdited, 0)
  assert.equal(lookup(store, { text: '包第二条' }).found, false)
  assert.match(lookup(store, { text: '包新梗' }).text, /主人后来改过的解释/)
  assert.equal(store.load().packs['community-demo'], undefined)
})
