# AGENTS.md — P-Snap Engineering Rules

Persistent instructions for coding agents working in `PSNAP/`.
Canonical specification: [`docs/PRODUCT_SPEC.md`](docs/PRODUCT_SPEC.md).

## Workspace Isolation

- **Hermetic repo**: Never read/write parent workspace packages to fulfill build/runtime imports, and never rely on parent `node_modules`.
- **pnpm workspace boundary**: `pnpm-workspace.yaml` defines `packages: ['.', 'site']` so `pnpm` never walks up to the parent monorepo.
- **No external network runtime**: Zero telemetry, zero CDN fonts, zero remote executable code, zero analytics, zero cloud uploads.

## Architecture Boundaries (enforced by `pnpm verify:architecture`)

- `src/domain/**` — Pure TypeScript + `zod` only. **Forbidden imports**: `react`, `react-dom`, `chrome`, `dexie`, `webextension-polyfill`, DOM/window/document globals, `src/ui/**`, `src/storage/**`, `src/platform/**`, `src/capture/**`, `src/editor/renderer/**`, `entrypoints/**`.
- `src/ui/**` and `entrypoints/{popup,studio,library,options}/**` — Must **not** import `dexie` or `src/storage/database/**` directly. Use repositories from `@/storage/repositories/**` or messaging.
- `src/capture/**` — React-free capture engine strategies, stitching, emulation, selection, cleanup.
- `src/editor/{document,layers,renderer}/**` — Shared pure Canvas2D/`OffscreenCanvas` scene graph & renderer. One `renderDocument()` drives both Studio preview and headless tiled export. **Do NOT install Fabric or Konva.**
- **Zero circular dependencies** across `src/**` and `entrypoints/**`.
- Use path alias `@/*` -> `./src/*`.

## Scope Exclusions & Locked Decisions

- **No local WASM OCR**: `tesseract.js` / WASM OCR (~15 MB) is intentionally excluded from this release to keep the MV3 extension lean and fast. Privacy Shield uses deterministic local DOM/pattern/Luhn matching plus pixel-verified opaque sanitization. Optional local OCR is deferred.
- **Permissions**: Manifest declares `activeTab`, `scripting`, `storage`, `downloads`, `offscreen`, `clipboardWrite`, and `debugger`. Chrome MV3 prohibits `debugger` in `optional_permissions` (`ManifestOptionalPermissions`), so it is declared statically in `permissions` and gated at runtime by explicit user opt-in (attached only for custom-viewport/responsive emulation, detached in `finally`, with graceful non-debugger fallback). Every permission must stay matched to `docs/permissions/permissions.md` (`pnpm verify:permissions`). Never add blanket host permissions without review.
- **Strict MV3 CSP**: No `unsafe-eval`, no inline scripts, no remote code.

## TypeScript & Code Quality

- `strict: true` TypeScript. Zero unjustified `any`. Zero `@ts-ignore` / unaddressed lint warnings (`eslint . --max-warnings 0`).
- Zero emoji icons anywhere in UI or docs. Use Lucide icons and original SVGs (`public/icons/`, `public/frames/`).
- Follow Ponytail discipline: smallest complete change, reuse domain/UI helpers, delete dead code, leave focused tests for non-trivial logic.
- Never lower thresholds in `scripts/ratchets/baseline.json`, delete failing tests, or disable verification gates.

## Visual Craft Rules

- Obsidian dark-first theme (`#050507`, `#0c0c11`, `#13131b`), pearl text (`#F4F4F8`), lavender halo focus rings (`2px solid var(--halo)` / `#B9A6FF`), locally bundled `Outfit` font.
- Support dark (default), light, and system themes plus `prefers-reduced-motion`.
- **Zero eyebrows** above headings, **zero gradient text**, **zero emoji icons**, WCAG 2.2 AA contrast.

## Verification Commands

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm build
pnpm zip
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm test:coverage
pnpm test:e2e
pnpm test:visual
pnpm verify:architecture
pnpm verify:ratchets
pnpm verify:permissions
pnpm verify:bundle
pnpm verify:licenses
pnpm verify
```
