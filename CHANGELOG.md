# Changelog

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
