# Release & Submission Checklist — P-Snap v1.0.0

Follow both checklists sequentially with human sign-off before public publication.

## 1. Automated Gate & Artifact Prep

- [ ] Confirm `package.json`, `wxt.config.ts`, `CHANGELOG.md`, and `docs/release/github/RELEASE_NOTES_v1.0.0.md` all match version `1.0.0`.
- [ ] Run full verification: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm verify && pnpm test:e2e`.
- [ ] Confirm zero lowered thresholds in `scripts/ratchets/baseline.json`.
- [ ] Build site & verify zero external requests / zero broken links: `pnpm --dir site build`.
- [ ] Package reproducible release artifacts: `pnpm zip && pnpm release:prepare`.
- [ ] Verify outputs in `release-artifacts/`:
  - `p-snap-1.0.0-chrome.zip` (size well under 4 MiB budget, zero `.map`, zero `.wasm`)
  - `release-manifest.json`
  - `SHA256SUMS.txt`

## 2. Owner Legal, Brand & Domain Readiness

- [ ] Owner confirms MIT license text and ownership of all source code and procedural/brand assets (`LICENSE`).
- [ ] Confirm separate trademark/branding policy and run name availability check for **P-Snap**.
- [ ] Verify live HTTPS URLs before publishing:
  - Website: `https://projektsvision.com/products/p-snap/`
  - Privacy Policy: `https://projektsvision.com/products/p-snap/privacy` (deploy `site/dist/privacy.html`)
  - GitHub Repository & Support: `https://github.com/Projekts-Vision/psnap`
  - Security Advisory URL in `SECURITY.md`: `https://github.com/Projekts-Vision/psnap/security/advisories/new`

## 3. Manual Desktop Chrome Smoke Test (Unpacked Production ZIP)

- [ ] Extract `release-artifacts/p-snap-1.0.0-chrome.zip` into a clean folder and load unpacked in a fresh Chrome profile.
- [ ] Verify toolbar icon (`16/32`) shows crisp Projekts-P + Snap mark and all 4 shortcuts bind cleanly (`Alt+Shift+V`, `Alt+Shift+Q`, `Alt+Shift+F`, `Alt+Shift+S`).
- [ ] Click toolbar icon on a real HTTPS webpage → confirm `Auto-copy` copies to clipboard and floating **Quick Preview** opens with Draw, Rectangle, Arrow, Highlight, and Blur.
- [ ] Verify Copy, Download (annotated PNG), and Open in Studio (annotations become editable layers).
- [ ] Verify full-page capture, nested container capture, Privacy Shield permanent sanitization (opaque mask + zero leaked thumbnail), Developer Lens, Responsive Showcase, Before & After, Brand Kits, Capture Recipes cleanup, and Step Builder exports.
- [ ] Verify CDP Viewport Emulation toggle defaults **OFF**; when toggled **ON**, Chrome shows the native debugging infobar and P-Snap detaches on completion, cancellation, and error.
- [ ] Verify zero unexpected outbound requests in DevTools Network panel and zero console errors.
- [ ] Restart Chrome and confirm Library projects persist cleanly.

## 4. GitHub Release Steps

- [ ] Tag release commit `v1.0.0` (only after owner approves branch protection & CI green on `main`).
- [ ] Confirm `.github/workflows/release.yml` succeeds and creates a **draft** release.
- [ ] Verify attached files: `p-snap-1.0.0-chrome.zip`, `release-manifest.json`, `SHA256SUMS.txt`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md`.
- [ ] Paste `docs/release/github/RELEASE_NOTES_v1.0.0.md` body (updating URLs if finalized differently) and publish after human review.

## 5. Chrome Web Store Developer Dashboard Submission

- [ ] Open Chrome Web Store Developer Dashboard → **New item**.
- [ ] Upload `release-artifacts/p-snap-1.0.0-chrome.zip`.
- [ ] **Store Listing tab:** copy Title, Short Description (`127/132` chars), Full Description, Category, Language, Website & Support URLs from `docs/release/chrome-web-store/store-listing.md`.
- [ ] **Graphics assets:** upload `docs/release/store-assets/store-icon-128x128.png` (`96×96` artwork + `16px` transparent padding; `icon-512.png` for GitHub/branding), all 5 `screenshot-{1..5}-*-1280x800.png` 24-bit RGB PNGs, `cws-promo-tile-440x280.png`, and `cws-marquee-1400x560.png`.
- [ ] **Privacy tab:** enter Single Purpose Statement, exact justifications for all 7 permissions (`activeTab`, `scripting`, `storage`, `downloads`, `offscreen`, `clipboardWrite`, `debugger`), select **No remote code**, **No user data collected**, check all 3 certification boxes, and paste the live Privacy Policy URL.
- [ ] **Distribution tab:** set visibility (Public / Unlisted for initial smoke test) and pricing (Free).
- [ ] Record human approval and click **Submit for Review**.
