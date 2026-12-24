## Summary

Describe what changed and why. Keep changes minimal, cohesive, and aligned with `AGENTS.md`.

## Related Issue

Closes #

## Privacy, Permissions & Architecture Checklist

- [ ] No telemetry, analytics, ads, mandatory accounts, cloud uploads, or remote executable code added.
- [ ] Zero blanket host permissions added; if manifest permissions changed, `docs/permissions/permissions.md` and `PRIVACY.md` were updated.
- [ ] `src/domain/` remains pure TypeScript + `zod` (no React, Chrome, Dexie, or DOM globals); `src/ui/` does not import Dexie database internals directly.
- [ ] No fabricated metrics, ratings, download counts, or synthetic/AI-drawn product UI screenshots.
- [ ] Temporary DOM mutations, overlays, scroll positions, and `debugger` sessions clean up idempotently in `finally`.

## Verification Checklist

- [ ] `pnpm format:check`
- [ ] `pnpm lint` (`--max-warnings 0`)
- [ ] `pnpm typecheck`
- [ ] `pnpm verify:architecture`
- [ ] `pnpm verify:permissions`
- [ ] `pnpm verify:licenses`
- [ ] `pnpm test:coverage`
- [ ] `pnpm verify:ratchets` (no thresholds lowered)
- [ ] `pnpm build && pnpm verify:bundle`
- [ ] `pnpm test:e2e` (if UI, capture, storage, or manifest changed)
- [ ] `pnpm --dir site build` (if `site/` or docs assets changed)

## Screenshots / Notes (if UI changed)

Attach real Playwright captures only (never unredacted personal data or tokens).
