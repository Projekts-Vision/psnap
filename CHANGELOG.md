# Changelog

All notable changes to P-Snap are documented in this file. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and Semantic Versioning.

## [Unreleased]

### Notes

- Optional local OCR (`tesseract.js` / WASM) is intentionally excluded from v1.0 to keep extension bundle size lean and offline startup fast.

## [1.0.0] — 2026-12-24

### Added

- **Official Projekts Vision `P` + P-Snap Brand Mark:** Fuses the original isometric Projekts Vision `P` with rounded viewfinder crop reticles and a snap-shutter accent across `public/icons/p-snap-mark.svg`, `icon-{16,32,48,128,512}.png`, and theme-adaptive React `PSnapMark` (`color` / `badge` / `mono`).
- **Auto-Copy + Floating Quick Preview Mini-Annotator:** Captures default to a Shadow-DOM-isolated floating Quick Preview card with toggleable automatic clipboard copy (`autoCopyToClipboard: true` default). Includes 5 fast annotation tools (Draw, Rectangle, Arrow, Highlight, Blur), 5 color swatches, stroke sizes (`S / M / L`), `Ctrl+Z` undo, Clear, Copy, full-resolution Download, and Open in Studio (converting annotations into editable layers via `quickPreviewAnnotationsToLayers`).
- **Branding & Design System:** Projekts Vision obsidian/pearl/lavender design tokens with dark default, accessible daylight light theme, system preference support, `--shadow-float` elevation token, self-hosted `Outfit` font, original generic browser/desktop/tablet/mobile SVG frames, and WCAG 2.2 AA UI primitives.
- **Core Capture Engine:** 8 modes — visible viewport, full page (scroll-and-stitch with sticky header mitigation and tiling), precision region (Shadow DOM overlay with rulers, guides, snapping, magnifier, and keyboard nudging), smart element picker, scrollable container (nested vertical/horizontal with scroll restoration), custom viewport (static MV3 `debugger` CDP emulation gated by explicit in-app toggle with graceful fallback), multi-region selection, and responsive orchestration.
- **Studio Editor:** Pure TypeScript Canvas2D/OffscreenCanvas document model and renderer (no Fabric/Konva), layers (`image`, `text`, `shape`, `annotation`, `frame`, `redaction`, `group`), 12 annotation types, backgrounds, textures, frames, alignment/distribution, undo/redo patches, `Copy PNG` top-bar action, empty-state quick-start actions, compact drawer UX across all 6 panels, and lossless PNG, JPEG, WebP, clipboard, PDF, and `.psnap` exports.
- **Quick Capture Popup Polish:** Default `Quick Preview` destination with 1-line outcome summary, `Auto-copy ON/OFF` toggle pill, collapsible `More options` disclosure, real thumbnails on Recent Captures with 1-click Copy & Open in Studio, and empirically verified Windows Chromium shortcuts (`Alt+Shift+V`, `Alt+Shift+Q`, `Alt+Shift+F`, `Alt+Shift+S`).
- **Signature Features:**
  - Privacy Shield with local deterministic pattern matching (email, phone, Luhn payment cards, IPv4/IPv6, form fields, custom patterns), opaque masks, and permanent pixel-level sanitization (removing stale unsanitized thumbnails).
  - Developer Lens with computed styles, spacing/typography readouts, WCAG contrast calculator, and CSS copy snippets.
  - Responsive Showcase with 6 editable multi-device layout templates across 25 built-in presets.
  - Before & After comparison with side-by-side, split slider, opacity overlay, and worker pixel-diff engine.
  - Brand Kits CRUD with 3 fictional starter kits (`Obsidian Tech`, `Daylight Editorial`, `Mono Docs`) and zero forced watermarks.
  - Capture Recipes with declarative Zod schema validation (no arbitrary JS) and guaranteed `finally` cleanup.
  - Step Builder with auto-numbering, reordering, captions, individual PNGs, combined sheet, offline PDF, and Markdown + `./assets/` ZIP export.
- **Local Workspace & Persistence:** 10 Dexie/IndexedDB stores, fast byte-size and batch thumbnail loading, search, collections, favorites, tags, storage budgets with safe GC, interrupted-job recovery, and hardened `.psnap` ZIP import/export validation.
- **Release & Distribution Kits:** `pnpm release:prepare` reproducible packager (`release-artifacts/` with `SHA256SUMS.txt` and `release-manifest.json`), self-contained static landing page + hosted `privacy.html` + 5 tutorials (`site/`), GitHub v1.0.0 release notes, PR template, least-privilege CI/security/release workflows, and Chrome Web Store submission kit (`docs/release/chrome-web-store/` + `docs/release/store-assets/`).

### Changed

- Removed unused `zustand` runtime dependency to keep the MV3 bundle lean (`direct=29`).
- Updated `capture-region` shortcut binding to `Alt+Shift+Q` (empirically verified bound on Windows Chromium alongside `Alt+Shift+V`, `Alt+Shift+F`, and `Alt+Shift+S`).
