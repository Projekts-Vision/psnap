# P-Snap — Product & Engineering Specification

**Tagline:** Beyond screenshots.  
**Publisher:** Projekts Vision  
**Distribution:** Chrome Web Store and GitHub  
**License:** MIT (proposed)  
**Architecture:** Local-first, open-source, Manifest V3  
**Version:** 1.0

This specification directs Codex, Antigravity or another engineering agent to build a production-grade visual capture studio, not a disposable prototype. The original interactive design concepts are represented here as textual layout requirements.

## 1. Product vision and principles

Combine professional screenshot capture, responsive rendering, visual composition, privacy redaction, local asset management, repeatable capture workflows and visual documentation. Target developers, designers, agencies, marketers and technical writers.

Non-negotiable: free, open source, no accounts, no advertisements, no telemetry, no mandatory watermarks, no required backend, no screenshot uploads, local processing and storage, accessible controls, transparent permissions, modular architecture and reliable tests. Prefer native browser capabilities and carefully selected open-source dependencies.

## 2. Branding discovery and design system

Before implementation inspect the repository, official website https://www.projektsvision.com, logos, SVG assets, CSS variables, typography, colors, gradients, spacing, icons, buttons, existing dark themes and brand guidelines. Produce `docs/design/brand-audit.md` and `docs/design/design-system.md`. Translate the parent brand into a distinctive P-Snap identity rather than cloning the company website. Official branding has not been verified; document unavailable assets and provisional choices.

Dark-first, premium, technical, expressive design inspired by the interaction quality of Raycast, Linear, Figma and CleanShot X, without copying proprietary assets. Use graphite surfaces, layered panels, restrained accents, visual thumbnails, purposeful motion and compact typography. Avoid generic dashboard templates, excessive glass effects, excessive gradients and emoji icons. Create an original P-Snap mark combining a P and capture corners. Tagline: Beyond screenshots.

Provisional semantic tokens (replace after brand audit):

```css
:root {
  --surface-app: #101014;
  --surface-panel: #191920;
  --surface-elevated: #22222b;
  --surface-hover: #2b2b36;
  --border-subtle: #ffffff0d;
  --border-default: #ffffff18;
  --text-primary: #f4f4f5;
  --text-secondary: #a1a1aa;
  --text-muted: #71717a;
  --accent-primary: #8b5cf6;
  --accent-hover: #a78bfa;
  --accent-subtle: #8b5cf61a;
  --status-success: #22c55e;
  --status-warning: #f59e0b;
  --status-error: #ef4444;
  --radius-sm: 6px;
  --radius-md: 10px;
  --radius-lg: 14px;
  --motion-fast: 120ms;
  --motion-normal: 180ms;
  --motion-slow: 280ms;
}
```

Centralize tokens; dark default, light and system options; locally bundled licensed fonts; Lucide and original SVG icons; visible focus; reduced motion; WCAG 2.2 AA where applicable; tooltips for icon actions; adaptive layouts; designed empty states, actionable errors and measurable progress. Motion must not affect capture fidelity.

## 3. Application surfaces and visual layouts

### Quick Capture popup

Target 380–420 CSS px width subject to Chrome limits. Header: P-Snap mark, tagline, command and settings icons. Search/action field. Two rows of three visual capture tiles: Visible, Full page, Area, Element, Container, Responsive. Favorite preset thumbnails below; prominent contextual Capture button; footer links Studio, Library, Recipes. Include recent captures, delay, quick export, shortcuts and restricted-page errors. Closing popup must not interrupt a job.

### Capture overlay

Shadow DOM isolated styling. Dim surrounding page, accent selection outline, eight resize handles, dimension label and floating toolbar. Support draggable selection, numeric dimensions, rulers, crosshairs, pixel magnifier, snapping, ratio locks, keyboard nudging and element highlighting. Overlay must never appear in output; restore page on completion or cancellation.

### Studio

Dedicated extension tab. Top bar with project name, save state and export. Left tool rail; collapsible layers/assets/history panel; central zoomable canvas; contextual right inspector; bottom zoom, canvas dimensions and export format. Resizable panels, drag-and-drop, keyboard shortcuts, pan, snapping, undo/redo, autosave and distraction-free mode. Contextual controls only. Live preview of gradients, padding, radius, shadow and browser/device frames. Allow multiple screenshots in a single composition.

### Library

Search bar, tabs for assets/projects/favorites/collections, grid/list toggle, thumbnail cards with names, dimensions, type and date, storage meter. Domain grouping, tags, filtering, bulk operations, project reopening and backup. Virtualize large lists and generate thumbnails asynchronously.

### Settings and Command Center

Settings for theme, shortcuts, privacy, storage, export defaults and permissions. Central command registry with fuzzy search, recent actions, contextual actions, shortcut hints, arrow navigation, Enter and Escape. Verify shortcut conflicts and support Chrome customization. Suggested actions: capture visible/area, responsive showcase, Privacy Shield, Library search and recipe execution.

## 4. Capture engine

Independent testable subsystem, no React dependencies. Use native browser screenshots rather than relying on html2canvas DOM reconstruction. Strategies: native viewport, region crop, element capture, scroll-and-stitch, container stitching, CDP-assisted emulation, multi-capture orchestration.

- **Visible viewport:** actual rendered content, correct browser zoom and DPR, immediate/delayed capture, clipboard/download/Studio destinations, no browser chrome or overlay.
- **Full page:** fixed/sticky elements, lazy images, fonts, animation, horizontal overflow, fractional coordinates, long pages, cancellation and scroll restoration. Prevent duplicate headers where feasible; respect Chrome capture rate limits; segment oversized images.
- **Precision region:** drag, move, resize, ratio lock, numeric dimensions, arrow keys 1 CSS px, Shift+arrow 10 px, Escape cancel, Enter confirm. Display CSS and output pixel dimensions. Snap to edges, elements and guides.
- **Smart element:** hover, parent/child hierarchy, padding, clipping, transforms and scroll into view. Region fallback for inaccessible cross-origin frames; never bypass browser restrictions.
- **Scrollable container:** vertical/horizontal capture of tables, CRM pipelines, Kanban, chats, modals and dashboards. Nested scroll containers, sticky internal headers, restore all scroll positions. Controlled scrolling for virtualized lists where feasible; document infinite/dynamic dataset limits.
- **Custom viewport:** actual rendering at specified CSS width/height, orientation, DPR, optional mobile/touch emulation, visible/full-page scope. Never misrepresent raster upscaling as responsive rendering. Evaluate debugger permission, visible notification and store review; core functionality survives denial. Verify whether optional permission is supported before promising it.
- **Delayed capture:** configurable countdown; allow hover/menu/dialog interaction; exclude countdown from output.
- **Clean capture:** temporary selection-based hiding and restoration, preview, approved selectors in recipes; never bypass authentication or access controls.
- **Multiple regions:** select several regions, export separately or compose in Studio.

Lifecycle: Idle → Preparing → Selecting (if needed) → Capturing → Processing → Persisting → Completed. Failed, Cancelled and Interrupted terminal paths must clean up overlays, styles, scroll positions, debugger sessions, locks and temporary assets. Persist recovery information and use idempotent cleanup.

```ts
export type CaptureMode = 'viewport' | 'full-page' | 'region' | 'element' | 'container' | 'custom-viewport' | 'multi-region' | 'responsive';
export interface Dimensions { width: number; height: number }
export interface Rectangle extends Dimensions { x: number; y: number }
export interface CaptureRequest {
  id: string; tabId: number; mode: CaptureMode;
  viewport?: Dimensions; region?: Rectangle; elementSelector?: string;
  deviceScaleFactor?: number; delayMs?: number;
  cleanCapture?: { hiddenSelectors: string[]; freezeAnimations: boolean };
  destination: 'studio' | 'library' | 'download' | 'clipboard';
}
export interface CaptureResult {
  captureId: string; assetIds: string[]; sourceUrl?: string; sourceTitle?: string;
  cssDimensions: Dimensions; pixelDimensions: Dimensions;
  devicePixelRatio: number; strategy: string; createdAt: number; durationMs: number;
  warnings: CaptureWarning[];
}
export interface CaptureStrategy {
  readonly id: string;
  supports(request: CaptureRequest): Promise<boolean>;
  capture(request: CaptureRequest, context: CaptureContext, signal: AbortSignal): Promise<CaptureResult>;
}
```
Contracts are starting points; define referenced types and document deviations.

## 5. Presets and responsive showcase

Visual, searchable cards with proportional thumbnails, categories, favorites, recent usage, custom creation, duplication, editing, reordering, import/export and deletion. Version built-in presets as data.

| Category | Dimensions (px) |
|---|---|
| Desktop | 1280x720, 1366x768, 1440x900, 1920x1080, 2560x1440, 3440x1440, 3840x2160 |
| Mobile/tablet | 360x640, 360x800, 390x844, 430x932, 768x1024, 1024x1366 |
| Social | 1080x1080, 1080x1350, 1080x1920, 1200x630, 1200x627, 1280x720 |
| Creative | 1600x1200, 1920x1080, 1500x500, 794x1123 (A4 ratio), 1600x1600, 2560x1080 |

Distinguish viewport CSS dimensions, native capture raster resolution and final composition canvas. A 1440x900 viewport at DPR 2 targets 2880x1800 raster pixels where supported.

Responsive Showcase: choose devices and dimensions, capture each viewport, apply original vector frames and compose in Studio. Templates: side-by-side, overlapping, desktop/mobile, desktop/tablet/mobile, stacked, freeform. Each capture editable. Preserve authenticated context where feasible without extracting credentials; warn about reloads and state changes.

## 6. Studio editor

Non-destructive editing: original image assets separate from document state. Own versioned schema independent of Fabric/Konva serialization. Preview can use reduced resolution; export uses source quality.

```ts
export interface StudioDocument {
  schemaVersion: number; id: string; name: string;
  canvas: { width: number; height: number; background: BackgroundDefinition };
  layers: StudioLayer[]; createdAt: number; updatedAt: number; revision: number;
}
export interface BaseLayer {
  id: string; name: string; visible: boolean; locked: boolean; opacity: number;
  transform: { x: number; y: number; width: number; height: number; rotation: number; scaleX: number; scaleY: number };
}
export type StudioLayer = ImageLayer | TextLayer | ShapeLayer | AnnotationLayer | FrameLayer | RedactionLayer | GroupLayer;
```

Layer operations: stable IDs, select/multi-select, rename, reorder, group, duplicate, lock, hide, delete. Image crop/mask/transform; text typography/alignment; shapes; annotations; frames; redaction; group transforms. Canvas resize, fit, zoom-to-selection, pan, precision movement, rotate, align, distribute, snap, rulers and guides.

Appearance: solid, linear/radial gradients, transparency, bundled textures, local images, reusable backgrounds, live padding/radius/shadow/frame controls. Original generic vector browser, desktop and mobile frames with customizable colors, borders, address labels and shadows; no unlicensed artwork.

Annotations: freehand, lines, straight/curved arrows, rectangles, ellipses, labels, highlights, numbered steps, callouts, magnification, measurements. Editable stroke, fill, opacity, line style, typography; document coordinates.

Undo/redo: reversible transactions or patches, consolidate drag/slider operations; no duplicate raster per action. Cover creation, deletion, transform, styling, background, crop and grouping. Document irreversible deletion/sanitization separately.

Export: independent renderer, PNG lossless/transparency, JPEG and WebP quality, editable project bundle, clipboard where supported, optional PDF. Custom filenames, dimensions, scale, quality, batch, estimated size where practical, progress/cancel/errors, safe allocation and tiling. Preview/export fidelity within documented tolerance.

## 7. Signature features

### Privacy Shield

Local DOM inspection and deterministic matching for email, phone, common payment patterns, IP addresses, selected form fields and user patterns. Review candidates; never guarantee completeness. Evaluate optional local OCR for raster images only, no cloud or remote executable code. Blur/pixelation are visual effects, not secure redaction. Opaque masks for sensitive content. Editable redaction retains original; permanent sanitization creates raster with original pixels removed. Do not retain sensitive originals in sanitized bundles, thumbnails or previews; explain shared asset references before deletion. Verify at pixel level.

### Developer Lens

Computed dimensions, padding, margin, radius, font family/size/weight/line height, foreground/background colors. Selectively include measurements in exports, copy CSS values. Focus on visual documentation, not replacing DevTools.

### Before & After

Side-by-side, vertical/horizontal split slider, opacity overlay, pixel difference in worker, dimension mismatch warnings, static composition export.

### Brand Kits

Multiple client kits: colors, gradients, logos, fonts, backgrounds, frames, annotation styles, optional watermarks, canvas sizes, filename rules. Starter kits allowed; no forced company branding on exports.

### Capture Recipes

Declarative schema-validated workflows: validate page → apply viewport → temporary adjustments → capture → composition template → brand kit → export → library; restore page in guaranteed cleanup even on failure. User initiated only; no arbitrary JavaScript or background surveillance.

```ts
export interface CaptureRecipe {
  schemaVersion: number; id: string; name: string;
  capture: { mode: CaptureMode; viewportPresetId?: string; delayMs: number; scaleFactor: number };
  pageAdjustments: { hiddenSelectors: string[]; freezeAnimations: boolean };
  composition: { templateId?: string; brandKitId?: string; canvasPresetId?: string };
  export: { format: 'png' | 'jpeg' | 'webp'; quality?: number; filenamePattern: string };
  createdAt: number; updatedAt: number;
}
```

### Step Builder

Capture multiple screenshots, automatic numbering, annotations, reorder, captions, export individual images, combined image, optional PDF or Markdown plus assets. Reuse Studio, capture, library and export modules.

## 8. Local persistence

IndexedDB via Dexie for blobs and structured data; chrome.storage.local for lightweight preferences. No large base64 screenshots in Chrome storage. Transactions, stable asset references, migrations, recovery and async thumbnails.

```ts
db.version(1).stores({
  assets: 'id, createdAt, mimeType, byteSize',
  thumbnails: 'id, assetId, updatedAt',
  captures: 'id, createdAt, domain, mode, favorite',
  projects: 'id, updatedAt, createdAt, favorite',
  collections: 'id, name, updatedAt',
  collectionItems: '[collectionId+itemId], collectionId, itemId',
  presets: 'id, category, favorite, updatedAt',
  brandKits: 'id, name, updatedAt',
  recipes: 'id, name, updatedAt',
  jobs: 'id, status, updatedAt'
});
```
Validate actual schema and index types (including favorite flags) against IndexedDB constraints. Configurable application budgets: 250 MB, 500 MB, 1 GB, 2 GB, custom; not guaranteed browser quotas. Estimate usage where supported; never silently delete projects; clean abandoned temporary artifacts and regenerable caches according to documented policy.

Backup/import individual projects, kits, presets, recipes and full workspace. Versioned ZIP-based `.psnap` format: manifest.json, document.json, assets/, previews/. Validate schema, archive paths, MIME types, sizes, references; prevent path traversal, decompression bombs and executable content. Warn that uninstall or data clearing can remove local data.

## 9. Engineering architecture

Recommended stack: WXT, Manifest V3, strict TypeScript, React, Tailwind with semantic tokens, Motion/CSS, Zustand, Dexie, Konva or Fabric (choose one after prototype), Canvas/OffscreenCanvas, Web Workers, Zod, Lucide, pnpm, Vitest, Testing Library, Playwright, ESLint, Prettier, GitHub Actions. Verify compatibility, maintenance and licenses.

Architecture: popup/Studio/Library/overlay → typed validated messaging → MV3 service worker for privileged operations and job coordination → capture/processing/export engines → repositories → IndexedDB and Chrome local storage. Heavy processing in appropriate extension/offscreen documents or workers. Service worker is not a persistent backend.

Boundaries: domain (pure models/invariants), application (use cases), capture (strategies), editor (document operations/rendering adapter), processing (workers), persistence (repositories/migrations), platform (Chrome adapters), messaging (validated transport), UI (components), export (render/encode). Domain must not import React, Chrome, IndexedDB or renderer internals. UI must not directly manipulate database internals.

Suggested repository:

```text
p-snap/
  .github/workflows/{ci,security,release}.yml
  .github/ISSUE_TEMPLATE/
  entrypoints/{background.ts,content.ts,popup/,studio/,library/,options/,offscreen/}
  src/
    domain/{capture,assets,documents,presets,recipes,brand-kits}/
    application/{use-cases,commands,orchestration}/
    capture/{strategies,selection,stitching,emulation,cleanup,coordinator}/
    editor/{document,renderer,layers,commands,history,tools}/
    processing/{workers,raster,thumbnails,redaction}/
    export/{renderers,encoders,bundles}/
    storage/{database,repositories,migrations,maintenance}/
    platform/{chrome,permissions,capabilities}/
    messaging/{contracts,validation,transport}/
    features/{responsive-showcase,privacy-shield,developer-lens,comparisons,step-builder,library}/
    ui/{components,primitives,layouts,hooks,icons,themes}/
    shared/{errors,validation,utilities}/
  public/{icons,fonts,frames,textures}/
  tests/{unit,integration,e2e,fixtures,visual,performance}/
  scripts/{verify,ratchets,package,release}/
  docs/{architecture,design,security,permissions,development,release}/
  README.md LICENSE CONTRIBUTING.md SECURITY.md CODE_OF_CONDUCT.md
  CHANGELOG.md PRIVACY.md THIRD_PARTY_NOTICES.md AGENTS.md
  package.json pnpm-lock.yaml tsconfig.json wxt.config.ts
```
Avoid empty abstractions just to match this tree.

```ts
export interface MessageEnvelope<T> { protocolVersion: number; requestId: string; type: string; payload: T }
export type MessageResponse<T> =
  | { ok: true; requestId: string; data: T }
  | { ok: false; requestId: string; error: { code: string; message: string; recoverable: boolean } };
```
Runtime validation, sender/context/tab ownership and permission checks. Persist large blobs once; communicate identifiers or bounded transfers. Recover interrupted jobs after worker suspension; no indefinite keepalive tricks. Per-tab locks, bounded concurrency, cancellation, timeouts, unique job ownership, idempotent cleanup. Popup closure/tab closure/browser restart must not corrupt data.

Memory: RGBA bytes = width × height × 4 × simultaneous buffers. A 4K buffer is ~31.6 MiB. Use bounded decoding, workers, lazy loading, thumbnail caching, reusable buffers, object URL cleanup, safe canvas allocation and tiled processing. Avoid UI-thread expensive work and repeated base64 conversions.

## 10. Security, privacy and permissions

Candidate permissions: activeTab, scripting, storage, downloads, offscreen, debugger, clipboardWrite. Verify current Chrome requirements, optional permission eligibility and least privilege. Avoid blanket host access. Document each permission, requesting context, purpose, necessity and fallback in `docs/permissions/permissions.md`.

No remotely hosted executable code, unsafe eval, arbitrary imported scripts, unsanitized HTML or unnecessary external messaging. Bundle licensed runtime assets locally. External links intentional and user initiated. No default transmission of screenshots, URLs, titles, customer data or project metadata. Privacy policy must accurately explain access, storage, deletion, advanced permissions and uninstall behavior.

Threat model in `docs/security/threat-model.md`: malicious page messages → sender/schema validation; unsafe imports → archive validation; leakage → local storage/export controls; excessive allocations → limits; malicious recipes → declarative only; supply chain → scanning; DOM changes → cleanup; debugger sessions → detach/recovery; sensitive logs → redaction; unauthorized access → least privilege. Never log raw screenshot content, page text or sensitive URL parameters.

## 11. Quality gates, ratchets and verification

Machine-readable baselines and executable checks must block regressions, not merely report metrics. Never disable gates, delete failing tests, lower coverage or suppress errors to pass a build.

| Metric | Gate |
|---|---|
| TypeScript errors, lint errors/warnings | Zero |
| Unjustified any, circular dependencies, forbidden imports | Zero |
| Failing tests, unhandled test rejections | Zero |
| Unapproved licenses, unresolved critical security findings | Zero |
| High security findings | Zero or documented release-blocking review |
| Bundle size, performance | No unexplained regression |
| Coverage | Must not decrease |
| Duplication | Must not increase beyond baseline |
| Accessibility | No serious/critical violations on tested surfaces |

Proposed coverage targets: domain 95%, capture coordination 90%, persistence/migrations 90%, document operations 90%, messaging/validation 90%, overall lines 85%, branches 80%. Meaningful assertions only. Proposed maintainability review thresholds: files 400 lines, functions 60 lines, cyclomatic complexity 12, cognitive complexity 15, parameters 5, nesting 4. Scoped documented exceptions; do not split cohesive algorithms artificially.

### Verification scripts

```json
{
  "scripts": {
    "dev": "wxt",
    "build": "wxt build",
    "zip": "wxt zip",
    "typecheck": "tsc --noEmit",
    "lint": "eslint . --max-warnings 0",
    "format:check": "prettier --check .",
    "test": "vitest run",
    "test:coverage": "vitest run --coverage",
    "test:e2e": "playwright test",
    "test:visual": "playwright test --project=visual",
    "verify:architecture": "node scripts/verify/architecture.mjs",
    "verify:ratchets": "node scripts/ratchets/check.mjs",
    "verify:permissions": "node scripts/verify/permissions.mjs",
    "verify:bundle": "node scripts/verify/bundle.mjs",
    "verify:licenses": "node scripts/verify/licenses.mjs",
    "verify": "node scripts/verify/all.mjs"
  }
}
```
Implement every referenced script; aggregate verification exits nonzero on mandatory failure.

### Testing matrix

Unit: request validation, coordinates, DPR, crop/stitch geometry, document operations, transforms, undo/redo, presets, recipes, export settings, filename sanitization, migrations. Pure domain tests independent of browser APIs.

Integration: messaging, capture coordination, transactions, persistence, asset references, workers, import/export round trips, permissions, interrupted jobs. Mocks must include failure paths.

E2E deterministic local fixtures: static landing page, sticky header, long document, nested scroll panel, horizontal table, responsive page, lazy images, animated page, Shadow DOM, cross-origin iframe, virtualized list, high-DPI layout, restricted browser page, dynamic dashboard. Persistent Chromium context where supported; manual actual Chrome tests for permissions, debugger and packaging.

Visual regression: popup, overlay, Studio, Library, settings, command palette, presets, export dialog, Privacy Shield, responsive showcase, error states; dark/light, compact/large displays, zoom levels. Deterministic data/fonts/motion. Review baseline changes; never blindly update.

Capture fidelity: fixtures with known color blocks, one-pixel lines, checkerboards, coordinate labels. Exact supported output dimensions, region alignment within one output pixel on deterministic fixtures, no missing/duplicated stitch rows, no overlay pixels, scroll restoration within browser constraints, correct DPR, transparency, preview/export fidelity, sanitized pixels removed. Document image-diff tolerances.

Performance benchmarks (proposed, not measured): warm popup <250 ms, cached Library 100 assets <500 ms, viewport capture <1 s excluding delay, Studio typical image <1.5 s, editor target 60 FPS, 1080p PNG export <2 s, 4K PNG <5 s. Full-page bounded with progress; cancellable long operations; minimal idle work. Record hardware/browser, median and p95. Full-page time depends on page height and strategy.

Failure testing: low storage, denied permissions, closed tab/popup, suspended service worker, cancellation, restart, invalid imports, worker failure, oversized images, interrupted transactions. No persistent page modifications or corrupted existing projects.

### Manual acceptance checklist

- [ ] Approved P-Snap branding and dark/light visual review
- [ ] All advertised capture modes tested on real websites
- [ ] Exact viewport/output dimensions verified
- [ ] Full-page duplicate element and nested container tests
- [ ] Overlay excluded; page styles and scroll restored
- [ ] Debugger detached on success/failure/cancel
- [ ] Complete Studio editing/export and undo/redo workflow
- [ ] Projects survive restart; large Library tested
- [ ] Backup/restore round trip
- [ ] Permanent redaction pixel verification
- [ ] Keyboard navigation and accessibility
- [ ] No unexpected outbound network requests
- [ ] Permissions match documented features
- [ ] All automated gates pass
- [ ] Production ZIP installs and works

No checkbox completed without evidence.

## 12. Open-source distribution

Proposed official repository: https://github.com/projektsvision/p-snap (availability unverified). Proposed product page: https://projektsvision.com/tools/p-snap (not confirmed existing).

README: original logo, tagline, actual screenshots, feature overview, installation, development setup, architecture, privacy, contribution, license and official links. No fabricated badges, metrics or downloads. MIT proposed; confirm ownership and rights to release code/assets, third-party licenses, fonts/icons/textures. Separate branding policy. Contributor guide, issue/PR templates, security reporting, code of conduct, changelog, third-party notices.

```sh
git clone https://github.com/projektsvision/p-snap.git
cd p-snap
pnpm install --frozen-lockfile
pnpm dev
pnpm verify
pnpm build
pnpm zip
```
Verify commands before publication. No undocumented credentials or private services required.

CI: locked install → formatting/lint/typecheck/architecture → unit/integration → coverage/ratchets → production build → extension E2E → visual/bundle → security/license → merge only if passed. Protect main. Release versioned ZIP, checksums, changelog and build artifacts. Least-privilege workflows, no secrets in repo. Human approval for initial store publication.

## 13. Website and SEO

Dedicated branded product landing page with dark premium hero, actual interface screenshots, demos, feature explanations, privacy commitments, install and GitHub links, documentation and FAQ. Suggested copy: **Capture anything. Create something extraordinary.** P-Snap is a free, open-source visual capture studio for your browser. Capture websites, build professional compositions, protect sensitive information and organize screenshots entirely on your device.

SEO: descriptive title/meta, canonical, Open Graph/social preview, semantic HTML, accessible alt text, accurate software application structured data, sitemap. No fabricated ratings/reviews/install counts. Tutorials: full-page capture, scrollable dashboards, responsive portfolios, secure redaction, software documentation. GitHub/store backlinks do not guarantee rankings; focus on real adoption and naturally earned links.

Chrome Web Store: original icons and promotional assets, actual screenshots, descriptions, privacy disclosures, permission justifications, support and official links. Verify current submission requirements before release. Advertise only implemented functionality.

## 14. Roadmap

| Phase | Scope |
|---|---|
| 00 | Brand audit, architecture decisions, repository, design system, tooling, CI |
| 01 | Viewport/region/full-page/element capture, overlay, permissions, export |
| 02 | Containers, viewport emulation, clean capture, delay, responsive orchestration |
| 03 | Studio document model, layers, canvas, annotations, backgrounds, frames, history, renderer |
| 04 | Library, persistence, collections, search, backups, storage |
| 05 | Privacy Shield, Developer Lens, Responsive Showcase, comparisons, Brand Kits, Recipes |
| 06 | Step Builder, batch operations, templates, advanced exports |
| 07 | Performance, security, accessibility, regression and permissions hardening |
| 08 | Public repo, docs, landing page, package and store submission |

Every phase ends with working verified software and a report: implemented functionality/modules, decisions/deviations, actual UI screenshots, tests/coverage/ratchets, bundle/performance changes, limitations, manual evidence and next phase. Do not advance with failing foundations.

First public release: visible/full-page/region/element, visual presets, custom viewport, local history, Studio, backgrounds/frames, annotations, privacy redaction, projects/backups, responsive showcase, verified container capture, brand kits and basic recipes. Later: advanced Developer Lens, pixel difference, Step Builder, optional local OCR and advanced batch. Cohesive release over incomplete feature count.

Estimated focused AI-assisted engineering days: core capture 3–5; advanced capture 3–6; Studio 5–10; workspace 3–5; signature features 5–10; hardening/release 4–7. Total 23–43 sequential days for major scope, excluding external review and optional work. Estimates not commitments.

## 15. Mandatory agent execution directive

Engineer P-Snap as a production-grade open-source product representing Projekts Vision. Inspect repository, environment and official brand before coding. Establish architecture, design tokens, quality gates and verification strategy first. Reuse existing utilities, components and contracts; avoid parallel implementations. Maintain strict TypeScript, modularity, documented decisions and meaningful tests. No unnecessary dependencies, remote services, accounts, telemetry, ads or cloud storage. Prioritize fidelity, responsiveness, privacy, reliability and polish.

No placeholder screens, fake data, fabricated statistics or nonfunctional controls presented as complete. Every control must work, be validly disabled or explicitly unavailable. Verify incrementally. Never bypass tests, lower ratchets or suppress errors to pass. Investigate browser limitations and implement documented safe fallbacks; never simulate success. Preserve data and backward compatibility, test migrations. Restore temporary webpage changes, release privileged sessions, support cancellation/recovery. Verify functionality, visuals, accessibility, performance and failure behavior before declaring completion.

Definition of done: implemented functionality, approved design, handled edge cases, passing tests, current docs, accessibility review, acceptable performance and no regressions. Release additionally requires production build, actual installed extension test, all mandatory ratchets, security/permission review, accurate docs and reproducible artifacts.

### Required final engineering report

```text
P-SNAP RELEASE VERIFICATION
Version:
Commit SHA:
Build artifact:
Chrome version:
Test environment:

IMPLEMENTATION
Completed features:
Deferred features:
Known limitations:

QUALITY
TypeScript errors:
Lint errors:
Lint warnings:
Architecture violations:
Circular dependencies:
Unit tests:
Integration tests:
End-to-end tests:
Line coverage:
Branch coverage:
Ratchet status:

SECURITY
Dependency findings:
Permission review:
Privacy review:
Import validation:
Redaction verification:

PERFORMANCE
Popup startup:
Studio startup:
Capture benchmark:
Export benchmark:
Bundle size:
Memory benchmark:

DESIGN
Brand audit:
Dark theme:
Light theme:
Visual regression:
Accessibility:
Manual UI review:

RELEASE
Production build:
ZIP validation:
Installation test:
Documentation:
License review:
Store listing readiness:

FINAL STATUS: PASS / FAIL / BLOCKED
```
Never fabricate results. Mark unexecuted tests NOT RUN and unverified features UNVERIFIED.

Save this file as `docs/PRODUCT_SPEC.md`; establish `AGENTS.md` for persistent engineering instructions. Start Phase 00. Official branding, name/trademark availability, license choice, dependency compatibility, store requirements and performance budgets require verification. Visual descriptions are design directions, not finalized assets or implemented screenshots.

**P-Snap — Beyond screenshots. Capture precisely. Create beautifully. Share confidently.**
