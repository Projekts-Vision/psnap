# P-Snap Permissions Reference

P-Snap follows **least privilege** on Manifest V3. It declares **no blanket host permissions** (`<all_urls>`, `*://*/*`), performs all processing locally on the device, and makes zero outbound network requests.

## Manifest Permissions Allowlist

| Permission       | Type                       | Request Context                                                                                                                                                                                              | Purpose                                                                                                                                                                                        | Necessity                                                                                                                                            | Fallback if Unavailable / Denied                                                                                                                                                             |
| ---------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`      | Required                   | User invokes P-Snap (popup, toolbar click, keyboard command)                                                                                                                                                 | Temporary access to the active tab to capture its visible viewport and inject the capture overlay on demand                                                                                    | Required for native `captureVisibleTab` and on-demand script injection without broad host permissions                                                | Restricted browser pages (`chrome://`, `edge://`, `about:`, Web Store) display an actionable error message and cannot be captured                                                            |
| `scripting`      | Required                   | User starts region/element/container/clean capture or Privacy Shield / Developer Lens scan                                                                                                                   | On-demand injection of the Shadow DOM capture overlay and DOM inspection helpers via `chrome.scripting.executeScript`                                                                          | Required because P-Snap does not declare persistent content-script host matches                                                                      | Viewport-only capture still works where `activeTab` applies; overlay-dependent modes report the injection failure cleanly                                                                    |
| `storage`        | Required                   | Popup, Studio, Library, Options, and background service worker                                                                                                                                               | Persists lightweight preferences, recent commands, and recovery journal metadata in `chrome.storage.local` (large binary assets live in IndexedDB via Dexie, never base64 in `chrome.storage`) | Required for preferences and MV3 service worker restart recovery                                                                                     | Falls back to in-memory defaults for the current session with a non-blocking warning                                                                                                         |
| `downloads`      | Required                   | User triggers PNG/JPEG/WebP/PDF/ZIP download export or quick-download destination                                                                                                                            | Saves exported files and `.psnap` archives directly via `chrome.downloads.download` with sanitized filenames                                                                                   | Required for reliable downloads from the MV3 service worker and silent batch exports                                                                 | In extension page contexts (Studio/Library), falls back to an anchor `<a download>` blob URL download                                                                                        |
| `offscreen`      | Required                   | Capture stitching, cropping, raster sanitization, pixel-diff, or thumbnailing requested from the service worker                                                                                              | Opens a single-instance hidden offscreen document (`offscreen.html`) providing `Canvas2D` / `OffscreenCanvas` APIs unavailable in MV3 service workers                                          | Required because MV3 service workers lack DOM/canvas decoding and encoding APIs                                                                      | Where an extension tab (Studio) is active, processing can fall back to the page/worker context                                                                                               |
| `clipboardWrite` | Required                   | User clicks Copy Image / Copy CSS / chooses clipboard capture destination                                                                                                                                    | Writes rendered PNG blobs to the system clipboard via `navigator.clipboard.write([new ClipboardItem(...)])`                                                                                    | Required for one-click copy workflows without extra permission prompts                                                                               | Automatically offers download or Save to Library when clipboard write is unsupported or rejected                                                                                             |
| `debugger`       | Required (MV3; user-gated) | Static MV3 declaration (Chrome prohibits `debugger` in `optional_permissions`); P-Snap attaches **only** on explicit user action for Custom Viewport / Responsive Showcase emulation when enabled in Options | Attaches `chrome.debugger` temporarily to override device metrics (`Emulation.setDeviceMetricsOverride`) and capture exact emulated viewports without raster upscaling                         | Chrome MV3 disallows `debugger` as an optional permission, while Chrome always displays its native top debugging infobar whenever a session attaches | If the user disables CDP Viewport Emulation in Options or cancels Chrome's debugging infobar, P-Snap gracefully falls back to standard non-emulated capture with an honest dimension warning |

## Explicitly Excluded Permissions

P-Snap intentionally does **not** request:

- `<all_urls>`, `http://*/*`, `https://*/*` (no blanket host access)
- `tabs` (not required; `activeTab` supplies active tab metadata on user gesture)
- `history`, `bookmarks`, `cookies`, `webRequest`, `proxy`, `browsingData`, `clipboardRead`
- `identity`, `management`, `nativeMessaging`, `background`

## Content Security Policy (MV3)

Extension pages enforce a strict local-only CSP:

- `script-src 'self'` (no remote scripts, no `'unsafe-eval'`, no inline scripts)
- `object-src 'self'`
- `base-uri 'self'`
- `worker-src 'self'`
- `connect-src 'self' data: blob:`
- All fonts (`outfit-latin.woff2`), icons, frames, and textures are bundled locally inside `public/`

## Permission Lifecycle Rules

1. **Static MV3 Declaration for `debugger`**: Chrome Manifest V3 does not permit `"debugger"` inside `optional_permissions` and does not support runtime revocation via `chrome.permissions.remove`. P-Snap declares it statically in `permissions`, gates attachment behind the explicit in-app **"Enable CDP Viewport Emulation"** preference (`psnap_cdp_emulation_enabled`) plus a direct user action, and never attaches on install, startup, or unrelated tabs.
2. **Visible Browser Notice**: Whenever `chrome.debugger` attaches, Chrome displays its native debugging infobar. Cancelling that infobar cleanly falls back to standard capture.
3. **Orphan Cleanup**: On service worker startup and job terminal states (`completed`, `failed`, `cancelled`, `interrupted`), P-Snap detaches any orphaned `chrome.debugger` sessions it owns.
4. **Transparency**: UI surfaces display live permission status from `chrome.permissions.contains` alongside the in-app CDP emulation toggle in Options → Permissions.

## Machine-Readable Allowlist

```json
{
  "required": [
    "activeTab",
    "scripting",
    "storage",
    "downloads",
    "offscreen",
    "clipboardWrite",
    "debugger"
  ],
  "optional": [],
  "hostPermissions": []
}
```
