/* DSH Web client for dsh-meme-book. Plain JavaScript; React comes from the host. */
window.__ModuleLoader__.load({
  id: 'dsh-meme-book',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React
    const RPC_CHANNEL = '/meme-book'
    const PLUGIN_KEY = 'dsh-meme-book'
    const STYLE_ID = 'dsh-meme-book/styles'

    const STATUS = {
      'owner-confirmed': { label: '主人确认 · 最高优先', tone: 'owner' },
      confirmed: { label: '已确认', tone: 'ok' },
      pending: { label: '待确认', tone: 'warn' },
      reference: { label: '字面本义', tone: 'neutral' },
      superseded: { label: '已替换', tone: 'muted' },
      forgotten: { label: '已遗忘', tone: 'muted' },
    }
    const RANK = { 'owner-confirmed': 0, confirmed: 1, pending: 2, reference: 3 }

    function effectiveStatus(sense) {
      if (sense.kind === 'original' && sense.status === 'reference') return 'reference'
      if (sense.status === 'owner-confirmed') return 'owner-confirmed'
      if (sense.status === 'superseded' || sense.status === 'forgotten') return sense.status
      return 'confirmed'
    }

    function statusInfo(status) {
      return STATUS[status] || { label: status || '未知', tone: 'neutral' }
    }

    function formatTime(iso) {
      if (!iso) return '—'
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return String(iso)
      const pad = (n) => (n < 10 ? '0' + n : String(n))
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
    }

    function splitLines(value) {
      return String(value || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
    }

    function messageOf(error) {
      return String(error?.message || error || '未知错误')
    }

    function unwrapResult(result) {
      if (!result || result.ok !== true) {
        const failure = result && result.error ? result.error : { code: 'internal', message: '梗本服务没有返回结果' }
        const error = new Error(failure.message || failure.code || '梗本操作失败')
        error.code = failure.code || 'internal'
        throw error
      }
      return result.value
    }

    function rpcCall(connection, method, payload) {
      if (!connection || !connection.rpc || typeof connection.rpc.call !== 'function') {
        return Promise.reject(new Error('梗本管理服务尚未连接，请稍后刷新面板。'))
      }
      return Promise.resolve(connection.rpc.call(RPC_CHANNEL, method, payload || {}, undefined)).then(unwrapResult)
    }

    function connectionOf(ctx) {
      try {
        const found = ctx.get('connection')
        if (found && found.rpc && typeof found.rpc.call === 'function') return found
      } catch {
        /* Composition without a browser carrier. */
      }
      return undefined
    }

    function matchesQuery(entry, needle) {
      if (!needle) return true
      const parts = [entry.term, entry.category, ...(entry.aliases || [])]
      for (const sense of entry.senses || []) {
        parts.push(sense.meaning, sense.usage, sense.origin)
        parts.push(...(sense.examples || []), ...(sense.avoidWhen || []))
      }
      return parts.filter(Boolean).join('\n').toLowerCase().includes(needle)
    }

    function sortedSenses(entry) {
      const rank = (sense) => {
        const status = effectiveStatus(sense)
        return Object.prototype.hasOwnProperty.call(RANK, status) ? RANK[status] : 6
      }
      return (entry.senses || []).slice().sort((a, b) => rank(a) - rank(b))
    }

    function entryTone(entry) {
      if (entry.status === 'forgotten') return statusInfo('forgotten')
      const primary = sortedSenses(entry).find((s) => ['owner-confirmed', 'confirmed', 'pending'].includes(effectiveStatus(s)))
      return primary ? statusInfo(effectiveStatus(primary)) : statusInfo('reference')
    }

    function Badge(props) {
      return h('span', { className: 'mbk-badge mbk-tone-' + props.tone }, props.children)
    }

    const CSS = `
.mbk-scroll{height:100%;min-height:0;flex:1 1 auto;display:flex;flex-direction:column;overflow-y:auto;overflow-x:hidden}
.mbk-page{width:100%;max-width:1180px;margin:0 auto;flex:0 0 auto;padding:28px 36px 72px;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.55;box-sizing:border-box}
.mbk-page *{box-sizing:border-box}
.mbk-top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:16px}
.mbk-title{display:flex;align-items:center;gap:10px;margin:0;font-size:24px;line-height:1.3;font-weight:700;letter-spacing:.01em}
.mbk-title-mark{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary);flex-shrink:0}
.mbk-sub{margin:7px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px}
.mbk-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.mbk-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:34px;padding:0 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s,opacity .15s}
.mbk-btn:hover{background:var(--dsw-alias-bg-layer-2)}
.mbk-btn:disabled{opacity:.5;cursor:not-allowed}
.mbk-btn:focus-visible,.mbk-in:focus-visible,.mbk-ta:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.mbk-btn-primary{background:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base)}
.mbk-btn-primary:hover{background:var(--dsw-alias-label-primary);opacity:.89}
.mbk-btn-danger{color:#d14343;border-color:color-mix(in srgb,#d14343 32%,var(--dsw-alias-border-l1))}
.mbk-btn-danger:hover{background:color-mix(in srgb,#d14343 8%,var(--dsw-alias-bg-layer-1))}
.mbk-btn-quiet{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary);padding:0 10px}
.mbk-btn-quiet:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.mbk-btn-sm{min-height:30px;padding:0 11px;font-size:12px}
.mbk-panel{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:14px;padding:18px 20px;margin-bottom:14px}
.mbk-stats{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.mbk-stat{display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}
.mbk-stat b{color:var(--dsw-alias-label-primary);font-size:13px}
.mbk-local{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:11px;color:var(--dsw-alias-label-secondary);font-size:12px}
.mbk-local code{padding:2px 7px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px;overflow-wrap:anywhere}
.mbk-auto{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-top:14px;padding-top:14px;border-top:1px solid var(--dsw-alias-border-l1)}
.mbk-auto-text{flex:1 1 420px;min-width:0}
.mbk-auto-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
.mbk-auto-state{padding:1px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;font-weight:500;line-height:1.6}
.mbk-auto-on{background:color-mix(in srgb,#2b8a78 14%,var(--dsw-alias-bg-layer-1));color:color-mix(in srgb,#1e7565 82%,var(--dsw-alias-label-primary))}
.mbk-auto-desc{margin-top:5px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.7}
.mbk-switch{display:inline-flex;align-items:center;gap:8px;flex:0 0 auto;cursor:pointer;font-size:12px;color:var(--dsw-alias-label-secondary);user-select:none}
.mbk-switch input{position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.mbk-switch-track{position:relative;display:inline-block;width:36px;height:20px;border-radius:999px;background:var(--dsw-alias-border-l1);transition:background .15s}
.mbk-switch-thumb{position:absolute;left:3px;top:3px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-bg-layer-1);box-shadow:0 1px 3px rgba(0,0,0,.22);transition:transform .15s}
.mbk-switch input:checked + .mbk-switch-track{background:var(--dsw-alias-brand-primary)}
.mbk-switch input:checked + .mbk-switch-track .mbk-switch-thumb{transform:translateX(16px)}
.mbk-switch input:focus-visible + .mbk-switch-track{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.mbk-switch input:disabled + .mbk-switch-track{opacity:.55}
.mbk-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.mbk-search-wrap{position:relative;flex:1 1 280px;min-width:220px}
.mbk-search{width:100%;height:42px;padding:0 40px 0 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px}
.mbk-search::placeholder,.mbk-in::placeholder,.mbk-ta::placeholder{color:var(--dsw-alias-label-secondary);opacity:.72}
.mbk-search-clear{position:absolute;right:6px;top:6px;width:30px;height:30px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:18px;line-height:1;cursor:pointer}
.mbk-search-clear:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.mbk-tabs{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:12px}
.mbk-tab{min-height:31px;padding:0 12px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer}
.mbk-tab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.mbk-tab-active{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-weight:600}
.mbk-tab-active:hover{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);opacity:.9}
.mbk-card{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:14px;padding:19px 21px;margin-bottom:13px}
.mbk-forgotten{opacity:.76}
.mbk-card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}
.mbk-term-line{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap;min-width:0}
.mbk-term{font-size:19px;line-height:1.35;font-weight:700;overflow-wrap:anywhere}
.mbk-meta{color:var(--dsw-alias-label-secondary);font-size:12px;white-space:nowrap;padding-top:5px}
.mbk-aliases{margin-top:5px;color:var(--dsw-alias-label-secondary);font-size:13px;overflow-wrap:anywhere}
.mbk-tags{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:10px}
.mbk-badge{display:inline-flex;align-items:center;min-height:23px;padding:1px 9px;border-radius:999px;font-size:12px;line-height:1.5;font-weight:500;white-space:nowrap}
.mbk-tone-owner{background:color-mix(in srgb,#2b8a78 14%,var(--dsw-alias-bg-layer-1));color:color-mix(in srgb,#1e7565 82%,var(--dsw-alias-label-primary))}
.mbk-tone-ok{background:color-mix(in srgb,#2f7ac4 13%,var(--dsw-alias-bg-layer-1));color:color-mix(in srgb,#2469ad 82%,var(--dsw-alias-label-primary))}
.mbk-tone-warn{background:color-mix(in srgb,#c48616 15%,var(--dsw-alias-bg-layer-1));color:color-mix(in srgb,#a56b08 82%,var(--dsw-alias-label-primary))}
.mbk-tone-cat{background:color-mix(in srgb,#8660c9 13%,var(--dsw-alias-bg-layer-1));color:color-mix(in srgb,#6d49ad 82%,var(--dsw-alias-label-primary))}
.mbk-tone-new{background:color-mix(in srgb,#2b8a78 12%,var(--dsw-alias-bg-layer-1));color:color-mix(in srgb,#1e7565 82%,var(--dsw-alias-label-primary))}
.mbk-tone-neutral,.mbk-tone-muted{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.mbk-preview{margin:11px 0 0;font-size:14.5px;line-height:1.7;overflow-wrap:anywhere;white-space:pre-wrap}
.mbk-card-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:15px}
.mbk-delete-confirm{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:#c43c3c;font-size:12px}
.mbk-senses{margin-top:12px;display:flex;flex-direction:column;gap:9px}
.mbk-sense{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:12px 14px;background:var(--dsw-alias-bg-base)}
.mbk-sense-ref{background:var(--dsw-alias-bg-layer-2)}
.mbk-sense-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:7px}
.mbk-sense-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);margin-right:2px}
.mbk-detail{display:flex;gap:7px;margin-top:5px;font-size:13px;line-height:1.65;overflow-wrap:anywhere;white-space:pre-wrap}
.mbk-detail b{flex:0 0 auto;color:var(--dsw-alias-label-secondary);font-weight:500}
.mbk-detail-id{margin-top:8px;color:var(--dsw-alias-label-secondary);font-size:11px;opacity:.8;overflow-wrap:anywhere}
.mbk-source{margin-top:4px;color:var(--dsw-alias-label-secondary);font-size:12px;overflow-wrap:anywhere}
.mbk-empty{padding:40px 16px;text-align:center;color:var(--dsw-alias-label-secondary);border:1px dashed var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1)}
.mbk-empty b{display:block;color:var(--dsw-alias-label-primary);font-size:15px;margin-bottom:5px}
.mbk-editor{position:relative;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,var(--dsw-alias-bg-layer-1));border-radius:14px;padding:20px 21px;margin-bottom:15px;scroll-margin-top:24px}
.mbk-editor-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:4px}
.mbk-editor-title{margin:0;font-size:18px;line-height:1.4;font-weight:700;overflow-wrap:anywhere}
.mbk-editor-hint{margin:0 0 13px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.65}
.mbk-readonly{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 14px;padding:10px 13px;margin-bottom:14px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);font-size:12px}
.mbk-readonly span{display:block;color:var(--dsw-alias-label-secondary);font-size:11px;margin-bottom:1px}
.mbk-readonly b{font-weight:500;overflow-wrap:anywhere}
.mbk-form-error{margin:0 0 12px;padding:8px 11px;border-radius:8px;background:color-mix(in srgb,#d14343 10%,var(--dsw-alias-bg-layer-1));color:#c43c3c;font-size:13px;line-height:1.6}
.mbk-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.mbk-field label,.mbk-label{display:block;color:var(--dsw-alias-label-primary);font-size:12px;font-weight:600;line-height:1.5}
.mbk-field label small,.mbk-label small{font-weight:400;color:var(--dsw-alias-label-secondary)}
.mbk-in,.mbk-ta{display:block;width:100%;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13.5px;line-height:1.6;padding:8px 11px;transition:border-color .15s}
.mbk-in{height:38px}
.mbk-ta{min-height:39px;resize:vertical;overflow:hidden}
.mbk-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 14px}
.mbk-form-block{margin-bottom:13px}
.mbk-senses-title{margin:16px 0 8px;font-size:14px;font-weight:700}
.mbk-edit-sense{display:flex;flex-direction:column;gap:9px;background:var(--dsw-alias-bg-layer-1);padding:13px 14px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1)}
.mbk-edit-sense-ref{background:var(--dsw-alias-bg-layer-2)}
.mbk-edit-sense-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.mbk-mini-meta{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px 12px;margin-top:3px;padding:8px 10px;border-radius:7px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.6}
.mbk-mini-meta b{display:block;color:var(--dsw-alias-label-secondary);font-weight:400;opacity:.82}
.mbk-mini-meta span{color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.mbk-editor-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:15px;padding-top:13px;border-top:1px solid var(--dsw-alias-border-l1)}
.mbk-editor-note{color:var(--dsw-alias-label-secondary);font-size:12px;margin-left:2px}
.mbk-add-senses{display:flex;gap:8px;flex-wrap:wrap;margin-top:9px}
.mbk-toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:80;max-width:min(560px,calc(100vw - 32px));padding:10px 18px;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.22);font-size:13px;line-height:1.55;color:#fff;background:#1c7d63}
.mbk-toast-error{background:#b83b3b}
.mbk-loading{padding:34px 12px;color:var(--dsw-alias-label-secondary);font-size:13px}
.mbk-error-box{padding:12px 14px;border-radius:10px;background:color-mix(in srgb,#d14343 9%,var(--dsw-alias-bg-layer-1));color:#c43c3c;font-size:13px;margin-bottom:12px}
@media(max-width:760px){.mbk-page{padding:20px 16px 56px}.mbk-grid2{grid-template-columns:1fr}.mbk-readonly{grid-template-columns:repeat(2,minmax(0,1fr))}.mbk-mini-meta{grid-template-columns:1fr 1fr}.mbk-title{font-size:21px}}
`

    function installStyles() {
      const existing = document.getElementById(STYLE_ID)
      if (existing) existing.remove()
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      document.head.appendChild(style)
      return () => {
        if (style.parentNode) style.remove()
      }
    }

    function Icon(props) {
      const size = props && props.size ? props.size : 19
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'M4.5 5.5c2.7-.9 5.2-.4 7.5 1.3 2.3-1.7 4.8-2.2 7.5-1.3v12.3c-2.7-.9-5.2-.4-7.5 1.2-2.3-1.6-4.8-2.1-7.5-1.2z' }),
        h('path', { d: 'M12 6.8v12.2M7.5 9.2c1.1-.1 2 .1 2.8.5M7.5 12.4c1.1-.1 2 .1 2.8.5M13.7 9.7c.8-.4 1.7-.6 2.8-.5M13.7 12.9c.8-.4 1.7-.6 2.8-.5' }))
    }

    function AutoArea(props) {
      const { value, onChange, className, ...rest } = props
      const ref = useRef(null)
      const resize = useCallback(() => {
        const el = ref.current
        if (!el) return
        el.style.height = 'auto'
        el.style.height = Math.max(39, el.scrollHeight + 2) + 'px'
      }, [])
      useEffect(() => {
        resize()
      }, [value, resize])
      return h('textarea', Object.assign({}, rest, {
        ref,
        rows: 1,
        value: value || '',
        className: 'mbk-ta' + (className ? ' ' + className : ''),
        onChange: (event) => {
          if (onChange) onChange(event.target.value)
          requestAnimationFrame(resize)
        },
      }))
    }

    let keySeed = 0
    function nextKey() {
      keySeed += 1
      return 'draft-' + Date.now() + '-' + keySeed
    }

    function blankSense(kind) {
      return {
        _key: nextKey(),
        kind: kind === 'original' ? 'original' : 'meme',
        meaning: '',
        usage: '',
        origin: '',
        examples: '',
        avoidWhen: '',
      }
    }

    function toDraft(entry, expectedUpdatedAt) {
      return {
        id: entry.id,
        term: entry.term || '',
        category: entry.category || '',
        aliases: (entry.aliases || []).join('\n'),
        expectedUpdatedAt,
        existing: { status: entry.status, createdAt: entry.createdAt, updatedAt: entry.updatedAt },
        senses: (entry.senses || []).map((sense) => Object.assign({}, sense, {
          _key: nextKey(),
          examples: (sense.examples || []).join('\n'),
          avoidWhen: (sense.avoidWhen || []).join('\n'),
        })),
      }
    }

    function draftSensesForSave(senses) {
      return senses.map((sense) => {
        const kind = sense.kind === 'original' ? 'original' : 'meme'
        if (kind === 'original') {
          return sense.id
            ? { id: sense.id, kind, meaning: sense.meaning || '' }
            : { kind, meaning: sense.meaning || '' }
        }
        const out = {
          kind: 'meme',
          meaning: sense.meaning || '',
          usage: sense.usage || '',
          origin: sense.origin || '',
          examples: sense.examples || '',
          avoidWhen: sense.avoidWhen || '',
        }
        if (sense.id) out.id = sense.id
        return out
      })
    }

    function renderSenseView(sense) {
      const status = effectiveStatus(sense)
      const original = sense.kind === 'original'
      const details = []
      if (!original) {
        if (sense.usage) details.push(['用法 / 语气', sense.usage])
        if (sense.origin) details.push(['出处', sense.origin])
        if (sense.examples && sense.examples.length) details.push(['例子', sense.examples.join('\n')])
        if (sense.avoidWhen && sense.avoidWhen.length) details.push(['什么时候别这么理解', sense.avoidWhen.join('\n')])
      }
      return h('div', { key: sense.id || nextKey(), className: 'mbk-sense' + (original ? ' mbk-sense-ref' : '') },
        h('div', { className: 'mbk-sense-head' },
          h('span', { className: 'mbk-sense-title' }, original ? '字面本义' : '梗义 / 解释'),
          h(Badge, { tone: statusInfo(status).tone }, statusInfo(status).label)),
        h('div', { className: 'mbk-detail' }, h('b', null, original ? '意思：' : '意思：'), h('span', null, sense.meaning || '—')),
        details.map(([label, text]) => h('div', { key: label, className: 'mbk-detail' }, h('b', null, label + '：'), h('span', null, text))),
        !original && sense.sources && sense.sources.length
          ? h('div', { className: 'mbk-source' }, '来源：' + sense.sources.map((src) => (src.kind === 'owner' ? (src.title || '主人确认') : (src.title || src.url || src.id))).filter(Boolean).join('；'))
          : null,
        h('div', { className: 'mbk-detail-id' }, '义项编号 ' + (sense.id || '保存后生成') + ' · 更新于 ' + formatTime(sense.updatedAt || sense.createdAt)))
    }

    function MemeBookApp(props) {
      const connection = props.connection
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(false)
      const [autoSaving, setAutoSaving] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState(null)
      const [query, setQuery] = useState('')
      const [filter, setFilter] = useState('all')
      const [expandedId, setExpandedId] = useState('')
      const [editing, setEditing] = useState(null)
      const [deletingId, setDeletingId] = useState('')
      const [section, setSection] = useState('entries')
      const [socialBusy, setSocialBusy] = useState(false)
      const [styleScope, setStyleScope] = useState('global')
      const [styleValue, setStyleValue] = useState('balanced')
      const [reviewEditId, setReviewEditId] = useState('')
      const [reviewDraft, setReviewDraft] = useState({ meaning: '', usage: '', origin: '', note: '' })
      const [reviewFilter, setReviewFilter] = useState('pending')
      const [packText, setPackText] = useState('')
      const [packReplace, setPackReplace] = useState(false)
      const [packPreview, setPackPreview] = useState(null)
      const editorRef = useRef(null)
      const mounted = useRef(true)

      const applyLibrary = (result) => {
        if (!result || result.ok !== true) throw new Error(result?.text || '读取梗本失败')
        setData({
          entries: Array.isArray(result.entries) ? result.entries : [],
          updatedAt: result.updatedAt || '',
          stats: result.stats || {},
          dataFile: result.dataFile || '',
          settings: { autoInject: result.settings?.autoInject === true },
          styles: result.styles || { global: 'balanced', presets: [] },
          scopes: Array.isArray(result.scopes) ? result.scopes : [],
          contributions: Array.isArray(result.contributions) ? result.contributions : [],
          pendingContributions: Number(result.pendingContributions || 0),
          packs: Array.isArray(result.packs) ? result.packs : [],
        })
        setError('')
      }

      useEffect(() => {
        let live = true
        mounted.current = true
        rpcCall(connection, 'list', {}).then((result) => {
          if (live) applyLibrary(result)
        }).catch((err) => {
          if (live) setError('读取梗本失败：' + messageOf(err))
        }).finally(() => {
          if (live) setLoading(false)
        })
        return () => {
          live = false
          mounted.current = false
        }
      }, [connection])

      useEffect(() => {
        if (!notice || notice.kind !== 'ok') return undefined
        const timer = setTimeout(() => setNotice(null), 4200)
        return () => clearTimeout(timer)
      }, [notice])

      const searchActive = Boolean(query.trim())
      const editingKey = editing ? (editing.id || 'new') : ''
      useEffect(() => {
        if (!editing) return undefined
        if (editing.id && !searchActive) return undefined
        const frame = requestAnimationFrame(() => {
          const el = editorRef.current
          if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'auto', block: 'start', inline: 'nearest' })
        })
        return () => cancelAnimationFrame(frame)
      }, [editingKey, searchActive])

      const fetchLibrary = async () => {
        const result = await rpcCall(connection, 'list', {})
        applyLibrary(result)
      }

      const runSocial = async (method, payload, fallback) => {
        if (socialBusy) return null
        setSocialBusy(true)
        setNotice(null)
        try {
          const result = await rpcCall(connection, method, payload)
          if (!result || result.ok !== true) {
            setNotice({ kind: 'error', text: (result && (result.text || result.message)) || fallback || '操作没有完成' })
            return null
          }
          setNotice({ kind: 'ok', text: result.text || result.message || fallback || '已完成' })
          try {
            await fetchLibrary()
          } catch (err) {
            setError('操作已完成，但刷新面板失败：' + messageOf(err))
          }
          return result
        } catch (err) {
          setNotice({ kind: 'error', text: (fallback || '操作失败') + '：' + messageOf(err) })
          return null
        } finally {
          setSocialBusy(false)
        }
      }

      const toggleAutoInject = async () => {
        if (autoSaving || busy || !data) return
        const next = !(data.settings?.autoInject === true)
        setAutoSaving(true)
        setNotice(null)
        try {
          const result = await rpcCall(connection, 'setAutoInject', { enabled: next })
          if (!result || result.ok !== true) {
            setNotice({ kind: 'error', text: (result && result.text) || '切换自动接梗参考失败' })
            return
          }
          const enabled = result.autoInject === true
          setData((prev) => prev ? Object.assign({}, prev, { settings: Object.assign({}, prev.settings || {}, { autoInject: enabled }) }) : prev)
          setNotice({ kind: 'ok', text: result.text || (enabled ? '已开启自动接梗参考' : '已关闭自动接梗参考') })
        } catch (err) {
          setNotice({ kind: 'error', text: '切换自动接梗参考失败：' + messageOf(err) })
        } finally {
          setAutoSaving(false)
        }
      }

      const refresh = async () => {
        if (busy) return
        setBusy(true)
        try {
          await fetchLibrary()
        } catch (err) {
          setError('读取梗本失败：' + messageOf(err))
        } finally {
          setBusy(false)
        }
      }

      const beginNew = () => {
        if (busy) return
        setNotice(null)
        setDeletingId('')
        setExpandedId('')
        setEditing({
          id: '', term: '', category: '', aliases: '', expectedUpdatedAt: data?.updatedAt || '', existing: null,
          senses: [blankSense('meme')],
        })
      }

      const beginEdit = (entry) => {
        if (busy) return
        setNotice(null)
        setDeletingId('')
        setExpandedId('')
        setEditing(toDraft(entry, data?.updatedAt || ''))
      }

      const patchDraft = (patch) => setEditing((prev) => (prev ? Object.assign({}, prev, patch) : prev))
      const patchSense = (key, patch) => setEditing((prev) => (prev ? Object.assign({}, prev, {
        senses: prev.senses.map((sense) => (sense._key === key ? Object.assign({}, sense, patch) : sense)),
      }) : prev))
      const removeSense = (key) => setEditing((prev) => (prev ? Object.assign({}, prev, {
        senses: prev.senses.filter((sense) => sense._key !== key),
      }) : prev))
      const addSense = (kind) => setEditing((prev) => (prev ? Object.assign({}, prev, {
        senses: prev.senses.concat([blankSense(kind)]),
      }) : prev))

      const saveDraft = async () => {
        if (!editing || busy) return
        setBusy(true)
        setNotice(null)
        try {
          const payload = {
            id: editing.id || undefined,
            expectedUpdatedAt: editing.expectedUpdatedAt,
            term: editing.term,
            category: editing.category,
            aliases: splitLines(editing.aliases),
            senses: draftSensesForSave(editing.senses),
          }
          const result = await rpcCall(connection, 'save', payload)
          if (!result || result.ok !== true) {
            setNotice({ kind: 'error', text: (result && result.text) || '保存失败，请检查填写内容。' })
            return
          }
          setEditing(null)
          setDeletingId('')
          setExpandedId('')
          setNotice({ kind: 'ok', text: result.text || '已保存' })
          try {
            await fetchLibrary()
          } catch (err) {
            setError('已保存，但刷新列表失败：' + messageOf(err))
          }
        } catch (err) {
          setNotice({ kind: 'error', text: '保存失败：' + messageOf(err) })
        } finally {
          setBusy(false)
        }
      }

      const confirmDelete = async (entry) => {
        if (!entry || busy) return
        setBusy(true)
        setNotice(null)
        try {
          const result = await rpcCall(connection, 'delete', { id: entry.id, expectedUpdatedAt: data?.updatedAt || '' })
          if (!result || result.ok !== true) {
            setNotice({ kind: 'error', text: (result && result.text) || '删除失败' })
            return
          }
          setDeletingId('')
          if (editing && editing.id === entry.id) setEditing(null)
          setNotice({ kind: 'ok', text: result.text || '已删除' })
          try {
            await fetchLibrary()
          } catch (err) {
            setError('已删除，但刷新列表失败：' + messageOf(err))
          }
        } catch (err) {
          setNotice({ kind: 'error', text: '删除失败：' + messageOf(err) })
        } finally {
          setBusy(false)
        }
      }

      const renderEditor = (key, inline) => {
        const draft = editing
        if (!draft) return null
        const isNew = !draft.id
        const title = isNew ? '新增词条' : '编辑词条「' + draft.term + '」'
        const existing = draft.existing
        return h('div', {
          key,
          ref: editorRef,
          className: 'mbk-editor' + (inline ? ' mbk-editor-inline' : ''),
          'aria-label': isNew ? '新增词条编辑区' : '编辑词条编辑区',
        },
          h('div', { className: 'mbk-editor-head' },
            h('h2', { className: 'mbk-editor-title' }, title),
            h(Badge, { tone: isNew ? 'new' : 'ok' }, isNew ? '新增' : '修改中')),
          h('p', { className: 'mbk-editor-hint' }, '保存后，新增或改动过的梗义记为主人确认，没改的义项保持原状；字面本义仍是参考义项。保存前自动备份。'),
          notice && notice.kind === 'error' ? h('div', { className: 'mbk-form-error', role: 'alert' }, notice.text) : null,
          isNew
            ? h('div', { className: 'mbk-readonly' }, h('div', null, h('span', null, '词条编号'), h('b', null, '保存后生成')), h('div', null, h('span', null, '状态'), h('b', null, '保存后生效')), h('div', null, h('span', null, '创建时间'), h('b', null, '—')), h('div', null, h('span', null, '更新时间'), h('b', null, '—')))
            : h('div', { className: 'mbk-readonly' },
              h('div', null, h('span', null, '词条编号'), h('b', null, draft.id)),
              h('div', null, h('span', null, '词条状态'), h('b', null, existing.status === 'forgotten' ? '已遗忘（保存后恢复有效）' : '有效词条')),
              h('div', null, h('span', null, '创建时间'), h('b', null, formatTime(existing.createdAt))),
              h('div', null, h('span', null, '最近更新'), h('b', null, formatTime(existing.updatedAt)))),
          h('div', { className: 'mbk-grid2 mbk-form-block' },
            h('div', { className: 'mbk-field' },
              h('label', { htmlFor: 'mbk-term' }, '规范写法 *'),
              h('input', { id: 'mbk-term', className: 'mbk-in', value: draft.term || '', placeholder: '例如：傻鱼', maxLength: 80, autoComplete: 'off', onChange: (event) => patchDraft({ term: event.target.value }) })),
            h('div', { className: 'mbk-field' },
              h('label', { htmlFor: 'mbk-category' }, '分类'),
              h('input', { id: 'mbk-category', className: 'mbk-in', value: draft.category || '', placeholder: '例如：谐音调侃', maxLength: 60, autoComplete: 'off', onChange: (event) => patchDraft({ category: event.target.value }) }))),
          h('div', { className: 'mbk-field mbk-form-block' },
            h('label', { htmlFor: 'mbk-aliases' }, '别名 / 谐音写法', h('small', null, '（一行一个，最多 12 个）')),
            h(AutoArea, { id: 'mbk-aliases', value: draft.aliases, placeholder: '每行写一个别名，例如：啥鱼', spellCheck: false, onChange: (value) => patchDraft({ aliases: value }) })),
          h('div', { className: 'mbk-senses-title' }, '义项（可保留多条，也可单独删除某一条）'),
          h('div', { className: 'mbk-senses' },
            draft.senses.map((sense, index) => {
              const original = sense.kind === 'original'
              const isExisting = Boolean(sense.id)
              const status = isExisting ? effectiveStatus(sense) : null
              return h('div', { key: sense._key, className: 'mbk-edit-sense' + (original ? ' mbk-edit-sense-ref' : '') },
                h('div', { className: 'mbk-edit-sense-top' },
                  h('div', { className: 'mbk-tags', style: { marginTop: 0 } },
                    h('span', { className: 'mbk-sense-title' }, '义项 ' + (index + 1)),
                    h(Badge, { tone: original ? 'neutral' : 'cat' }, original ? '字面本义' : '梗义 / 解释'),
                    status ? h(Badge, { tone: statusInfo(status).tone }, statusInfo(status).label) : null,
                    !isExisting ? h(Badge, { tone: 'new' }, '本次新增') : null),
                  h('button', { type: 'button', className: 'mbk-btn mbk-btn-danger mbk-btn-sm', disabled: busy, onClick: () => removeSense(sense._key) }, '移除这条')),
                original
                  ? h('div', { className: 'mbk-field' },
                    h('label', null, '字面 / 原领域意思 * ', h('small', null, '（只作字面参考，不会被当成玩梗）')),
                    h(AutoArea, { value: sense.meaning, placeholder: '例如：成语“以下犯上”指地位低的人冒犯地位高的人。', 'aria-label': '字面本义', onChange: (value) => patchSense(sense._key, { meaning: value }) }))
                  : h(React.Fragment, null,
                    h('div', { className: 'mbk-field' },
                      h('label', null, '意思 *'),
                      h(AutoArea, { value: sense.meaning, placeholder: '这个梗到底是什么意思、在调侃什么…；保留原意、对象和语气', 'aria-label': '意思', onChange: (value) => patchSense(sense._key, { meaning: value }) })),
                    h('div', { className: 'mbk-grid2' },
                      h('div', { className: 'mbk-field' },
                        h('label', null, '用法 / 语气'),
                        h(AutoArea, { value: sense.usage, placeholder: '什么情况下用、带什么态度…', 'aria-label': '用法 / 语气', onChange: (value) => patchSense(sense._key, { usage: value }) })),
                      h('div', { className: 'mbk-field' },
                        h('label', null, '出处 ', h('small', null, '（只知道才写）')),
                        h(AutoArea, { value: sense.origin, placeholder: '出自哪个视频、博主或事件…', 'aria-label': '出处', onChange: (value) => patchSense(sense._key, { origin: value }) }))),
                    h('div', { className: 'mbk-grid2' },
                      h('div', { className: 'mbk-field' },
                        h('label', null, '例子 ', h('small', null, '（一行一个，最多 4 个）')),
                        h(AutoArea, { value: sense.examples, placeholder: '例：烧鹅：啥鱼', 'aria-label': '例子', onChange: (value) => patchSense(sense._key, { examples: value }) })),
                      h('div', { className: 'mbk-field' },
                        h('label', null, '什么时候别这么理解 ', h('small', null, '（一行一个，最多 4 个）')),
                        h(AutoArea, { value: sense.avoidWhen, placeholder: '例：对方真的在问鱼的品种时', 'aria-label': '什么时候别这么理解', onChange: (value) => patchSense(sense._key, { avoidWhen: value }) })))),
                isExisting
                  ? h('div', { className: 'mbk-mini-meta' },
                    h('div', null, h('b', null, '义项编号'), h('span', null, sense.id)),
                    h('div', null, h('b', null, '更新时间'), h('span', null, formatTime(sense.updatedAt || sense.createdAt))),
                    h('div', null, h('b', null, '来源'), h('span', null, (sense.sources || []).map((src) => src.kind === 'owner' ? (src.title || '主人确认') : (src.title || src.url || src.id)).filter(Boolean).join('；') || '无来源记录')))
                  : h('div', { className: 'mbk-mini-meta' }, h('div', null, h('b', null, '义项编号'), h('span', null, '保存后生成')), h('div', null, h('b', null, '状态'), h('span', null, original ? '字面本义' : '主人确认 · 保存后生效')), h('div', null, h('b', null, '来源'), h('span', null, original ? '无来源记录' : '主人在管理页添加'))))
            })),
          h('div', { className: 'mbk-add-senses' },
            h('button', { type: 'button', className: 'mbk-btn mbk-btn-sm', disabled: busy, onClick: () => addSense('meme') }, '＋ 添加梗义'),
            h('button', { type: 'button', className: 'mbk-btn mbk-btn-sm', disabled: busy, onClick: () => addSense('original') }, '＋ 添加字面本义')),
          h('div', { className: 'mbk-editor-foot' },
            h('button', { type: 'button', className: 'mbk-btn mbk-btn-primary', disabled: busy, onClick: saveDraft }, busy ? '保存中…' : isNew ? '保存新词条' : '保存修改'),
            h('button', { type: 'button', className: 'mbk-btn', disabled: busy, onClick: () => { setEditing(null); setNotice(null) } }, '取消'),
            h('span', { className: 'mbk-editor-note' }, '取消不会写入梗本。')))
      }

      const renderEntry = (entry) => {
        if (editing && editing.id === entry.id && !searchActive) return renderEditor(entry.id, true)
        const tone = entryTone(entry)
        const senses = sortedSenses(entry)
        const primary = senses.find((s) => ['owner-confirmed', 'confirmed', 'pending'].includes(effectiveStatus(s))) || senses[0]
        const forgotten = entry.status === 'forgotten'
        const expanded = expandedId === entry.id
        const deleting = deletingId === entry.id
        return h('article', { key: entry.id, className: 'mbk-card' + (forgotten ? ' mbk-forgotten' : '') },
          h('div', { className: 'mbk-card-head' },
            h('div', { style: { minWidth: 0 } },
              h('div', { className: 'mbk-term-line' }, h('span', { className: 'mbk-term' }, entry.term)),
              entry.aliases && entry.aliases.length ? h('div', { className: 'mbk-aliases' }, '也叫：' + entry.aliases.join('、')) : null),
            h('div', { className: 'mbk-meta' }, '更新 ' + formatTime(entry.updatedAt || entry.createdAt))),
          h('div', { className: 'mbk-tags' },
            entry.category ? h(Badge, { tone: 'cat' }, entry.category) : null,
            h(Badge, { tone: tone.tone }, tone.label),
            h('span', { className: 'mbk-meta', style: { paddingTop: 0 } }, (entry.senses || []).length + ' 个义项')),
          primary ? h('p', { className: 'mbk-preview', style: { marginTop: 10 } }, primary.meaning) : null,
          expanded ? h('div', { className: 'mbk-senses' }, senses.map(renderSenseView)) : null,
          h('div', { className: 'mbk-card-actions' },
            h('button', { type: 'button', className: 'mbk-btn mbk-btn-sm', 'aria-expanded': expanded, onClick: () => setExpandedId(expanded ? '' : entry.id) }, expanded ? '收起全部信息' : '查看全部信息（' + senses.length + ' 个义项）'),
            deleting
              ? h('div', { className: 'mbk-delete-confirm' },
                h('span', null, '确认永久删除「' + entry.term + '」？删除前会自动备份旧文件。'),
                h('button', { type: 'button', className: 'mbk-btn mbk-btn-danger mbk-btn-sm', disabled: busy, onClick: () => confirmDelete(entry) }, busy ? '删除中…' : '确认永久删除'),
                h('button', { type: 'button', className: 'mbk-btn mbk-btn-sm', disabled: busy, onClick: () => setDeletingId('') }, '取消'))
              : h(React.Fragment, null,
                h('button', { type: 'button', className: 'mbk-btn mbk-btn-sm', disabled: busy, onClick: () => beginEdit(entry) }, '编辑'),
                h('button', { type: 'button', className: 'mbk-btn mbk-btn-danger mbk-btn-sm', disabled: busy, onClick: () => { setNotice(null); setExpandedId(''); if (editing && editing.id === entry.id) setEditing(null); setDeletingId(entry.id) } }, '删除整条'))))
      }

      const presets = data?.styles?.presets || []
      const scopes = data?.scopes || []
      const contributions = data?.contributions || []
      const selectedScope = scopes.find((item) => item.id === styleScope) || scopes[0] || { id: 'global', label: '全局公共', style: data?.styles?.global || 'balanced' }
      const pickStyleScope = (id) => {
        setStyleScope(id)
        const found = scopes.find((item) => item.id === id)
        setStyleValue(id === 'global' ? (data?.styles?.global || 'balanced') : ((found && (found.override || found.style)) || data?.styles?.global || 'balanced'))
      }
      const saveStyle = () => runSocial('setStyle', { scopeId: styleScope, style: styleValue }, '回复风格已保存')
      const clearStyle = () => runSocial('clearStyle', { scopeId: styleScope }, '已恢复跟随全局')
      const resetReview = () => { setReviewEditId(''); setReviewDraft({ meaning: '', usage: '', origin: '', note: '' }) }
      const reviewContribution = async (item, action, edited) => {
        const payload = { id: item.id, action, edits: {}, note: edited ? reviewDraft.note : '' }
        if (edited) payload.edits = { meaning: reviewDraft.meaning, usage: reviewDraft.usage, origin: reviewDraft.origin }
        const result = await runSocial('reviewContribution', payload, action === 'reject' ? '已驳回投稿' : '审核完成')
        if (result && result.ok === true) resetReview()
      }
      const previewCommunityPack = async () => {
        if (!String(packText || '').trim()) {
          setNotice({ kind: 'error', text: '先粘贴词库包 JSON，或选择一个 .json 文件。' })
          return
        }
        setPackPreview(null)
        const result = await runSocial('previewPack', { text: packText, replaceExisting: packReplace }, '词库包校验完成')
        if (result && result.ok === true) setPackPreview(result)
      }
      const importCommunityPack = async () => {
        if (!packPreview) {
          setNotice({ kind: 'error', text: '请先点「校验并预览」，看清将新增和跳过的内容后再导入。' })
          return
        }
        const result = await runSocial('importPack', { text: packText, replaceExisting: packReplace }, '词库包导入完成')
        if (result && result.ok === true) {
          setPackText('')
          setPackPreview(null)
          setPackReplace(false)
        }
      }
      const readPackFile = (event) => {
        const file = event.target.files && event.target.files[0]
        if (!file) return
        if (file.size > 12 * 1024 * 1024) {
          setNotice({ kind: 'error', text: '文件超过 12MB，词库包上限是 12MB。' })
          return
        }
        file.text().then((text) => {
          setPackText(text)
          setPackPreview(null)
          setNotice({ kind: 'ok', text: '已读取 ' + file.name + '，请点「校验并预览」。' })
        }).catch((err) => setNotice({ kind: 'error', text: '读取文件失败：' + messageOf(err) }))
      }

      const renderStyleSection = () => h('section', { className: 'mbk-panel', 'aria-label': '回复风格设置' },
        h('h2', { style: { margin: '0 0 6px', fontSize: 17 } }, '回复风格'),
        h('p', { className: 'mbk-sub', style: { margin: '0 0 14px' } }, '风格只影响自动参考和回复语气，不改词条事实；安全、尊重和不硬解释始终优先。优先级：当前会话 > 当前工作区 > 全局；QQ 私聊或群有自己的覆盖时优先于全局。'),
        h('div', { className: 'mbk-grid2 mbk-form-block' },
          h('div', { className: 'mbk-field' },
            h('label', { htmlFor: 'mbk-style-scope' }, '作用域'),
            h('select', { id: 'mbk-style-scope', className: 'mbk-in', value: styleScope, onChange: (event) => pickStyleScope(event.target.value) },
              scopes.map((item) => h('option', { key: item.id, value: item.id }, (item.label || item.id) + (item.id === 'global' ? '' : (item.styled ? ' · 已单独设置' : ' · 跟随全局')))))),
          h('div', { className: 'mbk-field' },
            h('label', { htmlFor: 'mbk-style-value' }, '回复风格'),
            h('select', { id: 'mbk-style-value', className: 'mbk-in', value: styleValue, onChange: (event) => setStyleValue(event.target.value) },
              presets.map((item) => h('option', { key: item.key, value: item.key }, item.label))))),
        h('div', { className: 'mbk-senses', style: { marginTop: 0, marginBottom: 14 } },
          presets.map((item) => h('div', { key: item.key, className: 'mbk-sense' + (styleValue === item.key ? '' : ' mbk-sense-ref'), style: { padding: '10px 12px' } },
            h('div', { className: 'mbk-sense-head', style: { marginBottom: 3 } }, h('span', { className: 'mbk-sense-title' }, item.label), h(Badge, { tone: styleValue === item.key ? 'ok' : 'neutral' }, styleValue === item.key ? '当前选择' : item.key)),
            h('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 } }, item.hint)))),
        h('div', { className: 'mbk-card-actions', style: { marginTop: 0 } },
          h('button', { type: 'button', className: 'mbk-btn mbk-btn-primary', disabled: socialBusy || busy, onClick: saveStyle }, socialBusy ? '保存中…' : '保存回复风格'),
          styleScope !== 'global' ? h('button', { type: 'button', className: 'mbk-btn', disabled: socialBusy || busy, onClick: clearStyle }, '跟随全局（清除单独设置）') : null),
        h('div', { className: 'mbk-auto-desc', style: { marginTop: 9 } }, '当前查看：' + (selectedScope.label || selectedScope.id) + '。群聊、私聊和工作区只会自动带上自己作用域＋公共层的参考，不会串用其他群的黑话。'),
        h('div', { className: 'mbk-toolbar', style: { marginTop: 14, marginBottom: 0 } }, scopes.filter((item) => item.id !== 'global').map((item) => h('span', { key: item.id, className: 'mbk-stat' }, (item.label || item.id) + ' · ', h('b', null, (presets.find((p) => p.key === item.style) || {}).label || item.style || 'balanced')))))

      const contribKind = { correction: '纠错', addition: '新词推荐', supplement: '补充信息' }
      const contribStatus = { pending: { label: '待审核', tone: 'warn' }, approved: { label: '已通过', tone: 'owner' }, rejected: { label: '已驳回', tone: 'neutral' } }
      const shownContributions = contributions.filter((item) => reviewFilter === 'all' || item.status === 'pending')
      const renderContributionsSection = () => h('section', { className: 'mbk-panel', 'aria-label': '投稿审核' },
        h('h2', { style: { margin: '0 0 6px', fontSize: 17 } }, '投稿审核'),
        h('p', { className: 'mbk-sub', style: { margin: '0 0 12px' } }, '群友投稿只进入待审核区，不会直接改正式梗本，也不能覆盖主人确认的解释。这里保存的投稿来源只留在本地；通过后正文不带提交者 QQ 号。'),
        h('div', { className: 'mbk-tabs', role: 'tablist', 'aria-label': '投稿筛选' },
          [['pending', '待审核 ' + data.pendingContributions], ['all', '全部记录 ' + contributions.length]].map(([value, label]) => h('button', { key: value, type: 'button', role: 'tab', 'aria-selected': reviewFilter === value, className: 'mbk-tab' + (reviewFilter === value ? ' mbk-tab-active' : ''), onClick: () => setReviewFilter(value) }, label))),
        shownContributions.length ? shownContributions.slice().reverse().map((item) => {
          const info = contribStatus[item.status] || { label: item.status, tone: 'neutral' }
          const editingThis = reviewEditId === item.id
          return h('article', { key: item.id, className: 'mbk-card', style: { marginBottom: 11, padding: '15px 16px' } },
            h('div', { className: 'mbk-card-head' },
              h('div', { className: 'mbk-term-line' }, h('span', { className: 'mbk-term', style: { fontSize: 17 } }, item.term), h(Badge, { tone: 'cat' }, contribKind[item.kind] || item.kind), h(Badge, { tone: info.tone }, info.label)),
              h('div', { className: 'mbk-meta', style: { paddingTop: 0 } }, formatTime(item.createdAt))),
            h('div', { className: 'mbk-aliases' }, '提交者：' + (item.submitter && item.submitter.name || '匿名群友') + '（' + (item.submitter && item.submitter.platform || 'local') + ' ' + (item.submitter && item.submitter.id || 'local') + '） · 作用域：' + (item.scopeId || 'global') + (item.aliases && item.aliases.length ? ' · 别名：' + item.aliases.join('、') : '')),
            item.meaning ? h('div', { className: 'mbk-detail' }, h('b', null, '解释：'), h('span', null, item.meaning)) : null,
            item.usage ? h('div', { className: 'mbk-detail' }, h('b', null, '用法：'), h('span', null, item.usage)) : null,
            item.origin ? h('div', { className: 'mbk-detail' }, h('b', null, '出处：'), h('span', null, item.origin)) : null,
            item.examples && item.examples.length ? h('div', { className: 'mbk-detail' }, h('b', null, '例子：'), h('span', null, item.examples.join('\n'))) : null,
            item.note ? h('div', { className: 'mbk-detail' }, h('b', null, '备注：'), h('span', null, item.note)) : null,
            item.reviewNote ? h('div', { className: 'mbk-detail' }, h('b', null, '审核备注：'), h('span', null, item.reviewNote)) : null,
            item.applied ? h('div', { className: 'mbk-source' }, '通过后合并内容：' + ((item.applied.fields || []).join('、') || '无')) : null,
            item.status === 'pending' ? (editingThis
              ? h('div', { style: { marginTop: 12, display: 'flex', flexDirection: 'column', gap: 9 } },
                h('div', { className: 'mbk-field' }, h('label', null, '修改后的解释 ', h('small', null, '（补充信息可留空）')), h(AutoArea, { value: reviewDraft.meaning, 'aria-label': '修改后的解释', onChange: (value) => setReviewDraft((prev) => Object.assign({}, prev, { meaning: value })) })),
                h('div', { className: 'mbk-grid2' },
                  h('div', { className: 'mbk-field' }, h('label', null, '用法'), h(AutoArea, { value: reviewDraft.usage, 'aria-label': '修改后的用法', onChange: (value) => setReviewDraft((prev) => Object.assign({}, prev, { usage: value })) })),
                  h('div', { className: 'mbk-field' }, h('label', null, '出处'), h(AutoArea, { value: reviewDraft.origin, 'aria-label': '修改后的出处', onChange: (value) => setReviewDraft((prev) => Object.assign({}, prev, { origin: value })) }))),
                h('div', { className: 'mbk-field' }, h('label', null, '审核备注 ', h('small', null, '（仅本地，可选）')), h('input', { className: 'mbk-in', value: reviewDraft.note, maxLength: 200, 'aria-label': '审核备注', onChange: (event) => setReviewDraft((prev) => Object.assign({}, prev, { note: event.target.value })) })),
                h('div', { className: 'mbk-card-actions', style: { marginTop: 0 } },
                  h('button', { type: 'button', className: 'mbk-btn mbk-btn-primary mbk-btn-sm', disabled: socialBusy || busy, onClick: () => reviewContribution(item, 'approve', true) }, socialBusy ? '处理中…' : '确认修改并通过'),
                  h('button', { type: 'button', className: 'mbk-btn mbk-btn-sm', disabled: socialBusy || busy, onClick: resetReview }, '取消修改')))
              : h('div', { className: 'mbk-card-actions' },
                h('button', { type: 'button', className: 'mbk-btn mbk-btn-primary mbk-btn-sm', disabled: socialBusy || busy, onClick: () => reviewContribution(item, 'approve', false) }, '通过并入正式库'),
                h('button', { type: 'button', className: 'mbk-btn mbk-btn-sm', disabled: socialBusy || busy, onClick: () => { setReviewEditId(item.id); setReviewDraft({ meaning: item.meaning || '', usage: item.usage || '', origin: item.origin || '', note: '' }); setNotice(null) } }, '修改后通过'),
                h('button', { type: 'button', className: 'mbk-btn mbk-btn-danger mbk-btn-sm', disabled: socialBusy || busy, onClick: () => reviewContribution(item, 'reject', false) }, '驳回'))) : null)
        }) : h('div', { className: 'mbk-empty', style: { padding: '26px 14px' } }, h('b', null, reviewFilter === 'pending' ? '没有待审核的投稿' : '还没有投稿记录'), 'QQ 群友可以用 /补梗、/投稿、/纠错 投稿；审核通过后才会写进正式库。'))

      const renderPacksSection = () => h('section', { className: 'mbk-panel', 'aria-label': '社区词库包' },
        h('h2', { style: { margin: '0 0 6px', fontSize: 17 } }, '社区词库包'),
        h('p', { className: 'mbk-sub', style: { margin: '0 0 12px' } }, '可选导入公开的 JSON 词库包；不会自动下载或内置第三方数据。只补公共层缺失内容，不覆盖主人确认、已有解释或私有词条；导入和更新前自动备份旧文件。来源不清或没有声明许可证的包会被拒绝。'),
        h('div', { className: 'mbk-field mbk-form-block' },
          h('label', { htmlFor: 'mbk-pack-file' }, '选择本地词库包文件', h('small', null, '（.json，最多 12MB；只在本机读取）')),
          h('input', { id: 'mbk-pack-file', className: 'mbk-in', type: 'file', accept: '.json,application/json', onChange: readPackFile })),
        h('div', { className: 'mbk-field mbk-form-block' },
          h('label', { htmlFor: 'mbk-pack-text' }, '或粘贴词库包 JSON'),
          h(AutoArea, { id: 'mbk-pack-text', value: packText, placeholder: '{"format":"dsh-meme-book-pack","version":1,"id":"example-pack","name":"示例社区词库","packVersion":"1.0.0","license":"CC-BY-4.0","entries":[{"term":"示例梗","meaning":"示例解释"}]}', spellCheck: false, onChange: (value) => { setPackText(value); setPackPreview(null) } })),
        h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, marginBottom: 12, cursor: 'pointer' } },
          h('input', { type: 'checkbox', checked: packReplace, onChange: (event) => { setPackReplace(event.target.checked); setPackPreview(null) } }),
          '导入的是同名包的新版本时，替换旧包未编辑的条目（本地改过的条目保留）'),
        h('div', { className: 'mbk-card-actions', style: { marginTop: 0 } },
          h('button', { type: 'button', className: 'mbk-btn', disabled: socialBusy || busy || !packText.trim(), onClick: previewCommunityPack }, socialBusy ? '处理中…' : '校验并预览'),
          h('button', { type: 'button', className: 'mbk-btn mbk-btn-primary', disabled: socialBusy || busy || !packPreview, onClick: importCommunityPack }, socialBusy ? '处理中…' : '确认导入词库包')),
        packPreview ? h('div', { className: 'mbk-sense', style: { marginTop: 13 } },
          h('div', { className: 'mbk-sense-head' }, h('span', { className: 'mbk-sense-title' }, '导入预览'), h(Badge, { tone: 'ok' }, packPreview.pack.name + ' ' + packPreview.pack.packVersion)),
          h('div', { className: 'mbk-detail' }, h('b', null, '许可证：'), h('span', null, packPreview.pack.license)),
          h('div', { className: 'mbk-detail' }, h('b', null, '数量：'), h('span', null, '原始 ' + packPreview.pack.rawCount + ' 条，有效 ' + packPreview.pack.valid + ' 条，合并重复写法 ' + packPreview.pack.duplicates + ' 条，跳过无效 ' + packPreview.pack.invalid + ' 条')),
          h('div', { className: 'mbk-detail' }, h('b', null, '计划：'), h('span', null, '新增 ' + packPreview.wouldImport + ' 条，跳过同名 ' + packPreview.wouldSkip + ' 条' + (packPreview.replaceExisting ? '，替换旧包未编辑条目 ' + packPreview.wouldReplaceEntries + ' 条，保留本地编辑 ' + packPreview.wouldKeepLocallyEdited + ' 条' : ''))),
          packPreview.addSample && packPreview.addSample.length ? h('div', { className: 'mbk-detail' }, h('b', null, '将新增：'), h('span', null, packPreview.addSample.map((x) => x.term + '（' + x.senses + ' 个义项）').join('、'))) : null,
          packPreview.conflicts && packPreview.conflicts.length ? h('div', { className: 'mbk-detail' }, h('b', null, '将跳过：'), h('span', null, packPreview.conflicts.slice(0, 10).map((x) => x.term + '：' + x.reason).join('\n'))) : null,
          packPreview.warnings && packPreview.warnings.length ? h('div', { className: 'mbk-detail' }, h('b', null, '校验提醒：'), h('span', null, packPreview.warnings.join('\n'))) : null) : null,
        h('div', { className: 'mbk-senses-title' }, '已安装的词库包（' + data.packs.length + '）'),
        data.packs.length ? data.packs.map((pack) => h('div', { key: pack.id, className: 'mbk-sense', style: { marginBottom: 9 } },
          h('div', { className: 'mbk-sense-head' }, h('span', { className: 'mbk-sense-title' }, pack.name), h(Badge, { tone: 'ok' }, pack.packVersion), h(Badge, { tone: 'neutral' }, pack.id)),
          h('div', { className: 'mbk-source' }, '许可证 ' + pack.license + ' · 导入 ' + pack.importedCount + ' 条 · 跳过 ' + pack.skippedCount + ' 条 · ' + formatTime(pack.importedAt) + (pack.detachedEditedCount ? ' · 保留了 ' + pack.detachedEditedCount + ' 条本地编辑' : '')),
          pack.source ? h('div', { className: 'mbk-source' }, '来源：' + pack.source) : null,
          h('div', { className: 'mbk-card-actions', style: { marginTop: 9 } }, h('button', { type: 'button', className: 'mbk-btn mbk-btn-danger mbk-btn-sm', disabled: socialBusy || busy, onClick: () => runSocial('removePack', { id: pack.id }, '词库包已移除') }, '移除整个词库包')))) : h('div', { className: 'mbk-auto-desc' }, '还没有导入任何社区词库包。'))

      const entries = data?.entries || []
      const stats = data?.stats || {}
      const needle = query.trim().toLowerCase()
      const sorted = entries.slice().sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
      const counts = {
        all: sorted.length,
        active: sorted.filter((e) => e.status !== 'forgotten').length,
        forgotten: sorted.filter((e) => e.status === 'forgotten').length,
      }
      const visible = sorted.filter((entry) => {
        if (filter === 'active' && entry.status === 'forgotten') return false
        if (filter === 'forgotten' && entry.status !== 'forgotten') return false
        return matchesQuery(entry, needle)
      })
      const showTopEditor = Boolean(editing && (editing.id === '' || searchActive))
      const tabs = [['all', '全部 ' + counts.all], ['active', '有效 ' + counts.active], ['forgotten', '已遗忘 ' + counts.forgotten]]

      return h('div', { className: 'mbk-scroll' },
        h('div', { className: 'mbk-page' },
        h('header', { className: 'mbk-top' },
          h('div', null,
            h('h1', { className: 'mbk-title' }, h('span', { className: 'mbk-title-mark' }, h(Icon, { size: 20 })), '梗本'),
            h('p', { className: 'mbk-sub' }, '本地优先的中文梗与黑话手册。保留原意、语气和禁忌语境；数据只保存在这台电脑上。')),
          h('div', { className: 'mbk-actions' },
            h('button', { type: 'button', className: 'mbk-btn', disabled: busy || loading, onClick: refresh }, busy ? '处理中…' : '刷新'),
            h('button', { type: 'button', className: 'mbk-btn mbk-btn-primary', disabled: busy || loading || Boolean(editing), onClick: beginNew }, '＋ 新增词条'))),
        showTopEditor ? renderEditor('editor-top', false) : null,
        loading && !data
          ? h('div', { className: 'mbk-panel mbk-loading' }, '正在读取本地梗本…')
          : !data
            ? h('div', { className: 'mbk-error-box', role: 'alert' }, error || '读取梗本失败') + ''
            : h(React.Fragment, null,
              h('section', { className: 'mbk-panel', 'aria-label': '梗本概况' },
                h('div', { className: 'mbk-stats', style: { marginTop: 0 } },
                  h('span', { className: 'mbk-stat' }, '有效词条 ', h('b', null, String(stats.entries ?? counts.active))),
                  h('span', { className: 'mbk-stat' }, '主人确认 ', h('b', null, String(stats.owner ?? 0))),
                  h('span', { className: 'mbk-stat' }, '已确认 ', h('b', null, String(stats.confirmed ?? 0))),
                  h('span', { className: 'mbk-stat' }, '字面本义 ', h('b', null, String(stats.originalSenses ?? 0))),
                  h('span', { className: 'mbk-stat' }, '已遗忘词条 ', h('b', null, String(stats.forgotten ?? counts.forgotten)))),
                h('div', { className: 'mbk-local' },
                  h('span', null, '数据文件'),
                  h('code', null, data.dataFile || 'meme-library.json'),
                  data.updatedAt ? h('span', null, '· 最近更新 ' + formatTime(data.updatedAt)) : null)),
                h('div', { className: 'mbk-auto' },
                  h('div', { className: 'mbk-auto-text' },
                    h('div', { className: 'mbk-auto-title' }, '自动接梗参考',
                      h('span', { className: 'mbk-auto-state' + (data.settings?.autoInject === true ? ' mbk-auto-on' : '') }, data.settings?.autoInject === true ? '已开启' : '已关闭')),
                    h('div', { className: 'mbk-auto-desc' }, '默认关闭，DSH 和 QQ 共用这个开关。开启后，每轮回复前会按当前消息自动查本地梗本，只带少量相关参考：主人确认优先，视频自动学习只作参考；同音候选和资料较少的低热条目只在对方明显问梗时才附上；纯笑声、附和不会触发。只影响自动参考，手动查梗、教梗和忘梗不变。')),
                  h('label', { className: 'mbk-switch' },
                    h('input', { type: 'checkbox', role: 'switch', 'aria-label': '自动接梗参考开关', 'aria-checked': data.settings?.autoInject === true ? 'true' : 'false', checked: data.settings?.autoInject === true, disabled: autoSaving || busy, onChange: toggleAutoInject }),
                    h('span', { className: 'mbk-switch-track' }, h('span', { className: 'mbk-switch-thumb' })),
                    h('span', { className: 'mbk-switch-text' }, autoSaving ? '保存中…' : (data.settings?.autoInject === true ? '已开启' : '已关闭')))),
              error ? h('div', { className: 'mbk-error-box', role: 'alert' }, error) : null,
              h('div', { className: 'mbk-tabs mbk-nav', role: 'tablist', 'aria-label': '梗本功能分区' },
                [['entries', '公共词条 ' + counts.all], ['style', '回复风格'], ['contributions', '投稿审核 ' + (data.pendingContributions || 0)], ['packs', '社区词库包 ' + (data.packs || []).length]].map(([value, label]) => h('button', { key: value, type: 'button', role: 'tab', 'aria-selected': section === value, className: 'mbk-tab' + (section === value ? ' mbk-tab-active' : ''), onClick: () => { setSection(value); setNotice(null); if (value !== 'entries') { setEditing(null); setDeletingId('') } } }, label))),
              section === 'style' ? renderStyleSection()
                : section === 'contributions' ? renderContributionsSection()
                  : section === 'packs' ? renderPacksSection()
                    : h(React.Fragment, null,
                      h('div', { className: 'mbk-toolbar' },
                        h('div', { className: 'mbk-search-wrap' },
                          h('input', { className: 'mbk-search', type: 'search', value: query, placeholder: '搜索公共词条、别名、分类、含义、用法、例子…', 'aria-label': '搜索词条', spellCheck: false, onChange: (event) => setQuery(event.target.value) }),
                          query ? h('button', { type: 'button', className: 'mbk-search-clear', 'aria-label': '清空搜索', onClick: () => setQuery('') }, '×') : null)),
                      h('div', { className: 'mbk-tabs', role: 'tablist', 'aria-label': '词条筛选' },
                        tabs.map(([value, label]) => h('button', { key: value, type: 'button', role: 'tab', 'aria-selected': filter === value, className: 'mbk-tab' + (filter === value ? ' mbk-tab-active' : ''), onClick: () => setFilter(value) }, label))),
                      needle ? h('div', { className: 'mbk-sub', style: { margin: '-3px 0 10px' } }, '共 ' + counts.all + ' 条，筛出 ' + visible.length + ' 条') : null,
                      visible.length
                        ? visible.map(renderEntry)
                        : h('div', { className: 'mbk-empty' },
                          h('b', null, needle ? '没有找到匹配的词条' : filter === 'forgotten' ? '没有已遗忘的词条' : '梗本还是空的'),
                          needle ? '换个关键词试试。' : '点右上角「＋ 新增词条」，写下想让她记住的谐音梗、黑话或圈内梗。'))),
        notice ? h('div', { className: 'mbk-toast' + (notice.kind === 'error' && !editing ? ' mbk-toast-error' : ''), role: notice.kind === 'error' && !editing ? 'alert' : 'status', 'aria-live': 'polite' }, notice.text) : null))
    }

    function SidebarMemeBookIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 17
      return h(Icon, { size })
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => installStyles(), 'dsh-meme-book: styles')
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PLUGIN_KEY, order: 24, label: () => '梗本' },
          SidebarMemeBookIcon))
        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PLUGIN_KEY },
          function MemeBookPanel() {
            return h(MemeBookApp, { connection: connectionOf(ctx) })
          }))
      },
      __MB: { effectiveStatus, entryTone, matchesQuery, sortedSenses, toDraft, draftSensesForSave, splitLines },
    }
  },
})
