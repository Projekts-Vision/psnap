<p align="center">
  <img src="public/icons/p-snap-mark.svg" alt="P-Snap brand mark fusing the isometric Projekts Vision P with rounded viewfinder crop reticles" width="88" height="88" />
</p>

<h1 align="center">P-Snap</h1>

<p align="center">
  <strong>Beyond screenshots.</strong><br />
  A free, open-source, local-first visual capture studio for Chromium browsers by <a href="https://projektsvision.com/">Projekts Vision</a>.
</p>

<p align="center">
  <a href="https://github.com/Projekts-Vision/psnap/actions/workflows/ci.yml"><img src="https://github.com/Projekts-Vision/psnap/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
  <a href="https://github.com/Projekts-Vision/psnap/actions/workflows/security.yml"><img src="https://github.com/Projekts-Vision/psnap/actions/workflows/security.yml/badge.svg" alt="Security audit status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-B9A6FF?style=flat-square" alt="MIT License" /></a>
  <a href="docs/permissions/permissions.md"><img src="https://img.shields.io/badge/Chrome-Manifest%20V3-34D399?style=flat-square" alt="Chrome Manifest V3" /></a>
  <a href="https://projektsvision.com/products/p-snap/privacy"><img src="https://img.shields.io/badge/telemetry-zero-0c0c11?style=flat-square" alt="Zero telemetry" /></a>
</p>

<p align="center">
  <a href="https://projektsvision.com/products/p-snap">Website</a> &middot;
  <a href="#visual-showcase">Showcase</a> &middot;
  <a href="#core-capabilities">Features</a> &middot;
  <a href="#installation">Install</a> &middot;
  <a href="#development">Development</a> &middot;
  <a href="https://projektsvision.com/products/p-snap/privacy">Privacy Policy</a> &middot;
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

Capture websites, automatically copy to your clipboard, annotate instantly in a floating **Quick Preview**, compose layered visuals in **Studio**, permanently redact sensitive data with **Privacy Shield**, and organize captures entirely on your device. **No accounts, no ads, no telemetry, no cloud uploads, and no forced watermarks.**

## Visual Showcase

Real 2× DPR Playwright captures taken directly from the built Manifest V3 extension in Chromium — zero synthetic or AI-drawn UI mockups.

<!-- screenshots:start -->

### Floating Quick Preview & Auto-Copy

![Floating P-Snap Quick Preview over Northstar Ledger billing app with live annotations and blur](docs/release/screenshots/quick-preview-live.png)

| Surface               | Preview                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Quick Capture (Dark)  | ![Active Popup with Auto-copy ON and real production thumbnails](docs/release/screenshots/popup-dark.png)           |
| Quick Capture (Light) | ![Active Popup in daylight light theme](docs/release/screenshots/popup-light.png)                                   |
| Studio Editor (Dark)  | ![Studio editor framing RiseUp 8-Step CRM Pipeline with callouts](docs/release/screenshots/studio-dark.png)         |
| Studio Editor (Light) | ![Studio editor in daylight light theme framing RiseUp CRM](docs/release/screenshots/studio-light.png)              |
| Privacy Shield        | ![Privacy Shield opaque masks on Telal VAT Tax Invoice](docs/release/screenshots/privacy-shield-dark.png)           |
| Responsive Showcase   | ![Responsive Showcase multi-device templates](docs/release/screenshots/responsive-showcase-dark.png)                |
| Before & After        | ![Before and After comparison drawer in Studio](docs/release/screenshots/before-after-dark.png)                     |
| Step Builder          | ![Step Builder drawer for numbered guides](docs/release/screenshots/step-builder-dark.png)                          |
| Local Library (Dark)  | ![Local Library with 6 real apps including RiseUp, Telal ERP, and Glitz](docs/release/screenshots/library-dark.png) |
| Local Library (Light) | ![Local Library in daylight light theme with 6 real apps](docs/release/screenshots/library-light.png)               |
| Settings              | ![Settings featuring After Capture auto-copy defaults](docs/release/screenshots/settings-dark.png)                  |
| Command Center        | ![Command Center keyboard launcher overlay](docs/release/screenshots/command-center-dark.png)                       |

<!-- screenshots:end -->

## Core Capabilities

### Instant Auto-Copy & Floating Quick Preview

- Captures stay on your current tab and open a style-isolated Shadow DOM **Quick Preview** card with **Auto-copy to clipboard** enabled by default (toggleable in one click from the Popup header or Settings).
- **5 fast annotation tools:** **Draw**, **Rectangle**, **Arrow**, **Highlight**, and **Blur** — plus 5 color swatches, stroke sizes (`S / M / L`), `Ctrl+Z` undo, and Clear.
- **3 instant actions:** **Copy**, **Download** (full-resolution annotated PNG), or **Open in Studio** (preserving every Quick Preview annotation as a real non-destructive Studio layer).

### 8 Native Capture Modes

- **Visible viewport:** Native browser raster capture at actual zoom and DPR, immediate or delayed countdown.
- **Full page:** Scroll-and-stitch capture with sticky/fixed header handling, lazy-image settling, fractional coordinate math, scroll restoration, cancellation, and tall-page tiling (`>16,384 px`).
- **Precision region:** Shadow DOM overlay with 8 resize handles, aspect-ratio lock, numeric coordinates, pixel magnifier, guides, snapping, and keyboard nudging (`1 px`, `Shift+Arrow` `10 px`).
- **Smart element:** Interactive DOM hover picker with parent/child hierarchy navigation, scroll-into-view, and region fallback for cross-origin frames.
- **Scrollable container:** Nested vertical and horizontal overflow capture for tables, Kanban boards, dashboards, chats, and modals, restoring scroll state afterward.
- **Custom viewport:** Real rendering at target CSS dimensions, orientation, and DPR via `debugger` CDP emulation (disabled by default; gated by an explicit in-app toggle with graceful fallback).
- **Multiple regions:** Collect multiple regions in one pass and export separately or compose together in Studio.
- **Responsive orchestration:** Batch captures across 25 built-in or custom presets into editable Studio layers.

### Studio Editor

Non-destructive, versioned pure TypeScript Canvas2D / `OffscreenCanvas` editor with **zero Fabric.js or Konva dependencies**:

- Multi-layer compositions: `image`, `text`, `shape`, `annotation`, `frame`, `redaction`, and `group` layers with undo/redo patches.
- Backgrounds: solid colors, linear/radial gradients, transparency, bundled textures, and local images.
- Original vector frames: generic browser, desktop, tablet, and mobile SVG frames with customizable colors and shadows.
- 12 annotation tools: freehand, line, straight/curved arrow, rectangle, ellipse, label, highlight, numbered step, callout, magnifier, and measurement.
- Export: lossless PNG (with transparency), JPEG, WebP, 1-click **Copy PNG**, editable `.psnap` ZIP bundles, and offline PDF export.

### Signature Local Tools

- **Privacy Shield:** Local deterministic pattern detection (email, phone, Luhn-checked payment patterns, IPv4/IPv6, form fields, custom rules) with opaque masks and permanent pixel-level sanitization. _(Optional local OCR via `tesseract.js`/WASM is intentionally excluded from v1.0 to keep the bundle lean.)_
- **Developer Lens:** Computed box metrics, typography, colors, WCAG contrast calculation, and copyable CSS snippets.
- **Responsive Showcase:** 6 editable multi-device layout templates (`side-by-side`, `overlapping`, `desktop-mobile`, `desktop-tablet-mobile`, `stacked`, `freeform`).
- **Before & After:** Side-by-side, split slider, opacity overlay, and worker-computed pixel difference with mismatch bounding box.
- **Brand Kits:** Reusable local client palettes, logos, frames, typography, and filename rules (`Obsidian Tech`, `Daylight Editorial`, `Mono Docs` starters) with zero forced watermarks.
- **Capture Recipes:** Declarative Zod-validated workflows with guaranteed `finally` page restoration — zero arbitrary JavaScript execution.
- **Step Builder:** Auto-numbered multi-step guides exported as individual PNGs, combined sheets, offline PDF, or Markdown + `./assets/` ZIP.

### Local Workspace & Backups

- IndexedDB persistence via Dexie across 10 typed stores with async thumbnails, domain grouping, collections, favorites, tags, search, and 1-click **Copy PNG** actions.
- Configurable storage budgets (`250 MB`, `500 MB`, `1 GB`, `2 GB`, or custom) with safe garbage collection and zero silent project deletion.
- Hardened `.psnap` ZIP backup/import blocking path traversal, zip bombs, spoofed MIME magic bytes, executables, and SVG `<script>` injection.

## Installation

### From GitHub Releases (Chromium / Chrome / Edge / Brave 116+)

1. Download `p-snap-1.0.0-chrome.zip` and `SHA256SUMS.txt` from the [latest GitHub Release](https://github.com/Projekts-Vision/psnap/releases/latest).
2. Verify the archive checksum against `SHA256SUMS.txt`.
3. Extract the ZIP to a permanent folder on your machine.
4. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the extracted folder containing `manifest.json`.

> Chrome Web Store submission materials (`store-listing.md`, `submission-checklist.md`, and verified `1280×800` / `1400×560` / `440×280` store assets) live in [docs/release/chrome-web-store/](docs/release/chrome-web-store/store-listing.md).

### Keyboard Shortcuts

Default bindings (customizable at `chrome://extensions/shortcuts`):

| Shortcut      | Action                   |
| ------------- | ------------------------ |
| `Alt+Shift+V` | Capture visible viewport |
| `Alt+Shift+Q` | Capture precision region |
| `Alt+Shift+F` | Capture full page        |
| `Alt+Shift+S` | Open P-Snap Studio       |

## Development

Requires **Node.js `>=20.19.0`** (22 LTS recommended), **pnpm `>=9.0.0`** (`pnpm@10.34.9`), and **Chromium 116+**. Zero accounts, API keys, or external services required.

```sh
git clone https://github.com/Projekts-Vision/psnap.git
cd psnap
pnpm install --frozen-lockfile
pnpm dev
```

Load `.output/chrome-mv3/` as an unpacked extension in `chrome://extensions`.

### Verification & Packaging

```sh
pnpm typecheck            # Strict TypeScript check
pnpm lint                 # ESLint with zero warnings allowed
pnpm format:check         # Prettier check
pnpm test                 # Vitest unit & integration suite
pnpm test:coverage        # Coverage enforcement
pnpm test:e2e             # Playwright Chromium E2E, a11y & chaos tests
pnpm test:visual          # Visual surface captures
pnpm verify:architecture  # Dependency boundary & cycle checks
pnpm verify:permissions   # Manifest permissions vs docs/permissions/permissions.md
pnpm verify:bundle        # Bundle size & zero-WASM budget check
pnpm verify:licenses      # Installed dependency license allowlist
pnpm verify:ratchets      # Baseline regression ratchets
pnpm verify               # Full aggregate verification gate
pnpm build                # Production build -> .output/chrome-mv3/
pnpm zip                  # Production ZIP archive -> .output/
pnpm release:prepare      # Hygiene checks, release-manifest.json & SHA256SUMS.txt -> release-artifacts/
pnpm --dir site build     # Build self-contained local product site & tutorials -> site/dist/
```

## Architecture

P-Snap is built with WXT (Manifest V3), React 19, strict TypeScript, Tailwind CSS semantic tokens, Dexie, Zod, Lucide, and `fflate`.

```text
Popup / Studio / Library / Options / Overlay / Quick Preview
  └─▶ Typed, Zod-validated messaging
        └─▶ MV3 Service Worker (coordinator, per-tab locks, job recovery)
              ├─▶ Capture Engine (8 pure strategies, cleanup manager, opt-in CDP)
              ├─▶ Processing & Export (Canvas2D/OffscreenCanvas, offscreen doc, workers)
              └─▶ Storage Repositories (Dexie / IndexedDB + chrome.storage.local)
```

Strict layer boundaries enforced automatically by `pnpm verify:architecture`:

- `src/domain/` contains pure TypeScript models, geometry math, and Zod schemas only (zero React, Chrome, Dexie, or DOM imports).
- `src/ui/` never imports Dexie database internals directly.
- Circular dependencies are forbidden across `src/` and `entrypoints/`.

See [docs/architecture/overview.md](docs/architecture/overview.md) and [docs/development/guide.md](docs/development/guide.md).

## Privacy & Permissions

All captures, redactions, compositions, and backups remain strictly on your device. P-Snap contains **zero analytics, zero ads, zero telemetry, and zero remote executable code**, and requests **no blanket `<all_urls>` host permissions**.

| Permission       | Scope         | Purpose                                                                                                                                            |
| ---------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`      | Required      | Access the active tab only after explicit user action.                                                                                             |
| `scripting`      | Required      | Inject overlays, Quick Preview, element/container pickers, DOM scanners, and cleanup restoration on demand.                                        |
| `storage`        | Required      | Persist lightweight preferences (`autoCopyToClipboard`, theme, budgets) in `chrome.storage.local`.                                                 |
| `downloads`      | Required      | Save exported images, `.psnap` backups, PDFs, and Markdown ZIP bundles locally.                                                                    |
| `offscreen`      | Required      | Perform heavy stitching, encoding, thumbnailing, pixel diffing, clipboard copy fallback, and sanitization off the service worker.                  |
| `clipboardWrite` | Required      | Auto-copy captures (when enabled) or copy images and CSS values on user action.                                                                    |
| `debugger`       | Static (MV3)* | Enable true responsive viewport/DPR emulation via Chrome DevTools Protocol only when toggled on by the user; core capture works without attaching. |

_\*Chrome Manifest V3 prohibits `debugger` inside `optional_permissions`. P-Snap gates attachment behind an explicit in-app **Enable CDP Viewport Emulation** toggle in Settings, displays Chrome's native debugging infobar while attached, and detaches in `finally`._

Read the official [Privacy Policy](https://projektsvision.com/products/p-snap/privacy) ([repository copy](PRIVACY.md)) and [Permission Reference](docs/permissions/permissions.md).

## Documentation

- [Official P-Snap Product Hub](https://projektsvision.com/products/p-snap) & [Privacy Policy](https://projektsvision.com/products/p-snap/privacy) (by [Projekts Vision](https://projektsvision.com/))
- [Local Product Site & 5 Tutorials](site/README.md) (`site/src/`, `site/src/privacy.html`, `site/src/tutorials/`)
- [Architecture Overview](docs/architecture/overview.md)
- [Development Guide](docs/development/guide.md)
- [Release Notes (v1.0.0)](docs/release/github/RELEASE_NOTES_v1.0.0.md)
- [Chrome Web Store Submission Kit](docs/release/chrome-web-store/store-listing.md) & [Checklist](docs/release/chrome-web-store/submission-checklist.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Changelog](CHANGELOG.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)

## License & Branding

Source code is licensed under the [MIT License](LICENSE). Third-party dependencies and the self-hosted `Outfit` font retain their respective licenses in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Brand names and original logo marks are governed separately — see [TRADEMARKS.md](TRADEMARKS.md).
