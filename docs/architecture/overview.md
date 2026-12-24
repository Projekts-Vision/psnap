# P-Snap Architecture Overview

P-Snap is a local-first Manifest V3 Chromium extension built with WXT, React, strict TypeScript, Tailwind CSS semantic tokens, Dexie, Zod, Lucide, and `fflate`. It uses a custom pure TypeScript Canvas2D/OffscreenCanvas rendering engine (no Fabric.js or Konva).

## Runtime Topology

```text
Extension UI Surfaces (popup, studio, library, options)
   │   + Shadow DOM Capture Overlay & Floating Quick Preview Mini-Annotator
   ▼
Typed, Zod-validated Messaging Envelope (MessageEnvelope<T> / MessageResponse<T>)
   ▼
MV3 Service Worker (entrypoints/background.ts)
   ├── Job Coordinator (per-tab locks, lifecycle state machine, rate limiting, recovery)
   ├── Capture Engine (strategies, scroll/stitch, CDP adapter, CleanupManager)
   ├── Offscreen Document & Workers (stitching, encoding, thumbnails, diff, clipboard, sanitization)
   └── Repositories (Dexie / IndexedDB + chrome.storage.local)
```

The MV3 service worker is treated as ephemeral, never as a persistent backend. No indefinite keepalive tricks are used. Interrupted jobs are persisted to the `jobs` store and recovered/cleaned up on restart.

## Module Boundaries

Enforced automatically by `pnpm verify:architecture`:

| Layer       | Directory          | Allowed Dependencies                           | Forbidden Dependencies                                                                          |
| ----------- | ------------------ | ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Domain      | `src/domain/`      | Pure TypeScript, `zod`, `src/shared/`          | `react`, `react-dom`, `chrome`, `dexie`, DOM globals (`window`, `document`), renderer internals |
| Shared      | `src/shared/`      | Pure TypeScript, `zod`                         | Framework, browser APIs, storage                                                                |
| Messaging   | `src/messaging/`   | `src/domain/`, `src/shared/`, `zod`            | UI, Dexie                                                                                       |
| Application | `src/application/` | Domain, messaging, storage/platform ports      | Direct React UI                                                                                 |
| Capture     | `src/capture/`     | Domain, messaging, platform adapters           | React UI                                                                                        |
| Editor      | `src/editor/`      | Domain, Canvas2D/OffscreenCanvas renderer      | Dexie internals                                                                                 |
| Processing  | `src/processing/`  | Pure raster/diff/redaction logic, workers      | React UI                                                                                        |
| Export      | `src/export/`      | Domain, editor renderer, `fflate`              | React UI                                                                                        |
| Storage     | `src/storage/`     | Domain, `dexie`                                | React UI                                                                                        |
| Platform    | `src/platform/`    | `chrome.*` adapters, permissions, capabilities | React UI                                                                                        |
| Features    | `src/features/`    | Domain, UI primitives, messaging/application   | Direct Dexie database internals                                                                 |
| UI          | `src/ui/`          | React, Tailwind tokens, Lucide, icons          | Direct Dexie database internals                                                                 |

Circular dependencies across modules are forbidden.

## Entrypoints (`entrypoints/`)

- `background.ts` — MV3 service worker routing validated messages, coordinating capture jobs, managing per-tab locks, handling keyboard commands, and recovering interrupted jobs.
- `content.ts` — On-demand content script hosting the Shadow DOM capture overlay, element picker, scrollable container detector, DOM Privacy Shield scanner, Developer Lens inspector, and guaranteed cleanup restoration.
- `popup/` — Quick Capture popup (~380–420 CSS px) with 6 primary capture tiles, presets, delay, quick export, recent captures, and links to Studio, Library, and Recipes. Closing the popup does not interrupt an active job.
- `studio/` — Dedicated tab housing the non-destructive multi-layer Canvas2D editor, inspector, tool rail, layers/assets/history panel, and export dialog.
- `library/` — Dedicated tab for assets, projects, favorites, collections, search, filtering, bulk actions, `.psnap` backup/restore, and storage meter.
- `options/` — Settings for theme (`dark`/`light`/`system`), shortcuts, privacy defaults, storage budget, export defaults, and explicit CDP viewport emulation toggle (`debugger` static MV3 permission gate).
- `offscreen/` — MV3 offscreen document for heavy image stitching, Canvas encoding, thumbnail generation, pixel diffing, and permanent sanitization outside the service worker.

## Capture Engine Lifecycle

```text
idle → preparing → selecting (optional) → capturing → processing → persisting → completed
                 └─▶ failed | cancelled | interrupted (idempotent cleanup runs in finally)
```

All 8 capture modes implement the `CaptureStrategy` interface:

1. `viewport` — Native visible tab raster at actual zoom & DPR.
2. `full-page` — Scroll-and-stitch with sticky/fixed header suppression, lazy-image settle, overlap stripping, and tile segmentation above `16,384 px`.
3. `region` — Precision Shadow DOM selection with 8 resize handles, ratio lock, magnifier, snapping, and keyboard nudging.
4. `element` — DOM hover picker with hierarchy traversal and region fallback for cross-origin frames.
5. `container` — Nested vertical/horizontal scroll capture with scroll restoration and dynamic-list bounds.
6. `custom-viewport` — Static MV3 `debugger` CDP viewport/DPR/touch emulation gated by explicit in-app toggle (graceful fallback if disabled or cancelled).
7. `multi-region` — Multiple areas captured in sequence for separate export or Studio composition.
8. `responsive` — Orchestrated multi-viewport captures fed into Studio Showcase templates.

`CleanupManager` registers every mutation (injected overlay, suppressed sticky elements, hidden recipe selectors, frozen animations, modified scroll positions, attached debugger sessions) and runs idempotent restoration in reverse order inside `finally`.

## Local Persistence Schema (Dexie / IndexedDB)

10 typed stores:
`assets`, `thumbnails`, `captures`, `projects`, `collections`, `collectionItems` (`[collectionId+itemId]`), `presets`, `brandKits`, `recipes`, `jobs`.

- Boolean indexed fields (`favorite`) are mapped safely to numeric indexes (`0`/`1`) for IndexedDB compatibility.
- Large binary blobs live in IndexedDB (`assets`, `thumbnails`), never as base64 in `chrome.storage.local`.
- Reference counting prevents deleting assets still referenced by saved projects.
- Lightweight settings live in `chrome.storage.local`.

## Studio Document Model

`StudioDocument` (`schemaVersion: 1`) separates document state from immutable source asset blobs:

- Layers: `image`, `text`, `shape`, `annotation`, `frame`, `redaction`, `group`.
- Undo/redo uses JSON patch and inverse-patch diffs rather than duplicating raster buffers per action.
- Preview renders at bounded viewport resolution; export renders from full source resolution via the shared renderer.

## Memory & Allocation Strategy

RGBA buffer cost is `width × height × 4 × simultaneous_buffers` (~31.6 MiB per 4K buffer). P-Snap bounds concurrent decoding, tiles oversized canvases (`>16,384 px`), revokes object URLs promptly, generates thumbnails asynchronously, and enforces strict archive size/ratio limits during `.psnap` import.

## `.psnap` Archive Format & Validation

Versioned ZIP archive (`manifest.json`, `document.json`, `assets/`, `previews/`) validated via Zod and binary checks before import:

- Strict relative path allowlist (blocks `../`, absolute paths, Windows drive letters).
- Decompression-bomb ratio limit and max entry/archive byte caps.
- MIME magic-byte verification (rejects spoofed extensions and executable payloads).
- SVG `<script>` and inline event-handler rejection.
- Missing asset reference rejection and sanitized-bundle original-leak prevention.

## Scope Exclusions in v1.0

- **Local OCR (`tesseract.js` / WASM):** Intentionally excluded (~15 MB payload) to keep bundle size lean and startup fast. Privacy Shield scans DOM text deterministically and supports manual opaque masking + permanent pixel sanitization for raster images.
- **Fabric.js / Konva:** Replaced with a dedicated pure TypeScript Canvas2D/OffscreenCanvas engine.
