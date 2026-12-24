# P-Snap Brand Audit

**Parent Brand:** Projekts Vision  
**Product:** P-Snap — _Beyond screenshots._  
**Status:** Local repository verified; external checks provisional (offline/local-first build)

## 1. Inspected Local Sources

| Source                                              | Status   | Summary                                                                                                                                  |
| --------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `Projekts Vision DESIGN.md`                         | Verified | Full color system, Outfit typography, layout rules, WCAG 2.2 AA floor, craft rules                                                       |
| `Projekts Vision website globals.css` (lines 1–120) | Verified | `@font-face` for Outfit 400–700, exact `:root` CSS variables, `:focus-visible`, reduced-motion rule                                      |
| `Projekts Vision brand-mark.svg`                    | Verified | Geometric isometric two-polygon mark (`#F4F4F8` pearl + `#A9A9BC` lavender, `viewBox="0 0 100 120"`)                                     |
| `Projekts Vision outfit-latin.woff2`                | Verified | Copied to `public/fonts/outfit-latin.woff2` (`32,292` bytes, SHA-256 `6C18D579FD87C3776BE068B762CBC83FDE3ACB543D49EABD3ADE842EB987E887`) |

## 2. Verified Parent Tokens

| Token                                  | Verified Value              | Role                                                        |
| -------------------------------------- | --------------------------- | ----------------------------------------------------------- |
| `--bg`                                 | `#050507`                   | Primary obsidian canvas                                     |
| `--surface`                            | `#0c0c11`                   | Panel & card surface                                        |
| `--surface-raised`                     | `#13131b`                   | Elevated interactive surface                                |
| `--hairline` / `--border-subtle`       | `rgba(255, 255, 255, 0.08)` | Default structural hairline                                 |
| `--hairline-hover` / `--border-strong` | `rgba(255, 255, 255, 0.18)` | Hover/active hairline                                       |
| `--text`                               | `#F4F4F8`                   | Primary pearl foreground                                    |
| `--text-secondary`                     | `#C6C6D6`                   | Supporting prose (`12.07:1` on `#050507`)                   |
| `--muted`                              | `#9A9AAE`                   | Secondary metadata (`7.38:1` on `#050507`)                  |
| `--lavender`                           | `#A9A9BC`                   | Subdued UI accent & caret                                   |
| `--lavender-hi` / `--glow`             | `#EFE6FF`                   | Highlight / inner glow core (never large fills)             |
| `--halo`                               | `#B9A6FF`                   | Focus-visible ring (`2px solid var(--halo)`) & ambient halo |
| `--status-success`                     | `#34D399`                   | Positive / verified status                                  |
| `--status-warning`                     | `#FBBF24`                   | Caution / incomplete status                                 |
| `--status-error`                       | `#F87171`                   | Error / destructive status                                  |

## 3. Typography & Local Font Audit

- **Primary Sans:** Self-hosted `Outfit` variable font (`public/fonts/outfit-latin.woff2`, weights `400–700`, `font-display: swap`, Latin unicode-range). Zero remote CDN requests.
  - **License note:** Outfit is published under the SIL Open Font License 1.1 (OFL-1.1). No standalone `OFL.txt` was found beside the font file in the parent website repo; include the verified OFL-1.1 text in `THIRD_PARTY_NOTICES.md` before public open-source release.
- **Monospace:** No local monospace `.woff2` was found in `apps/website/public/fonts/`. P-Snap uses a local offline system-mono stack (`ui-monospace, 'Cascadia Code', 'SFMono-Regular', Menlo, Monaco, Consolas, 'Liberation Mono', monospace`) to keep bundle size zero-overhead and offline-clean.

## 4. Inherited Craft Rules

1. **Zero eyebrows/kickers** above headings.
2. **Zero emoji icons** in UI chrome — use Lucide stroke icons (`1.75px` stroke, `aria-hidden="true"`) or the original `PSnapMark` SVG.
3. **Zero gradient text** and no heavy colored side-borders (`> 1px`).
4. **Visible focus ring:** `:focus-visible { outline: 2px solid var(--halo); outline-offset: 3px; }`.
5. **Contrast:** WCAG 2.2 AA (`>= 4.5:1` text, `>= 3:1` UI boundaries/controls) in both dark and light themes.
6. **Status pairing:** Never convey status with color alone; pair success/warning/error with an icon or text label.
7. **Reduced motion:** Respect `@media (prefers-reduced-motion: reduce)` globally and disable non-essential transitions.
8. **Touch & spacing:** Maintain `44px` minimum touch target on landing/touch surfaces (`--touch-min: 44px`); compact `28px–36px` precision controls allowed inside dense desktop extension toolbars.
9. **Tabular numerals:** Use `font-variant-numeric: tabular-nums` for dimensions, coordinates, zoom percentages, counts, and timestamps.

## 5. Translation to P-Snap Identity

P-Snap inherits Projekts Vision's obsidian + pearl + lavender restraint without cloning the marketing website:

- **Logo mark (`public/icons/p-snap-mark.svg`):** Official P-Snap mark fusing the **exact original Projekts Vision isometric `P` polygons** from `apps/website/public/brand-mark.svg` (scaled `0.60`, centered at `(64,65)` inside `viewBox="0 0 128 128"`) with four rounded camera-viewfinder crop reticles (`#B9A6FF` halo lavender) and a crisp snap-shutter diamond spark (`#EFE6FF`) set into a carved notch at the top-right corner on a sleek obsidian squircle badge (`#0a0a0f` fill, subtle halo rim).
- **Extension PNG icons (`public/icons/icon-{16,32,48,128,512}.png`):** Supersampled anti-aliased RGBA renders of the exact Projekts-P + Snap fusion mark (with tuned stroke/scale at `16px` for toolbar legibility and `512px` for GitHub/Chrome Web Store high-res branding).
- **Primary action accent:** Uses parent `--halo` (`#B9A6FF`) with obsidian text (`#050507`, `9.66:1` contrast) in dark mode, shifting to `#5B3FD4` with white text (`6.76:1` contrast) in light mode.
- **Device/browser frames (`public/frames/*.svg`):** Original license-clean generic vector shells with CSS-customizable colors and `#viewport-slot` placement metadata — zero trademarked traffic lights, notches, or device artwork.

## 6. Provisional & Unverified Items

- **Live website check (`https://www.projektsvision.com`):** Skipped (offline/local-first build environment); local repository source files treated as authoritative.
- **Name & trademark clearance:** "P-Snap" trademark availability has not been legally verified.
- **Repository URL:** `https://github.com/Projekts-Vision/psnap` (live). Product landing URL `https://projektsvision.com/products/p-snap/` awaits site deployment.
- **Font license file:** Outfit OFL-1.1 copyright text should be formally added to `THIRD_PARTY_NOTICES.md` prior to public release.
- **Marketing/visual sign-off:** Human design review of dark/light screenshots remains required before Chrome Web Store publication.
