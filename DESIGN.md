# DESIGN — GeminiMux "Workbench"

Visual direction for the GeminiMux UI (v0.3.0). Written before changing tokens
(order: direction → filter → measure).

## Archetype

**Command/Inspect + Operate.** This app is opened repeatedly every day to watch gateway status
and get in/out of accounts — it is not a landing page. Therefore:

- The home screen is a **console** (status strip + operational checklist + request example), NOT
  a hero + 3 feature cards.
- No gradients, glows, glassmorphism, or decorative shadows. Depth comes from 1px lines and
  surface steps (ink → panel → panel-2 → panel-3).
- Tight console density: account row 30px, buttons 28px.

## Palette (and why)

| Token | Value | Rationale |
|---|---|---|
| `--ink` | `#0f1012` | neutral graphite (not the AI-ish blue-violet) |
| `--panel` | `#15161a` | sidebar/topbar |
| `--panel-2` / `--panel-3` | `#1b1d22` / `#23262d` | cards & hover |
| `--line` / `--line-2` | `#2c2f36` / `#3a3e47` | hairline separators |
| `--line-strong` | `#63676f` | form-field border (≥3:1 on `--panel`, WCAG 1.4.11) |
| `--text` | `#ecebe6` | warm white, 15.9:1 on ink |
| `--muted` | `#a3a29b` | 7.1:1 on panel |
| `--faint` | `#8a8a83` | 5.2:1 on panel — labels/meta only, never paragraphs |
| `--accent` | `#ff6a3d` | signal orange (not the default indigo/violet); 6.3:1 on panel |
| `--accent-ink` | `#1a0e08` | text on the orange button — 6.6:1 |
| `--green` / `--red` / `--yellow` | `#5fd08a` / `#ff7a70` / `#f2c14e` | status; all >7:1 on panel |

The palette is deliberate: orange + graphite reads as a tool/console, not a blue-purple gradient.

## Typography

- Body: **IBM Plex Sans Variable** (sentences & buttons).
- Labels/badges/data: **IBM Plex Mono** — uppercase 9.5–10px, letter-spacing 0.06–0.1em
  (reads like a tool nameplate, not a decorative heading).
- Brand: `GeminiMux` monospace 600 — flat, no gradient.
- No extra display font; hierarchy comes from size + color + mono/sans split.

## Shape

- Radius: 3–4px (fields/buttons/cards), 6px (modal). No big pill radii.
- 1px borders. Keyboard focus: 2px `--accent` outline.
- Background: no gradients. Accent only for status/CTA/priority.

## States & components

- Online = filled green 7px square; offline = outlined square (shape + color, not color only).
  Status text always present ("Online"/"Not logged in").
- Buttons: primary = solid orange (`--accent-ink` text), secondary = `--line-2` border,
  ghost = no border.
- Modal: `--panel` surface + `--line-2` border + one functional shadow (separates it from the
  content behind).
- Results (answer-card / judge-card): thin `--panel-2` cards; the judge is marked with an
  orange-outlined mono chip "JURI" (not a gradient/glow).
- Checkbox/select use `accent-color: var(--accent)` (avoid the OS blue) and `:root { color-scheme:
  dark }` so native controls (checkbox, select popup, scrollbar) render dark instead of light.

## Anti-slop checks (common generated-UI tells)

1. Tech gradient ✅ removed (gradient logo → outlined square + orange glyph)
2. Default indigo/violet ✅ replaced with signal orange
3. Feature-tile grid (hero + 3 cards) ✅ replaced by console: status strip + step list
4. Left accent rail ✅ none
5. Blur/glass ✅ none (solid modal backdrop)
6. Monument stat ✅ small status values in a grid, not 48px display type
7. Icon topper ✅ none
8. Center stack ✅ content left-aligned, max-width 760px
9. Framework-default font ✅ IBM Plex Sans + Mono (chosen; used consistently)
10. Wrong surface ✅ console for an operational app

## Deliberately not done (and why)

- **Light theme**: this is a dark-only Windows desktop app for late-night/long-running use; no
  theme toggle yet. If added, also measure tokens in light mode (never a raw invert).
- **Custom illustrations**: icons use the existing 1.8px line set; no decorative art.

## Verification

- Lab-computed contrast (see palette table) — all text ≥ 4.5:1; field borders ≥ 3:1.
- e2e screenshot review: `tests/e2e-shots/01-empty.png`, `06-panel-result.png`, etc.
- A11y: `aria-label` on icon buttons; keyboard `:focus-visible`; action buttons have text (not
  icon-only) except ghost reload/close, which carry `title`/`aria-label`.


## Paper (light theme) — v0.5.0

Settings → Tema switches `document.documentElement.dataset.theme = 'light'`; every token is
overridden in `:root[data-theme='light']` (never an automatic invert). Warm paper base, same signal
orange darkened for AA. Measured WCAG contrast (script-checked):

| Pair | Ratio |
| --- | --- |
| text `#1c1b18` on ink `#f4f1ea` | 15.27 |
| text on panel `#fbf9f2` | 16.35 |
| muted `#57544a` on ink / panel / panel-2 | 6.72 / 7.19 / 6.48 |
| faint `#625e52` on panel / panel-2 | 6.15 / 5.54 |
| accent `#b8430f` on panel / panel-2 / ink | 5.18 / 4.67 / 4.84 |
| accent-ink `#fff8f2` on accent | 5.19 |
| green `#1d6b3f` on panel / panel-2 | 6.18 / 5.57 |
| red `#a8261e` on panel / panel-2 | 6.73 / 6.07 |
| yellow `#7a5a00` on panel | 6.06 |
| code text `#2b2822` on code-bg `#f0ece2` | 12.45 |

Hard-coded dark colors were replaced with tokens (`--code-bg`, `--code-text`, `--backdrop`,
`--shadow`) so both themes share the same component CSS.


## v0.6.0 additions

Arena uses the existing result language: two `.answer-card`s in a 2-col grid, judge in
`.judge-card`, leaderboard rows `.arena-lb-row` (rank, model name, Elo in accent mono, W/L/D in
muted mono), recent duels as single-line rows. No new colors — accent/green/yellow only for
ratings, winners and undecided status; layout is flat with hairline borders like the rest of the
workbench.
