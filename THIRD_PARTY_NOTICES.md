# Third-Party Notices

P-Snap bundles only local, permissive open-source software and licensed assets. No remote CDN runtime scripts or telemetry libraries are included.

> **Verification note:** Exact installed dependency versions and licenses are checked automatically via `pnpm verify:licenses`. Update version numbers in this file whenever `pnpm-lock.yaml` changes before cutting a public release.

## Runtime Dependencies

| Package                 | Installed Version | License (Expected) | Purpose                                                                         |
| ----------------------- | ----------------- | ------------------ | ------------------------------------------------------------------------------- |
| `wxt`                   | `0.20.27`         | MIT                | Manifest V3 extension build framework                                           |
| `@wxt-dev/module-react` | `1.2.2`           | MIT                | React integration module for WXT                                                |
| `react`                 | `19.3.1`          | MIT                | UI component library                                                            |
| `react-dom`             | `19.3.1`          | MIT                | React DOM renderer                                                              |
| `dexie`                 | `4.4.7`           | Apache-2.0         | IndexedDB wrapper and schema migrations                                         |
| `zod`                   | `3.25.76`         | MIT                | Runtime contract, message, and `.psnap` schema validation                       |
| `lucide-react`          | `0.544.0`         | ISC                | Stroke UI icons                                                                 |
| `fflate`                | `0.8.4`           | MIT                | Pure TypeScript ZIP compression/decompression for `.psnap` and Markdown bundles |

_(P-Snap uses a custom pure TypeScript Canvas2D/OffscreenCanvas engine and intentionally does not bundle Fabric.js, Konva, or `tesseract.js` / WASM OCR in v1.0.)_

## Development & Verification Tooling (Not Bundled in Extension Output)

| Package                                                               | Installed Version    | License (Expected) | Purpose                                                      |
| --------------------------------------------------------------------- | -------------------- | ------------------ | ------------------------------------------------------------ |
| `typescript`                                                          | `5.9.3`              | Apache-2.0         | Static type checking                                         |
| `tailwindcss` / `@tailwindcss/vite`                                   | `4.3.5`              | MIT                | Utility CSS compilation against semantic tokens              |
| `vitest` / `@vitest/coverage-v8`                                      | `3.2.7`              | MIT                | Unit & integration testing and coverage                      |
| `jsdom`                                                               | `26.1.0`             | MIT                | DOM test environment                                         |
| `fake-indexeddb`                                                      | `6.2.9`              | Apache-2.0         | In-memory IndexedDB for persistence tests                    |
| `@testing-library/react` / `@testing-library/jest-dom`                | `16.3.3` / `6.9.1`   | MIT                | Accessible UI component tests                                |
| `@playwright/test`                                                    | `1.66.1`             | Apache-2.0         | End-to-end and visual regression testing                     |
| `@axe-core/playwright`                                                | `4.14.1`             | MPL-2.0            | Automated WCAG 2.2 AA accessibility auditing (dev/test only) |
| `pngjs` / `@types/pngjs`                                              | `7.0.0` / `6.0.5`    | MIT                | Deterministic PNG pixel assertions in tests                  |
| `eslint` / `@typescript-eslint/*`                                     | `9.39.5` / `8.77.0`  | MIT                | Linting                                                      |
| `prettier`                                                            | `3.10.3`             | MIT                | Code formatting                                              |
| `@types/chrome` / `@types/node` / `@types/react` / `@types/react-dom` | see `pnpm-lock.yaml` | MIT                | TypeScript definitions                                       |

_Note on `@axe-core/playwright`: Used solely during local and CI automated accessibility verification; never shipped inside `.output/chrome-mv3/` or the Chrome Web Store ZIP._

## Typography

| Font   | File                              | License                                                                                                                                                   |
| ------ | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outfit | `public/fonts/outfit-latin.woff2` | SIL Open Font License 1.1 (OFL-1.1) — self-hosted Latin subset (weights 400–700). Verify full OFL text inclusion if redistributing standalone font files. |

## Original Project Assets

- **P-Snap Mark & Extension Icons** (`public/icons/`): Original brand mark fusing the Projekts Vision isometric `P` with rounded capture corner reticles and snap accent (`p-snap-mark.svg`, `icon-{16,32,48,128,512}.png`). Excluded from MIT trademark grant; see `LICENSE`.
- **Vector Device/Browser Frames** (`public/frames/`): Original generic SVG frames with zero trademarked OS or browser artwork.
- **Studio Textures, Fixture Media, Starter Brand-Kit Graphics, and Release Backdrops** (`public/textures/`, `public/brand-kits/`, `tests/fixtures/assets/`, `docs/release/backdrops/`): Generated local assets owned by the project; no third-party stock watermarks.

## Full License Texts

Before publishing a public release ZIP or source tarball, confirm that `pnpm verify:licenses` reports zero unapproved licenses and retain copyright headers for all bundled runtime libraries.
