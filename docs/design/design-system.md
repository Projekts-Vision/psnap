# P-Snap Design System

**Source of Truth:** `src/ui/themes/tokens.css`, `src/ui/themes/theme.ts`, `src/ui/icons/index.tsx`, `src/ui/primitives/`  
**Tagline:** _Beyond screenshots._

## 1. Themes

P-Snap is dark-first (`:root` / `[data-theme="dark"]`) and supports explicit daylight (`[data-theme="light"]`) plus OS-following `system` mode via `applyTheme(mode)` and `watchSystemTheme(cb)` in `src/ui/themes/theme.ts`.

### Color Tokens & Verified WCAG 2.2 AA Contrast

| Semantic Token                            | Dark Value               | Light Value           | Dark Contrast                   | Light Contrast                      |
| ----------------------------------------- | ------------------------ | --------------------- | ------------------------------- | ----------------------------------- |
| `--surface-app` (`--bg`)                  | `#050507`                | `#F6F6FA`             | Canvas                          | Canvas                              |
| `--surface-panel` (`--surface`)           | `#0C0C11`                | `#FFFFFF`             | Surface                         | Surface                             |
| `--surface-elevated` (`--surface-raised`) | `#13131B`                | `#EFEFF6`             | Elevated                        | Elevated                            |
| `--surface-hover`                         | `#1C1C27`                | `#E5E5EF`             | Hover                           | Hover                               |
| `--border-subtle`                         | `rgba(255,255,255,0.08)` | `rgba(14,14,20,0.09)` | Hairline                        | Hairline                            |
| `--border-default`                        | `rgba(255,255,255,0.14)` | `rgba(14,14,20,0.16)` | Control border                  | Control border                      |
| `--border-strong`                         | `#6B6B82`                | `#82829A`             | `3.76:1` on panel               | `3.74:1` on panel                   |
| `--text-primary` (`--text`)               | `#F4F4F8`                | `#0E0E14`             | `17.79:1` on panel              | `19.24:1` on panel                  |
| `--text-secondary`                        | `#C6C6D6`                | `#3F3F52`             | `11.57:1` on panel              | `10.27:1` on panel                  |
| `--text-muted` (`--muted`)                | `#9A9AAE`                | `#5C5C72`             | `7.07:1` on panel               | `6.50:1` on panel                   |
| `--accent-primary`                        | `#B9A6FF`                | `#5B3FD4`             | `9.66:1` (`--accent-contrast`)  | `6.76:1` (`--accent-contrast`)      |
| `--accent-hover`                          | `#CFC0FF`                | `#4A31B8`             | `12.25:1` (`--accent-contrast`) | `8.67:1` (`--accent-contrast`)      |
| `--halo` (focus ring)                     | `#B9A6FF`                | `#5B3FD4`             | `9.26:1` on panel               | `6.76:1` on panel                   |
| `--status-success`                        | `#34D399`                | `#0A6646`             | `10.15:1` on panel              | `7.00:1` on panel (`5.60:1` subtle) |
| `--status-warning`                        | `#FBBF24`                | `#925300`             | `11.69:1` on panel              | `6.07:1` on panel                   |
| `--status-error`                          | `#F87171`                | `#B91C1C`             | `7.05:1` on panel               | `6.47:1` on panel                   |

_Every foreground/background pair verified mathematically via relative luminance. Text pairs exceed `4.5:1`; interactive borders/focus rings exceed `3:1`._

## 2. Typography

- **Sans:** `--font-sans` — self-hosted `Outfit` variable (`400–700`, `public/fonts/outfit-latin.woff2`), system sans fallback.
- **Mono:** `--font-mono` — local system monospace stack (`ui-monospace`, `Cascadia Code`, `SFMono-Regular`, `Menlo`, `Consolas`).
- **Numeric alignment:** Apply `.tabular-nums` to pixel dimensions, coordinates, zoom percentages, timers, and shortcut counters.
- **Measure:** `--measure-body: 68ch` for prose inside Options, empty states, and documentation.

## 3. Radii, Elevation, Layering & Motion

- **Radii:** `--radius-xs: 4px`, `--radius-sm: 6px`, `--radius-md: 10px`, `--radius-lg: 14px`, `--radius-xl: 18px`, `--radius-full: 9999px`.
- **Elevation:** `--shadow-sm`, `--shadow-md`, `--shadow-lg`, `--shadow-float` (`0 18px 48px rgba(0,0,0,0.52)` dark / `rgba(14,14,20,0.18)` light, for floating Quick Preview cards).
- **Z-index scale:** `--z-base (0)`, `--z-sticky (20)`, `--z-popover (60)`, `--z-tooltip (80)`, `--z-dialog (100)`.
- **Motion:** `--motion-fast: 120ms`, `--motion-normal: 180ms`, `--motion-slow: 280ms`, `--ease-out: cubic-bezier(0.16, 1, 0.3, 1)`. Under `@media (prefers-reduced-motion: reduce)`, animations and transitions collapse to `0.01ms`. Motion never affects capture fidelity.

## 4. Assets

### Brand Mark & Extension Icons (`public/icons/`)

- `p-snap-mark.svg` — official P-Snap mark fusing the exact Projekts Vision isometric `P` polygons with four camera-viewfinder crop reticles and a carved top-right snap-shutter spark (`viewBox="0 0 128 128"`).
- `icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-128.png`, `icon-512.png` — supersampled anti-aliased RGBA PNG icons derived from the exact fusion geometry (`16px` tuned for crisp toolbar legibility; `512px` for GitHub/Web Store assets).

### Vector Frames (`public/frames/`)

All frames are original, generic, license-clean SVGs with customizable CSS custom properties (`--frame-bg`, `--frame-chrome`, `--frame-body`, `--frame-border`, `--frame-dot`, `--frame-text`, `--frame-viewport`) and an explicit `#viewport-slot` rect:

| File                | Outer ViewBox | `#viewport-slot` (`x, y, w, h`) |
| ------------------- | ------------- | ------------------------------- |
| `browser-dark.svg`  | `1280x764`    | `0, 44, 1280, 720`              |
| `browser-light.svg` | `1280x764`    | `0, 44, 1280, 720`              |
| `desktop-frame.svg` | `1320x820`    | `20, 24, 1280, 720`             |
| `tablet-frame.svg`  | `824x1080`    | `28, 28, 768, 1024`             |
| `mobile-frame.svg`  | `426x880`     | `18, 18, 390, 844`              |

### Icons (`src/ui/icons/index.tsx`)

Exports `PSnapMark` (`size`, `variant?: 'color' | 'badge' | 'mono'`, `title?`, `className?`) where `'color'` adapts cleanly to dark/light surfaces via semantic CSS variables (`--text-primary`, `--lavender`, `--halo`), `'badge'` renders the obsidian squircle icon matching `p-snap-mark.svg` and extension PNGs, and `'mono'` uses `currentColor`. Also exports `ICON_STROKE_WIDTH = 1.75` and curated Lucide icon re-exports. Zero emoji icons anywhere in the UI.

## 5. UI Primitives (`src/ui/primitives/`)

All primitives are strict TypeScript (zero `any`), keyboard accessible, ARIA-compliant, styled strictly with semantic CSS tokens, and contain zero Chrome or Dexie imports:

- `Button` — variants `primary | secondary | ghost | danger`, sizes `sm | md | lg`, `loading`, `leftIcon`, `rightIcon`.
- `IconButton` — requires accessible `label` (`aria-label` + `title`), optional `pressed` toggle state.
- `Tooltip` — hover & focus-visible, `role="tooltip"`, `aria-describedby`, Escape dismiss.
- `Dialog` — controlled accessible modal with `role="dialog"`, `aria-modal="true"`, focus trap, Escape close, backdrop close, and focus restoration.
- `Tabs` — `role="tablist"` / `tab` / `tabpanel`, roving `tabIndex`, `ArrowLeft`/`ArrowRight`/`Home`/`End`.
- `Slider` — styled native `<input type="range">` with label, `tabular-nums` readout, and optional formatter/unit.
- `Select` — styled native `<select>` with label, description, error state, and Lucide chevron.
- `Switch` — `role="switch"`, `aria-checked`, label, description, keyboard toggle.
- `Badge` — `neutral | accent | success | warning | error`, optional `dot` or `icon`.
- `Kbd` — monospace keyboard shortcut keycap (`children` or `keys: string[]`).
- `ProgressBar` — determinate & indeterminate modes with `role="progressbar"` and `tabular-nums` percentage.
- `EmptyState` — icon slot, heading, concise description, optional actions.
- `Input` — label, leading/trailing slots, helper/error text, optional `tabularNums`.
- `Textarea` — label, helper/error text, optional character count.

## 6. Usage Rules

- Import `src/ui/themes/tokens.css` once at each extension entrypoint (`popup`, `studio`, `library`, `options`).
- Call `applyTheme(savedMode)` before or during initial render to prevent theme flash.
- Pair status colors with text or icon; never use color alone.
- Keep `aria-label` on every icon-only button and wrap icon-only toolbar actions in `Tooltip` where space permits.
- Never hardcode hex values for UI chrome — reference semantic CSS variables so dark and light themes stay synchronized.
