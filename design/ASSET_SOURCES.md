# Teaching assets and reference alignment

## What changed
The old renderer treated almost every entity as a colored note. The reference calls for a connected explanatory drawing: recognizable objects, meaningful boundaries, arrows and concrete examples. Entities can now be standalone browser/server/database/nature illustrations, technology marks, actual code panes or a curated motion asset. These are assembled by the model, then progressively presented by the scene director. This is still a constrained component library, not freeform illustration generation or arbitrary internet media search.

## Logos
- 61 frozen local SVGs, catalogued in `shared/brands.json`.
- Sources: Simple Icons (https://simpleicons.org/) and SVGL (https://svgl.app/api).
- Collection code licensing is not a grant of trademark rights. Each logo remains owned by its brand. Use only to identify a technology being explained, not endorsement. SVGL explicitly asks users to follow brand permissions/guidelines. Source/brand URLs are recorded per asset.
- No external logo requests occur during a lesson. The model chooses an allowlisted ID, never SVG markup or a remote URL.

## Illustration components
Original Sabi SVG components: server rack, database cylinder, browser, terminal/code, sun, plant, cloud, file, folder, person, earth, water, battery and network. Source in `src/board/TeachingVisual.tsx`. Conceptual, not to scale. Existing Lucide semantic icons remain available under their ISC license.

## Motion assets
Three original small looping GIFs: sunlight energy arriving at a leaf, browser/server request and response, and water cycle. Reproducible with `python3 scripts/generate-motion-assets.py` (Pillow). Original artwork dedicated to CC0. Local posters are used for reduced motion, paused playback and deterministic replay/export. GIF playback is not frame-accurately seekable in exported replays, which deliberately use the poster. No Giphy/Tenor key, tracking request, arbitrary GIF URL, meme search or implied third-party license.

## Code safety
Code is bounded plain text inside SVG text elements, not executable HTML, shell commands or an embedded IDE. Newlines are preserved. Angle brackets are escaped by React. A visible note labels examples as not executed.

## Model evaluation, 2 December 2026
Bounded 2-topic comparison using existing configured credentials, with the same scene prompt:

| Model | Backend first beat / total | Sunlight first beat / total | Inspection |
| --- | --- | --- | --- |
| Groq GPT-OSS 120B | 1.72s / 5.62s | 1.81s / 5.41s | Fastest, but sunlight explanation omitted carbon dioxide and jumped into electrons. Backend became a component inventory. |
| DeepSeek Flash | 2.23s / 12.22s | 2.35s / 22.88s | Better running example and causal transitions. Included water, carbon dioxide and light energy, plus a shade comparison. Still exceeded requested incremental node budget in places. |
| DeepSeek V4 Pro | 3.85s / 21.21s | 4.63s / 27.29s | Slower. Clear backend sequence, but plant example changed from sunflower to tomato and early seed wording was imprecise. Not clearly better than Flash. |

Selected DeepSeek Flash for local Explore lessons, Groq fallback. Fast chat routing is unchanged. Operator can set `SABI_TEACHER_PROVIDER=Groq` or `SABI_TEACHER_MODEL=deepseek-v4-pro`. This small sample is not proof that one model is universally smarter. Quality remains model-generated and needs evaluation on more topics. No subscription upgrade was made.
