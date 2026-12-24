# Chrome Web Store Listing — P-Snap v1.0.0

Canonical submission copy and step-by-step release checklists live in:

- [docs/release/chrome-web-store/store-listing.md](chrome-web-store/store-listing.md) — Store title, `127/132`-char short description, full description, single-purpose statement, exact justifications for all 7 manifest permissions (including static MV3 `debugger` + opt-in toggle), Privacy Practices checkboxes, and Privacy Policy URL (`https://projektsvision.com/products/p-snap/privacy`).
- [docs/release/chrome-web-store/submission-checklist.md](chrome-web-store/submission-checklist.md) — Automated gates, owner readiness, manual Chrome smoke test, GitHub Release, and CWS Developer Dashboard upload checklist.
- [docs/release/github/RELEASE_NOTES_v1.0.0.md](github/RELEASE_NOTES_v1.0.0.md) — GitHub v1.0.0 release notes.

_(This file is retained as a required release-check reference by `scripts/release/prepare-release.mjs`.)_

## Quick Summary

- **Title:** `P-Snap — Beyond Screenshots`
- **Short Description (`127/132` chars):** `Beyond screenshots. Auto-copy, quick-annotate, compose studio visuals, redact locally, and organize with zero telemetry or ads.`
- **Host Permissions:** None (`host_permissions: []`).
- **Required Permissions:** `activeTab`, `scripting`, `storage`, `downloads`, `offscreen`, `clipboardWrite`, `debugger` (static MV3; gated behind explicit in-app opt-in toggle, native debugging infobar, `finally` detach, graceful fallback).
- **Privacy Disclosure:** Zero remote code, zero accounts, zero telemetry, zero user data collected or sold.
- **Ready Assets (`docs/release/store-assets/`):** `store-icon-128x128.png` (`96×96` + `16px` padding), `icon-128.png`, `icon-512.png`, 5× `1280×800` 24-bit RGB PNG screenshots (`quick-preview`, `studio`, `popup`, `privacy-shield`, `library` on real Projekts Vision & Northstar Billing apps), `1400×560` marquee tile, `440×280` small promo tile, and `1200×630` Open Graph card.
