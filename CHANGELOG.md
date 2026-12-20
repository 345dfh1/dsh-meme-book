# Changelog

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
