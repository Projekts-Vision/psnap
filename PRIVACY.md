# Privacy Policy — P-Snap

**Last updated:** 2026-12-24  
**Publisher:** [Projekts Vision](https://projektsvision.com/)  
**Official web policy:** [https://projektsvision.com/products/p-snap/privacy](https://projektsvision.com/products/p-snap/privacy)  
**Product hub:** [https://projektsvision.com/products/p-snap](https://projektsvision.com/products/p-snap)  
**Architecture:** Local-first Manifest V3 browser extension

P-Snap is built so your captures stay on your device. This document accurately describes what P-Snap accesses, stores, exports, and deletes.

## 1. Zero Collection, Zero Telemetry, Zero Accounts

- P-Snap requires **no account**, login, or subscription.
- P-Snap contains **no advertising SDKs**, **no analytics**, and **no telemetry**.
- P-Snap makes **zero automatic outbound network requests** and **never uploads** screenshots, page contents, URLs, page titles, project files, brand kits, or recipes to Projekts Vision or any third party.
- P-Snap loads **no remotely hosted executable code** and bundles its fonts, icons, textures, and scripts locally.

## 2. Permissions & Why They Are Used

| Permission       | Required?         | Purpose                                                                                                                                                                                                                                                                   | When Accessed                                                                                                                                                                                                         |
| ---------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`      | Yes               | Read viewport metadata and capture pixels of the currently active tab.                                                                                                                                                                                                    | Only after you trigger a capture or inspection action.                                                                                                                                                                |
| `scripting`      | Yes               | Inject the temporary capture overlay, floating Quick Preview mini-annotator, element picker, scroll helpers, and cleanup script.                                                                                                                                          | Only during an active capture, Quick Preview, element pick, Privacy Shield DOM scan, or Developer Lens inspection.                                                                                                    |
| `storage`        | Yes               | Persist lightweight preferences (`autoCopyToClipboard`, `preferredCaptureDestination`), recent commands, and recovery journal metadata in `chrome.storage.local`.                                                                                                         | On settings read/write and job recovery. Large image blobs are never placed in `chrome.storage.local`.                                                                                                                |
| `downloads`      | Yes               | Save exported images, annotated Quick Preview PNGs, `.psnap` backup ZIPs, PDFs, and Markdown + `./assets/` archives to your device.                                                                                                                                       | Only when you click Export or Download.                                                                                                                                                                               |
| `offscreen`      | Yes               | Run image stitching, encoding, thumbnail generation, pixel diffing, clipboard copy fallback, and pixel redaction outside the service worker.                                                                                                                              | Only during active processing/export jobs.                                                                                                                                                                            |
| `clipboardWrite` | Yes               | Automatically copy captures (when Auto-copy is enabled) or copy images and CSS snippets to your system clipboard.                                                                                                                                                         | Only after a capture when Auto-copy is toggled on, or when you explicitly trigger Copy.                                                                                                                               |
| `debugger`       | Yes (Static MV3)* | Attach Chrome DevTools Protocol temporarily to emulate exact custom viewports, touch, or DPR for Custom Viewport and Responsive Showcase captures. Chrome displays a visible debugging infobar while attached, and P-Snap detaches on completion, cancellation, or error. | Never attached automatically. Only attaches when you explicitly enable the in-app **Enable CDP Viewport Emulation** toggle and run an emulation capture. Core capture falls back gracefully if disabled or cancelled. |

_\*Chrome Manifest V3 prohibits declaring `debugger` inside `optional_permissions`; it must be listed in static `permissions`. P-Snap never attaches `debugger` to unrelated tabs or in the background, and detaches in `finally`._

P-Snap does not request blanket `<all_urls>` host permissions or background web-request interception.

## 3. Local Data Storage

- **IndexedDB (via Dexie):** Stores original captured image blobs, async thumbnails, capture metadata (including source URL and title for grouping/display), Studio projects, collections, presets, Brand Kits, Capture Recipes, and job state records locally in your browser profile.
- **`chrome.storage.local`:** Stores small user settings and UI preferences.
- **No cloud sync:** Data does not automatically sync between devices or browsers.

## 4. Redaction & Privacy Shield Limitations

- Privacy Shield performs deterministic local DOM inspection for common patterns (email addresses, phone numbers, Luhn-valid payment card patterns, IPv4/IPv6 addresses, selected form fields, and user-defined patterns).
- Automated detection **cannot guarantee completeness**. Always review detected regions and manually mask anything missed before sharing.
- **Visual blur and pixelation are not secure redaction.** Use opaque masks and **permanent sanitization** when removing sensitive data.
- Permanent sanitization creates a new flattened raster with original sensitive pixels removed. Sanitized bundles, thumbnails, and previews exclude the sensitive original when exporting sanitized output.
- Because P-Snap v1.0 does not bundle OCR, text baked purely into raster images (`<img>`, `<canvas>`, video frames) is **not** automatically detected by DOM scanning.

## 5. Logging Hygiene

Internal diagnostic logging uses a redacting logger that strips raw image bytes, page text content, and URL query parameters/tokens before emitting console messages.

## 6. Deleting Data & Uninstall Behavior

- You can delete individual captures, projects, Brand Kits, presets, or recipes inside the Library and Settings views. Safe garbage collection removes unreferenced temporary artifacts and regenerable caches without silently deleting saved projects.
- **Clearing browser/extension storage or uninstalling P-Snap permanently deletes all local IndexedDB projects and preferences.** Export `.psnap` backup archives before uninstalling or switching devices.

## 7. Local Product Site (`PSNAP/site/`)

The self-contained P-Snap documentation and landing site loads self-hosted fonts and local assets only, with zero tracking cookies, zero third-party analytics scripts, and zero external CDN requests.

## 8. Contact

For privacy questions, policy updates, or security concerns:

- **Repository & Issues:** [github.com/Projekts-Vision/psnap](https://github.com/Projekts-Vision/psnap)
- **Private Security Advisories:** [github.com/Projekts-Vision/psnap/security/advisories/new](https://github.com/Projekts-Vision/psnap/security/advisories/new)
