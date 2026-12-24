# Contributing to P-Snap

Thank you for helping improve P-Snap. Everything in this repository follows a local-first, privacy-respecting, strict-engineering bar.

## Ground Rules

- **Local-first only:** Never add telemetry, analytics, ads, mandatory accounts, cloud uploads, or remote executable code.
- **Least privilege:** Do not add Chrome extension permissions without updating `docs/permissions/permissions.md` and passing `pnpm verify:permissions`.
- **Strict truthfulness:** Never add fabricated metrics, ratings, reviews, download counts, or fake/AI-drawn product UI screenshots.
- **Respect boundaries:** Keep `src/domain/` free of React, Chrome, Dexie, and DOM imports. Keep `src/ui/` free of Dexie internals.
- **No lowered gates:** Do not disable lint rules, skip failing tests, or lower ratchet baselines to force a build to pass.

## Development Setup

Requirements: Node.js 22+ and pnpm 10+.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Load `.output/chrome-mv3/` as an unpacked extension at `chrome://extensions` with Developer mode enabled.

## Making Changes

1. Read `AGENTS.md` and `docs/PRODUCT_SPEC.md` before changing core architecture or contracts.
2. Keep changes minimal, cohesive, and strictly typed (no unjustified `any`).
3. Follow the Projekts Vision design tokens in `src/ui/themes/tokens.css` (dark default + accessible light mode, WCAG 2.2 AA contrast, `2px solid var(--halo)` focus rings, zero emoji icons, zero eyebrows above headings, zero gradient text).
4. Add or update unit, integration, or E2E tests covering both happy paths and failure/cleanup paths (especially scroll restoration, overlay removal, debugger detach, archive validation, and pixel-level redaction).
5. Update relevant documentation (`docs/`, `PRIVACY.md`, `CHANGELOG.md`) when behavior, permissions, or storage schemas change.

## Verification Checklist Before Opening a PR

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm verify:architecture
pnpm verify:permissions
pnpm verify:licenses
pnpm test:coverage
pnpm build
pnpm verify:bundle
pnpm test:e2e
pnpm --dir site build
```

Or run the aggregate verification script:

```sh
pnpm verify
```

## Reporting Bugs & Suggesting Features

Open an issue at [github.com/Projekts-Vision/psnap/issues](https://github.com/Projekts-Vision/psnap/issues) using the structured templates in `.github/ISSUE_TEMPLATE/`:

- `bug_report.yml` — include browser version, extension version, capture mode, minimal reproduction steps, and expected vs actual behavior. Never attach sensitive screenshots or credentials.
- `feature_request.yml` — describe the workflow problem and confirm how it fits local-first privacy constraints.

## Licensing of Contributions

By submitting a contribution, you agree that your contribution will be licensed under the [MIT License](LICENSE).
