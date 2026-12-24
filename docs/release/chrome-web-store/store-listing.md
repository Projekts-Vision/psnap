# Chrome Web Store Listing — P-Snap v1.0.0

> **Review status:** Copy ready for human approval before submission. Confirm live HTTPS URLs, owner MIT/trademark clearance, and final `docs/release/store-assets/*` PNGs prior to clicking **Submit for Review**. Advertises **only implemented v1.0.0 features**.

## Store Metadata

- **Store Title:** `P-Snap — Beyond Screenshots`
- **Short Description (`127 / 132` chars):**
  `Beyond screenshots. Auto-copy, quick-annotate, compose studio visuals, redact locally, and organize with zero telemetry or ads.`
- **Category:** Productivity → Tools (secondary option: Developer Tools)
- **Language:** English
- **Pricing:** Free, open source (MIT License)
- **Website URL:** `https://projektsvision.com/products/p-snap/` _(deploy `site/dist/` before CWS submission)_
- **Privacy Policy URL:** `https://projektsvision.com/products/p-snap/privacy` _(or `https://github.com/Projekts-Vision/psnap/blob/main/PRIVACY.md` until hosted page is live)_
- **Support / Repository URL:** `https://github.com/Projekts-Vision/psnap`

## Full Description

P-Snap is a free, open-source, local-first visual capture studio for Chromium browsers. Capture any webpage, automatically copy it to your clipboard, annotate instantly in a floating Quick Preview, or build presentation-ready compositions in Studio — all on your device with no accounts, no ads, no analytics, no cloud uploads, and no forced watermarks.

**Instant Auto-Copy & Floating Quick Preview**

- Captures default to a clean floating Quick Preview right over the page with optional one-click Auto-copy to clipboard (toggleable anytime).
- Annotate fast with 5 essential tools: Draw, Rectangle, Arrow, Highlight, and Blur — plus color swatches, stroke sizes, undo, and clear.
- Click Copy, Download (full-resolution annotated PNG), or Open in Studio to continue editing with every annotation preserved as a real editable layer.

**8 Native Capture Modes**

- Visible viewport (immediate or delayed countdown)
- Full page (scroll-and-stitch with sticky-header handling, lazy-image settling, scroll restoration, and tall-page tiling)
- Precision region (Shadow DOM overlay with resize handles, ratio lock, rulers, snapping, pixel magnifier, and keyboard nudging)
- Smart element picker with parent/child navigation and cross-origin frame fallback
- Scrollable container (nested vertical and horizontal overflow panels, tables, dashboards, and Kanban boards)
- Custom viewport (real CSS dimensions and DPR via user-toggled CDP debugger emulation, with graceful fallback)
- Multiple regions in a single pass
- Responsive multi-viewport orchestration across 25 built-in presets

**Full Studio Editor**

- Non-destructive multi-layer Canvas2D editor (image, text, shape, annotation, frame, redaction, and group layers) with undo/redo history.
- 12 annotation tools, solid/gradient/transparent/texture/local-image backgrounds, and original generic vector browser, desktop, tablet, and mobile frames.
- Export lossless PNG (with transparency), JPEG, WebP, clipboard PNG, offline PDF, or editable `.psnap` ZIP backups.

**Signature Local Workflows**

- Privacy Shield: deterministic local DOM detection (email, phone, Luhn-checked payment patterns, IPv4/IPv6, form fields, custom rules) with opaque masks and permanent pixel-level sanitization. Always review detections before sharing.
- Developer Lens: inspect computed box spacing, typography, colors, WCAG contrast ratios, and copyable CSS snippets.
- Responsive Showcase: 6 editable multi-device layout templates.
- Before & After: side-by-side, split slider, opacity overlay, and local pixel-difference comparison.
- Brand Kits: reusable client palettes, logos, frames, and filename rules with 3 fictional starter kits and zero forced branding.
- Capture Recipes: declarative schema-validated workflows (no arbitrary JavaScript) with guaranteed page cleanup.
- Step Builder: auto-numbered visual guides exported as individual PNGs, combined sheets, offline PDF, or Markdown + `./assets/` ZIP.

**Honest v1.0 Scope Note**

- Optional local OCR (`tesseract.js`/WASM) is intentionally excluded from v1.0 to keep extension size lean and startup fast. Text embedded solely inside raster images is not automatically detected by Privacy Shield DOM scanning.

**Keyboard Shortcuts (Customizable at `chrome://extensions/shortcuts`)**

- `Alt+Shift+V` — Capture visible viewport
- `Alt+Shift+Q` — Capture precision region
- `Alt+Shift+F` — Capture full page
- `Alt+Shift+S` — Open P-Snap Studio

## Single Purpose Statement

P-Snap captures, quick-annotates, edits, permanently redacts, compares, and locally organizes browser screenshots and step-by-step visual documentation entirely on the user's device.

## Permission Justifications (All 7 Manifest Permissions)

Host permissions: **None** (no `<all_urls>`, `*://*/*`, or `optional_host_permissions`).

| Permission       | Declaration   | Chrome Web Store Review Justification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`      | Required      | Grants temporary access solely to the currently active tab after an explicit user action (toolbar click or shortcut) so P-Snap can capture visible pixels and read viewport dimensions without blanket host access.                                                                                                                                                                                                                                                                                                                                                                                  |
| `scripting`      | Required      | Injects the temporary Shadow DOM selection overlay, floating Quick Preview mini-annotator, element/container picker, Privacy Shield DOM scanner, Developer Lens inspector, and guaranteed cleanup restoration scripts on demand.                                                                                                                                                                                                                                                                                                                                                                     |
| `storage`        | Required      | Persists lightweight user preferences (theme, `autoCopyToClipboard`, `preferredCaptureDestination`, storage budget), recent commands, and crash-recovery metadata in `chrome.storage.local`. Large image blobs stay in IndexedDB, never in `chrome.storage`.                                                                                                                                                                                                                                                                                                                                         |
| `downloads`      | Required      | Saves user-triggered PNG, JPEG, WebP, offline PDF, `.psnap` backup ZIP, and Markdown + `./assets/` ZIP exports directly to the user's device.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `offscreen`      | Required      | Runs image stitching, encoding, thumbnail generation, pixel diffing, clipboard copy fallback, and permanent pixel sanitization inside an MV3 offscreen document where Canvas2D APIs are available.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `clipboardWrite` | Required      | Copies captured screenshots (including optional Auto-copy after capture), annotated Quick Preview exports, Studio PNGs, and Developer Lens CSS snippets to the clipboard.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `debugger`       | Static (MV3)* | Chrome Manifest V3 prohibits declaring `debugger` inside `optional_permissions`. P-Snap declares it statically solely to enable exact Custom Viewport and Responsive Showcase DPR/touch emulation via Chrome DevTools Protocol. Attachment is **disabled by default**, gated behind an explicit in-app **Enable CDP Viewport Emulation** opt-in toggle in Settings, shows Chrome's native debugging infobar while active, never runs in the background or on unrelated tabs, and detaches immediately in `finally` on completion, cancellation, or error. Core capture modes work without attaching. |

_\*Reviewer note: Users can toggle CDP emulation off at any time in Settings; graceful non-debugger fallback preserves all core workflows._

## Privacy Practices / Data Use Tab Answers

Use these exact responses in the Chrome Web Store Developer Dashboard **Privacy** tab:

- **Does your extension use remote code?** → **No** (all scripts, styles, fonts, textures, and icons are bundled locally; strict CSP `script-src 'self'; object-src 'self'; base-uri 'self'; worker-src 'self'; connect-src 'self' data: blob:;`).
- **Do you collect or transmit any user data?** → **No user data collected**. P-Snap does not collect, transmit, store remotely, or process any personally identifiable information, health/financial info, authentication data, personal communications, location, web history, user activity, or website content on any external server.
- **Is user data sold or transferred to third parties?** → **No** (not sold, not transferred, not used for advertising or creditworthiness).
- **Certifications (all 3 checkboxes):**
  - I do not sell or transfer user data to third parties, outside of the approved use cases → **Checked**
  - I do not use or transfer user data for purposes that are unrelated to my item's single purpose → **Checked**
  - I do not use or transfer user data to determine creditworthiness or for lending purposes → **Checked**
- **Privacy Policy URL:** `https://projektsvision.com/products/p-snap/privacy` (source: `site/src/privacy.html`, matching `PRIVACY.md`).
- **Local-only clarification:** All captures, thumbnails, metadata (such as source URL/title for local Library grouping), Studio projects, and settings remain strictly inside the user's browser IndexedDB and `chrome.storage.local`.

## Store Visual Assets (`docs/release/store-assets/`)

- **CWS Store Icon (`128×128` RGBA8 PNG):** `docs/release/store-assets/store-icon-128x128.png` (exact `96×96` Projekts Vision isometric `P` + Snap mark centered with `16px` transparent padding per Google CWS guidelines). Full-size branding icons `icon-128.png` (`128×128`) & `icon-512.png` (`512×512`) are also included.
- **Screenshots (5× `1280×800` strict 24-bit RGB PNG, zero alpha — real 2× DPR captures of real apps):**
  1. `docs/release/store-assets/screenshot-1-quick-preview-1280x800.png` — Floating Quick Preview & Auto-Copy over daylight **Northstar Ledger** billing app
  2. `docs/release/store-assets/screenshot-2-studio-1280x800.png` — P-Snap Studio framing real **RiseUp 8-Step CRM Pipeline** with step callouts
  3. `docs/release/store-assets/screenshot-3-popup-1280x800.png` — Active Popup (`Auto-copy ON`) paired with real **Telal Property ERP** dashboard
  4. `docs/release/store-assets/screenshot-4-privacy-shield-1280x800.png` — Privacy Shield opaque masks on real **Telal VAT Tax Invoice**
  5. `docs/release/store-assets/screenshot-5-library-1280x800.png` — Local Library showing 6 real production captures & 1-click `Copy PNG`
- **Marquee promo tile (`1400×560` 24-bit RGB PNG):** `docs/release/store-assets/cws-marquee-1400x560.png`.
- **Small promo tile (`440×280` 24-bit RGB PNG):** `docs/release/store-assets/cws-promo-tile-440x280.png`.
- **Open Graph / social preview (`1200×630` 24-bit RGB PNG):** `docs/release/store-assets/og-social-1200x630.png` (used by `projektsvision.com/products/p-snap` & GitHub social preview).
