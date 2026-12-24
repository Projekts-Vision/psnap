# Development Guide

This guide covers local setup, workspace isolation, verification scripts, E2E testing, and packaging for P-Snap.

## Prerequisites

- **Node.js:** `>=20.19.0` (Node.js 22 LTS recommended)
- **pnpm:** `>=9.0.0` (workspace pinned to `pnpm@10.34.9`)
- **Browser:** Chromium / Google Chrome `116+` for loading the MV3 unpacked extension and running Playwright tests

## Local Setup

```sh
git clone https://github.com/Projekts-Vision/psnap.git
cd psnap
pnpm install --frozen-lockfile
```

### Workspace Isolation

P-Snap keeps its own `pnpm-workspace.yaml` (`packages: ['.', 'site']`) and `pnpm-lock.yaml` so dependencies never leak into or resolve from a parent monorepo.

## Daily Workflow

```sh
pnpm dev          # Start WXT dev build and watch changes (.output/chrome-mv3/)
pnpm typecheck    # Run tsc --noEmit (strict mode)
pnpm lint         # Run eslint . --max-warnings 0
pnpm format:check # Verify Prettier formatting
pnpm test         # Run Vitest unit and integration tests
```

To load P-Snap in Chrome:

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `.output/chrome-mv3/`.
4. Reload the extension card after service-worker or manifest changes.

## Verification Gates

Run individual gates or the full aggregate check:

```sh
pnpm test:coverage       # Vitest with coverage thresholds
pnpm verify:architecture # Layer boundary & circular dependency enforcement
pnpm verify:permissions  # Compare manifest permissions against docs/permissions/permissions.md
pnpm verify:licenses     # Validate installed dependencies against permissive allowlist
pnpm verify:bundle       # Report .output/chrome-mv3/ sizes against budgets
pnpm verify:ratchets     # Compare metrics against scripts/ratchets/baseline.json
pnpm test:e2e            # Playwright extension E2E + fidelity + accessibility + chaos tests
pnpm test:visual         # Playwright visual regression baselines
pnpm verify              # Run mandatory aggregate checks (exits nonzero on failure)
```

Never disable checks, skip failing tests, delete assertions, or lower ratchet baselines to pass a run.

## Local HTML Fixtures

Deterministic zero-network fixtures live in `tests/fixtures/` for Playwright E2E and pixel-exact capture testing:
`static-landing.html`, `sticky-header.html`, `long-document.html`, `nested-scroll.html`, `horizontal-table.html`, `responsive-page.html`, `lazy-images.html`, `animated-page.html`, `shadow-dom.html`, `cross-origin-iframe.html`, `virtualized-list.html`, `high-dpi-layout.html`, `fidelity-grid.html`, and `dynamic-dashboard.html`.

## Packaging the Extension

```sh
pnpm build           # Production build -> .output/chrome-mv3/
pnpm zip             # Reproducible versioned ZIP archive inside .output/
pnpm release:prepare # Hygiene checks + checksums -> release-artifacts/
```

Always verify the unpacked production ZIP in a fresh Chrome profile before release:

- Check permission prompts match `docs/permissions/permissions.md`.
- Verify zero console errors and zero unexpected outbound network requests.
- Test Studio edits, Library persistence across browser restart, `.psnap` backup/restore, and Privacy Shield permanent redaction.

## Building the Self-Contained Product Site

`PSNAP/site/` is a zero-dependency Node static site generator containing the landing page and 5 tutorials.

```sh
pnpm --dir site build   # Outputs static site -> site/dist/
pnpm --dir site dev     # Local preview server for site/dist/
```

## Troubleshooting

- **Missing Playwright browser:** Install Chromium with `pnpm exec playwright install chromium` (check cache first if offline).
- **Debugger banner during emulation:** Chrome displays an info bar whenever `chrome.debugger` is attached for Custom Viewport or Responsive Showcase captures. P-Snap detaches automatically in `finally` on completion, cancellation, or failure.
- **Restricted browser URLs (`chrome://`, Chrome Web Store):** Chromium prohibits script injection and capture on internal pages. P-Snap surfaces an actionable error instead of failing silently.
