# P-Snap v1.0.0

**Beyond screenshots.** A free, open-source, local-first visual capture studio for Chromium browsers (Manifest V3) by [Projekts Vision](https://github.com/Projekts-Vision).

- **Repository:** [github.com/Projekts-Vision/psnap](https://github.com/Projekts-Vision/psnap)
- **License:** [MIT](LICENSE) (brand marks governed separately in [TRADEMARKS.md](TRADEMARKS.md))
- **Integrity:** Verify downloaded artifacts against `SHA256SUMS.txt` attached to this release.

## Highlights

- **Auto-Copy + Floating Quick Preview Mini-Annotator:** Captures now default to an instant, Shadow-DOM-isolated floating **Quick Preview** card with automatic clipboard copy (toggleable **Auto-copy ON/OFF** pill in the popup and Settings). Annotate on the spot with **5 fast tools** — **Draw**, **Rectangle**, **Arrow**, **Highlight**, and **Blur** — plus 5 color swatches, stroke sizes (`S / M / L`), `Ctrl+Z` undo, and Clear, then **Copy**, **Download** (full-resolution annotated PNG), or **Open in Studio** (preserving annotations as editable Studio layers).
- **Official Projekts Vision `P` + P-Snap Identity:** Geometric brand mark fusing the original isometric Projekts Vision `P` with rounded viewfinder crop reticles and a snap-shutter spark accent across `16/32/48/128/512` PNG icons and theme-adaptive SVG UI marks.
- **8 Native Capture Modes:** Visible viewport, Full page (scroll-and-stitch with sticky-header suppression and tall-page tiling), Precision region (Shadow DOM overlay with rulers, guides, magnifier, and keyboard nudging), Smart element picker, Scrollable container (nested vertical/horizontal), Custom viewport (static MV3 `debugger` CDP emulation gated by explicit in-app toggle), Multiple regions, and Responsive orchestration.
- **Non-Destructive Studio Editor:** Pure TypeScript Canvas2D/OffscreenCanvas document model and renderer (no Fabric.js or Konva), multi-layer editing (`image`, `text`, `shape`, `annotation`, `frame`, `redaction`, `group`), 12 annotation types, gradients/textures, original generic vector frames, undo/redo patches, `Copy PNG`, and lossless PNG, JPEG, WebP, clipboard, PDF, and `.psnap` exports.
- **Signature Workflows:**
  - **Privacy Shield:** Local deterministic DOM pattern scanning (email, phone, Luhn-checked payment patterns, IPv4/IPv6, form fields, custom rules) with opaque masks and permanent pixel-level sanitization (verified zero stale PII thumbnails). _(Optional local OCR via `tesseract.js`/WASM is intentionally excluded from v1.0.)_
  - **Developer Lens:** Computed box model, typography, colors, WCAG contrast calculation, selective canvas spec overlays, and copyable CSS snippets.
  - **Responsive Showcase:** 6 editable multi-device layout templates across 25 built-in presets.
  - **Before & After:** Side-by-side, split slider, opacity overlay, and worker-computed pixel difference with mismatch bounding box.
  - **Brand Kits:** Reusable palettes, logos, frames, typography, and filename rules with 3 fictional starter kits and zero forced watermarks.
  - **Capture Recipes:** Declarative Zod-validated workflows (zero arbitrary JS) with guaranteed LIFO `finally` cleanup.
  - **Step Builder:** Auto-numbered visual guides exported as individual PNGs, combined sheets, offline PDF, or Markdown + `./assets/` ZIP.
- **Local Workspace & Hardened `.psnap` Backups:** 10 Dexie/IndexedDB stores, fast byte-size & thumbnail loading, storage budgets without silent deletion, and `.psnap` ZIP validation blocking path traversal, zip bombs, spoofed MIME magic bytes, executables, and SVG `<script>` injection.
- **Polished, Accessible UX:** Obsidian dark-first + daylight light + system themes, self-hosted `Outfit` font, compact drawer chrome inside Studio, `More options` progressive disclosure in the popup, and keyboard shortcuts (`Alt+Shift+V` visible, `Alt+Shift+Q` region, `Alt+Shift+F` full page, `Alt+Shift+S` open Studio).

## Local-Only Privacy & Permissions

P-Snap requires **no account**, includes **no ads or telemetry**, loads **zero remote executable code**, and makes **zero automatic outbound network requests**. No blanket `<all_urls>` host permissions are requested.

| Permission       | Type          | Purpose                                                                                                                                                                         |
| ---------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`      | Required      | Access the active tab only on explicit user gesture.                                                                                                                            |
| `scripting`      | Required      | Inject overlays, Quick Preview, element/container pickers, DOM scanners, and cleanup restoration on demand.                                                                     |
| `storage`        | Required      | Persist lightweight preferences, recent commands, and recovery metadata in `chrome.storage.local`.                                                                              |
| `downloads`      | Required      | Save exported PNG/JPEG/WebP, PDF, `.psnap`, and Markdown ZIP bundles locally.                                                                                                   |
| `offscreen`      | Required      | Run stitching, encoding, thumbnailing, pixel diffing, clipboard copy fallback, and sanitization off the service worker.                                                         |
| `clipboardWrite` | Required      | Auto-copy captures or copy images/CSS snippets on user action.                                                                                                                  |
| `debugger`       | Static (MV3)* | Enable true custom-viewport/DPR emulation via Chrome DevTools Protocol only when toggled on inside Settings; shows Chrome's native debugging infobar and detaches in `finally`. |

_\*Chrome Manifest V3 prohibits declaring `debugger` inside `optional_permissions`._

## Install Manually in Chromium (116+)

1. Download `p-snap-1.0.0-chrome.zip` and `SHA256SUMS.txt` from the release artifacts.
2. Verify the SHA-256 checksum (see below).
3. Extract the ZIP to a permanent local folder.
4. Open `chrome://extensions`, toggle **Developer mode**, click **Load unpacked**, and select the extracted folder containing `manifest.json`.

### Verify Checksums

```sh
# macOS / Linux
sha256sum -c release-artifacts/SHA256SUMS.txt

# Windows PowerShell
Get-FileHash release-artifacts\p-snap-1.0.0-chrome.zip -Algorithm SHA256
Get-Content release-artifacts\SHA256SUMS.txt
```

## Chrome Web Store Listing Status

Ready-to-upload submission materials live in `docs/release/chrome-web-store/` (`store-listing.md`, `submission-checklist.md`) and `docs/release/store-assets/` (RGB PNGs). Human review of owner license/trademark clearance, live HTTPS Privacy Policy URL (`https://projektsvision.com/products/p-snap/privacy`), and manual desktop Chrome QA is required before clicking Submit for Review.

## Known Limitations

- Optional local OCR (`tesseract.js`/WASM) is deferred from v1.0; text baked inside raster images is not automatically detected by Privacy Shield DOM scanning.
- Restricted internal browser pages (`chrome://`, Chrome Web Store) block capture and scripting per Chromium security policy.
- Clearing browser/extension data or uninstalling P-Snap permanently deletes local IndexedDB data — export `.psnap` backups regularly.
