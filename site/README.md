# P-Snap Local Product Site

Self-contained static landing page and 5 `Read`-mode tutorials for P-Snap, built with zero external dependencies and zero telemetry or CDN requests.

## Commands

```sh
pnpm --dir site build   # Builds site/dist/ and checks local links & truthful JSON-LD
pnpm --dir site dev     # Builds and serves site/dist/ locally on http://127.0.0.1:4173
```

## Asset Sync

`scripts/build.mjs` copies local assets directly into `site/dist/`:

- `../public/fonts/outfit-latin.woff2` → `dist/fonts/outfit-latin.woff2`
- `../public/icons/p-snap-mark.svg` → `dist/icons/p-snap-mark.svg`
- `../docs/release/backdrops/*` → `dist/media/backdrops/*` (when present)
- `public/media/*` → `dist/media/*` (real Playwright screenshots only — zero synthetic UI mockups)
