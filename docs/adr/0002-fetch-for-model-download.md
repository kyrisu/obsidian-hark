# Using `fetch` rather than `requestUrl` for the local engine's downloads

The local engine's weights, runtime binary and voice vectors together are roughly 180 MB.
Obsidian's sanctioned network function, `requestUrl`, has no abort signal, no progress callback
and no streaming reader — its response materialises whole in memory as one buffer. Through it, a
180 MB download cannot show progress, cannot be cancelled, and cannot be resumed after an
interruption; a failure at 90% means starting over with no explanation. Obsidian's own guidance
says not to use `fetch` for network requests, but that guidance is about CORS behaviour rather
than a hard prohibition, and the CORS objection has been measured rather than assumed: Hugging
Face serves permissive CORS to `app://obsidian.md`, with the redirect target also serving
`access-control-allow-origin: *`, and both the resolve endpoint and the redirect target expose
`accept-ranges: bytes`, `x-linked-size` and `x-linked-etag`. Through `fetch`, that buys progress,
cancellation, ranged resume from bytes already on disk, and integrity verification against a
published size and SHA-256 — all four of which `requestUrl` cannot provide at all.

Hark therefore downloads the local engine's assets with `fetch`, at one call site, carrying an
explicit `no-restricted-globals` lint suppression and this rationale.

## Considered options

Node's `fs` and `https` APIs would have given everything `fetch` gives plus genuinely bounded
memory, since the file could be written incrementally instead of materialising whole before one
`writeBinary` call. They were rejected because Obsidian's guidelines require `isDesktopOnly: true`
whenever a plugin uses Node or Electron APIs, and the manifest must stay `false` so the cloud
engine keeps working on mobile. Keeping the manifest unambiguously defensible at a review that has
not happened yet was judged worth more than the memory profile — the practical cost is that the
whole download is held in memory before being written, which puts the largest (`fp32`) model
build permanently out of reach regardless of which build ships.

Accepting `requestUrl`'s limitations outright — an indeterminate "downloading…" state with no
percentage, no cancel, and no resume — was rejected as the exact experience this work exists to
avoid for a download this size.

Letting the model library do its own fetching, caching the weights in the browser's Cache API as
it does by default, was rejected because the weights would then live somewhere the plugin does
not control, cannot be sized or deleted from the settings tab, and are subject to eviction by the
browser outside the plugin's own budget accounting.

## Consequences

The whole download is held in memory as one buffer before being written to disk, so peak memory
during a download is close to the size of the largest single asset being fetched (the model
weights, currently ~156 MiB). A `.part` file on disk is only flushed once — when a download is
cancelled or interrupted — rather than on every received chunk, since 163 MB is too large to
rewrite repeatedly; a hard crash of Obsidian itself (rather than a network drop or an explicit
cancel) can therefore still lose in-progress bytes, though never bytes already flushed to a
completed asset.

Progress, cancellation, ranged resume and SHA-256 verification against the size and hash recorded
in `src/tts/local/assets.ts` are all now available and used, closing the gap `requestUrl` left
open.
