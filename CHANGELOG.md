# Changelog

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
