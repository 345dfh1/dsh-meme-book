# Changelog

## 0.6.1

- Fix Bilibili video learning stalling on reasoning models such as DeepSeek Flash: the extraction budget is no longer capped at 3,200/4,000 tokens. The default is now 12,000 output tokens (configurable `maxOutputTokens`, 1,200–32,768), leaving enough room for reasoning plus the final JSON without silently dropping the learned memes.
- Treat a length-limited model finish explicitly as truncation. If the first result is empty, exhausted, or visibly incomplete JSON, retry once with a smaller high-confidence answer contract (`EXTRACTION_SYSTEM_COMPACT`); ordinary malformed output still keeps its original single retry. Partial JSON is never written to the library, and the final error explains that the output may have been truncated.
- Apply the same defaults and compact retry to DSH-native learning and the Aurabot QQ bridge. Add 3 regression tests; full suite 47/47 passing.
- Make the generated Aurabot bridge load its small runtime graph from its own versioned snapshot instead of the live package folder, so Aurabot hot reloads actually pick up the new extraction code rather than Node's cached old modules.

## 0.6.0

- Add **layered meme scopes**: shared public entries plus isolated private scopes for QQ groups/private chats (`qq:group:*`, `qq:private:*`) and DSH workspaces/sessions (`dsh:workspace:*`, `dsh:session:*`). Lookup/stats/auto-reference merge only public + the current scope; same-name local entries shadow public ones. DSH tools default to the current workspace and require explicit `scope=global` for public edits; QQ tools and commands use the current chat's scope. Existing entries remain public.
- Add **reply style presets**: `balanced` (default, 接梗优先), `playful` (玩梗优先), `minimal` (少用梗). Global default with per-scope overrides in the management page/RPC (`setStyle` / `clearStyle`) and via new DSH tool `meme_book_style` or owner QQ command `/梗风`; DSH precedence is session > workspace > global. Styles affect automatic-reference tone guidance only, never facts or permissions.
- Add **group contribution review workflow**: any QQ group member can use `/补梗`, `/投稿`, `/纠错` to submit a candidate; only trusted owner review in the new 投稿审核 tab can approve (optionally edited) or reject it. Pending contributions are stored separately, capped and deduplicated, never directly modify entries, and cannot overwrite owner-confirmed meanings; approved group candidates go only into that group scope.
- Add optional **community lexicon pack import**: strict JSON pack validation (`dsh-meme-book-pack` v1, explicit license, bounded size/count), read-only preview, partial import limited to missing public entries, private-name/alias collision protection, reversible removal of untouched pack entries, and preservation/detachment of locally edited entries on updates. No third-party data is bundled or auto-downloaded.
- Extend the management UI with 公共词条 / 回复风格 / 投稿审核 / 社区词库包 tabs and authenticated RPCs for styles, review and pack operations; update Aurabot/standalone QQ integration and docs. Version 0.6.0 adds 4 tests; full suite 44/44 passing.

## 0.5.0

- Add a **default-off shared switch for automatic meme references** (`自动接梗参考`) on the management overview page and through `setAutoInject` RPC. DSH and the Aurabot QQ prompt hook read the same `settings.json`; missing or malformed settings fail closed. Switching it never modifies the library, runs extraction, calls a model, or touches the network.
- When enabled, DSH registers a `systemPrompt` section that inspects only the latest user text, while the QQ bridge's prompt hook reads the current chat text. Local matching returns at most a small, budgeted reference block (default 2 entries / 1200 characters, hard-capped; DSH 4000 / QQ 2000). Owner-confirmed senses come first with usage and tone before meaning and examples; ordinary chat omits sources. Video-learned senses work as reference only with concrete evidence; thin low-heat entries and whole-word phonetic candidates appear only when the user explicitly asks about the meme. Pure laughter or agreement reactions do not trigger it.
- Clarify that ordinary chat does not volunteer origin, keep the prompt instruction not to force a meme or mention the book, and document the conservative tiers, data format, manual-tool behavior, and boundaries.
- Extend tests for the shared switch, RPC, persistence and fail-closed behavior, owner/video/low-heat/phonetic gating, small-talk skipping, origin detail, character budget, and DSH `systemPrompt` integration. Existing Aurabot deployments and libraries remain untouched.

## 0.4.0

- Add an Aurabot-first QQ bridge: when the Aurabot QQ plugin is present and this market plugin is loaded in DSH, provision a clearly marked `modules/dsh-meme-book/` user extension that reuses Aurabot's QQ channel while reading and writing the market plugin's own store.
- In owner private chats, automatically learn up to two Bilibili targets from normal messages (after a short delay, without intercepting the chat) and support explicit `/学梗` / `/记梗` plus `/梗本` / `/梗库` / `/我的梗本`. Group chats and non-owners are ignored for auto-learning and cannot trigger writes through commands or tools.
- Expose `meme_book` inside Aurabot for lookup, list/stats, learn, owner corrections and forgetting; inject matching market-store entries as optional context via `api.on('prompt')`, and respect owner/turn checks for mutations.
- Leave existing legacy Aurabot `meme-book` deployments untouched: auto-provisioning skips when `modules/meme-book` already exists, never edits Aurabot source/configuration/credentials/old data, never overwrites a foreign module, and removes only its own marked bridge on unload.
- Add a standalone OneBot v11 listener for installations without Aurabot (or when `mode: 'standalone'`): forward WebSocket events, HTTP or WS-echo actions, automatic reconnect, message-id dedupe, and owner-private-only replies. Configure via `qq.wsUrl` / `qq.ownerQQ` (plus optional `httpUrl` and tokens) or environment variables.
- Upgrade to `0.4.0`, add integration tests for the shared channel, Aurabot entry/bridge, legacy protection and standalone QQ transport, and document all configuration and boundaries.

## 0.3.0

- Add `meme_book_learn`: learn memes and slang from a Bilibili video URL/share text/BV/av id or from a pasted transcript.
- Resolve public Bilibili metadata, tags and WBI-signed endpoints; use subtitles when public or when an explicit Bilibili Cookie is configured, otherwise degrade with clear warnings.
- Extract structured entries with the current DSH default model using the Host `llm` + `agentDefaultModel` services, with a strict JSON contract, bounded material, one malformed-output retry and no writes when extraction fails.
- Preserve original stance, tone, multiple senses, source records and confidence; learned senses are confirmed by default and owner corrections still take precedence.
- Keep video text delimited as untrusted material, never persist Cookie or raw material, and skip already learned videos unless `force` is requested.
- Add isolated tests for URL parsing, WBI signing, short links, subtitle lookup, material bounding, LLM streaming, learning idempotency and failure atomicity.

## 0.2.1

- Fix the「梗本」page not scrolling when the editor or entry list is taller than the window.
- Keep the page as its own vertical scroll area inside the DSH main panel, including long edit forms.

## 0.2.0

- Add a DSH Web management page for the standalone plugin, available from the sidebar as「梗本」.
- Browse, search, filter and inspect all senses of local entries, including status, original intent, tone, examples, avoidance contexts and source metadata.
- Add and edit entries and multiple sense kinds in the UI, remove one sense, or delete a whole entry after confirmation.
- Expose the authenticated Host Connection RPC channel `/meme-book` for `list`, `save` and `delete`, with version checks and automatic backup before overwriting.
- Keep management optional for headless/CLI compositions that only provide the four tools.

## 0.1.1

- Treat a single-source automatically learned meme sense as confirmed by default while retaining all source metadata.
- Read legacy pending senses as confirmed without discarding their sources.

## 0.1.0

- Initial local-first DSH plugin with lookup, teach, forget and stats tools.
