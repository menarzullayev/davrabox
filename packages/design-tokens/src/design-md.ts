// DESIGN.md files (https://stitch.withgoogle.com/docs/design-md/specification/) for every style x mode, generated from
// tokens.ts so a design agent (Stitch or any coding agent) gets the exact values the product ships. One file = one design
// system: a style in one mode. `pnpm --filter @davrabox/design-tokens build` writes them to docs/design-md/.
import {
  DENSITY_IDS,
  STYLE_IDS,
  breakpoints,
  densities,
  resolveColours,
  scales,
  styles,
  themeEffects,
  type StyleId,
  type ThemeName,
} from './tokens.js';

export const MODES = ['dark', 'light'] as const satisfies readonly ThemeName[];

/** What each style is, in words a designer or agent can act on (the values come from style-defs.ts). */
const STYLE_TEXT: Record<StyleId, { title: string; overview: string; elevation: string; shapes: string; dos: string[] }> = {
  dashboard: {
    title: 'Dashboard',
    overview: 'The base look the whole product was built on: soft cards on a deep night-indigo canvas, calm and corporate.',
    elevation: 'Cards sit on the canvas with a hairline ring and a soft shadow; popovers and dialogs use the strongest shadow. Surfaces step up in lightness: canvas < card < raised < interactive.',
    shapes: 'Moderately rounded: 10px controls, 14px cards, 20px dialogs, pill badges.',
    dos: ['Do keep cards quiet: one border, one soft shadow'],
  },
  swiss: {
    title: 'Swiss',
    overview: 'Lines and typography carry the layout: no radius, no shadows, strong rules, white paper in light mode.',
    elevation: 'Flat. Hierarchy comes from rules (strong borders), type weight and whitespace, never from shadows.',
    shapes: 'Square: 0px on controls, 2px on cards and dialogs.',
    dos: ['Do align everything to the grid and let rules separate sections', "Don't add shadows or rounded corners"],
  },
  flat: {
    title: 'Flat',
    overview: 'Clean fills and quiet borders, no shadows. The most neutral look.',
    elevation: 'Flat. Surfaces differ only by fill; borders are low-contrast hairlines.',
    shapes: 'Slightly rounded: 8px controls, 10px cards.',
    dos: ["Don't use shadows; separate areas with fill steps"],
  },
  material: {
    title: 'Material',
    overview: 'Elevation over lines: layered shadows, hairlines disappear into the surface, rounded corners.',
    elevation: 'Three shadow levels carry the hierarchy (cards, raised menus, dialogs). Borders blend into their surface.',
    shapes: 'Rounded: 4px small parts, 8px controls, 12px cards, 16px dialogs.',
    dos: ['Do express depth with the shadow levels, not with borders'],
  },
  editorial: {
    title: 'Editorial',
    overview: 'Serif headings, hairline rules and warm paper tones: a printed-report feel.',
    elevation: 'Flat with hairline rules. Warm paper surfaces step in tone, no shadows.',
    shapes: 'Nearly square: 2px controls, 3px cards, 4px dialogs.',
    dos: ['Do set headings in the serif and body in the sans', "Don't use saturated fills for large areas"],
  },
  aurora: {
    title: 'Aurora',
    overview: 'A turquoise-indigo-violet gradient field behind frosted, translucent panels.',
    elevation: 'Panels are translucent (about 60-78% opaque) with a 12px backdrop blur over the gradient field; the surface colours below are the opaque fallbacks used when blur is unavailable.',
    shapes: 'Soft: 16px cards, 22px dialogs.',
    dos: ['Do keep text on frosted panels, never directly on the gradient'],
  },
  'liquid-glass': {
    title: 'Liquid Glass',
    overview: 'Translucent material that bends the light of what is behind it (an SVG displacement map in the backdrop filter), continuous large corners, capsules, a floating control bar and spring motion. Behind the glass is a deep colour field or live video.',
    elevation: 'Two glass tiers: clear glass for bars, capsules and floating controls, regular glass for panels, sheets, menus and dialogs. Each has a rim light, a top sheen and a soft drop shadow. Glass opacity is chosen so text stays WCAG AA over pure black and pure white.',
    shapes: 'Continuous large corners: 10px small parts, 14px controls, 18px cards, 24px sheets; bars and segmented controls are capsules.',
    dos: ['Do put only primary text on clear glass; every text level is allowed on regular glass', 'Do animate appearing elements with the spring easing (400ms)'],
  },
};

const hex = (v: string) => `"${v}"`;
const firstFamily = (stack: string) => stack.split(',')[0]!.trim().replace(/^'|'$/g, '');

/** The DESIGN.md text of one style in one mode. */
export function designMd(style: StyleId, mode: ThemeName): string {
  const def = styles[style];
  const c = resolveColours(style, mode);
  const v = { ...def.vars, ...def.modeVars?.[mode] } as Record<string, string | undefined>;
  const t = STYLE_TEXT[style];
  const radius = {
    none: '0px',
    xs: v.radiusXs ?? scales.radius.xs,
    sm: v.radiusSm ?? scales.radius.sm,
    md: v.radiusMd ?? scales.radius.md,
    lg: v.radiusLg ?? scales.radius.lg,
    xl: v.radiusXl ?? scales.radius.xl,
    full: '9999px',
  };
  const sans = firstFamily(v.fontSans ?? scales.font.sans);
  const heading = v.fontHeading ? firstFamily(v.fontHeading) : sans;
  const mono = firstFamily(scales.font.mono);
  const controlH = v.controlH ?? scales.control.h;
  const shadows = { ...themeEffects[mode], ...pick(v, ['shadow1', 'shadow2', 'shadow3']) };
  const glass = def.glass?.[mode];
  const translucent = Object.entries(def.modeVars?.[mode] ?? {}).filter(([k, val]) => /^surface|^border$/.test(k) && !val.startsWith('#'));

  const type = (fam: string, size: keyof typeof scales.text, weight: keyof typeof scales.weight, extra = '') =>
    `    fontFamily: ${fam}\n    fontSize: ${rem2px(scales.text[size][0])}\n    fontWeight: ${scales.weight[weight]}\n    lineHeight: ${rem2px(scales.text[size][1])}${extra}`;

  const yaml = `---
version: alpha
name: SamMeet ${t.title} (${mode})
description: SamMeet (DavraBox) corporate video meetings and attendance. Style "${style}", ${mode} mode. Generated from packages/design-tokens; do not edit by hand.
colors:
  primary: ${hex(c.accent)}
  primary-hover: ${hex(c.accentHover)}
  primary-active: ${hex(c.accentActive)}
  primary-container: ${hex(c.accentSoft)}
  on-primary: ${hex(c.textOnAccent)}
  secondary: ${hex(c.surface3)}
  tertiary: ${hex(c.gold)}
  tertiary-ring: ${hex(c.goldRing)}
  tertiary-text: ${hex(c.goldFg)}
  tertiary-container: ${hex(c.goldSoft)}
  on-tertiary: ${hex(c.textOnGold)}
  neutral: ${hex(c.bg)}
  surface: ${hex(c.surface1)}
  surface-raised: ${hex(c.surface2)}
  surface-interactive: ${hex(c.surface3)}
  on-surface: ${hex(c.text)}
  on-surface-muted: ${hex(c.textMuted)}
  on-surface-subtle: ${hex(c.textSubtle)}
  outline: ${hex(c.border)}
  outline-strong: ${hex(c.borderStrong)}
  focus-ring: ${hex(c.focusRing)}
  success: ${hex(c.success)}
  success-container: ${hex(c.successSoft)}
  on-success: ${hex(c.textOnSuccess)}
  warning: ${hex(c.warning)}
  warning-container: ${hex(c.warningSoft)}
  on-warning: ${hex(c.textOnWarning)}
  error: ${hex(c.danger)}
  error-hover: ${hex(c.dangerHover)}
  error-text: ${hex(c.dangerFg)}
  error-container: ${hex(c.dangerSoft)}
  on-error: ${hex(c.textOnDanger)}
  inverse-surface: ${hex(c.inverseBg)}
  on-inverse-surface: ${hex(c.inverseText)}
  video-surface: ${hex(c.videoBg)}
  on-video: ${hex(c.textOnVideo)}
typography:
  headline-display:
${type(heading, '4xl', 'bold', '\n    letterSpacing: -0.02em')}
  headline-lg:
${type(heading, '3xl', 'semibold', '\n    letterSpacing: -0.01em')}
  headline-md:
${type(heading, '2xl', 'semibold', '\n    letterSpacing: -0.01em')}
  title-lg:
${type(heading, 'xl', 'semibold', '\n    letterSpacing: -0.01em')}
  title-md:
${type(heading, 'lg', 'semibold', '\n    letterSpacing: -0.01em')}
  body-lg:
${type(sans, 'md', 'regular')}
  body-md:
${type(sans, 'base', 'regular')}
  body-sm:
${type(sans, 'sm', 'regular')}
  label-lg:
${type(sans, 'sm', 'semibold', '\n    letterSpacing: 0.005em')}
  label-md:
${type(sans, 'sm', 'medium')}
  label-sm:
${type(sans, 'xs', 'semibold')}
  data-mono:
${type(mono, 'sm', 'medium', '\n    fontFeature: "\'tnum\' 1"')}
rounded:
${Object.entries(radius).map(([k, val]) => `  ${k}: ${val}`).join('\n')}
spacing:
${Object.entries(scales.space).map(([k, val]) => `  space-${k}: ${val}`).join('\n')}
  control-height: ${controlH}
  touch-target: ${scales.target.coarse}
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    height: ${controlH}
    padding: ${scales.space[4]}
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-primary-pressed:
    backgroundColor: "{colors.primary-active}"
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    height: ${controlH}
    padding: ${scales.space[4]}
  button-highlight:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.on-tertiary}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    height: ${controlH}
  button-danger:
    backgroundColor: "{colors.error}"
    textColor: "{colors.on-error}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    height: ${controlH}
  button-danger-hover:
    backgroundColor: "{colors.error-hover}"
  button-ghost:
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
    height: ${controlH}
  button-small:
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 32px
    padding: ${scales.space[3]}
  button-large:
    typography: "{typography.body-md}"
    rounded: "{rounded.lg}"
    height: 48px
    padding: ${scales.space[6]}
  input:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 40px
    padding: ${scales.space[3]}
  field-label:
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
  field-hint:
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-sm}"
  field-error:
    textColor: "{colors.error-text}"
    typography: "{typography.label-sm}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.lg}"
    padding: ${scales.space[5]}
  dialog:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.xl}"
    width: 520px
  menu:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.lg}"
  list-row-selected:
    backgroundColor: "{colors.surface-interactive}"
    textColor: "{colors.on-surface}"
  tab:
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-lg}"
    height: 40px
  tab-selected:
    textColor: "{colors.on-surface}"
  badge-accent:
    backgroundColor: "{colors.primary-container}"
    textColor: "{colors.primary}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
  badge-highlight:
    backgroundColor: "{colors.tertiary-container}"
    textColor: "{colors.tertiary-text}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
  alert-success:
    backgroundColor: "{colors.success-container}"
    textColor: "{colors.success}"
    rounded: "{rounded.lg}"
  alert-warning:
    backgroundColor: "{colors.warning-container}"
    textColor: "{colors.warning}"
    rounded: "{rounded.lg}"
  alert-danger:
    backgroundColor: "{colors.error-container}"
    textColor: "{colors.error-text}"
    rounded: "{rounded.lg}"
  status-success-solid:
    backgroundColor: "{colors.success}"
    textColor: "{colors.on-success}"
  status-warning-solid:
    backgroundColor: "{colors.warning}"
    textColor: "{colors.on-warning}"
  tooltip:
    backgroundColor: "{colors.inverse-surface}"
    textColor: "{colors.on-inverse-surface}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
  video-tile:
    backgroundColor: "{colors.video-surface}"
    textColor: "{colors.on-video}"
    rounded: "{rounded.lg}"
  focus-indicator:
    backgroundColor: "{colors.focus-ring}"
    height: 2px
  control-border:
    backgroundColor: "{colors.outline-strong}"
    height: 1px
  speaker-ring:
    backgroundColor: "{colors.tertiary-ring}"
    width: 3px
  page:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.on-surface-subtle}"
---`;

  const body = `
# SamMeet ${t.title} (${mode})

## Overview
SamMeet (formerly DavraBox) is a corporate video-meeting and attendance product. Character: "local trust + modern": calm,
premium, corporate-grade, with restrained Uzbek craft references (the word *davra* means circle). It must feel credible to a
bank and welcoming to a training centre. Brand line: "Xavfsiz. Oddiy. Sizning nazoratingizda."

This file describes the **${t.title}** style in **${mode}** mode. ${t.overview}
${style === 'dashboard' ? 'Dark mode is the product default.' : `It is one of ${STYLE_IDS.length} styles; all share the same components and palette roles, a style only changes values.`}

Interface languages: Uzbek (Latin, with o‘ g‘ and modifier apostrophes) first, Russian and English of equal quality. Copy is
short, direct and polite; no jargon, no exclamation marks.

## Colors
The palette is a deep night-indigo base, **Samarkand turquoise** (firuza) as the single interactive accent, and **amber/gold**
only for emphasis: a raised hand, the active-speaker ring, the primary call-to-action highlight. Every text pairing passes
WCAG 2.1 AA (4.5:1) and every control border and focus ring passes 3:1; this is enforced by tests for each style and mode.

- **Primary / turquoise (${c.accent}):** buttons, links, selected tabs, focus of action. Hover ${c.accentHover}, pressed ${c.accentActive}.
- **Primary container (${c.accentSoft}):** soft accent background (badges, selected rows); text on it uses the primary colour.
- **Tertiary / gold (${c.gold}):** emphasis only, never a second accent. Gold text on surfaces uses ${c.goldFg}.
- **Neutral canvas (${c.bg}):** page background${v.bgImage && v.bgImage !== 'none' ? ', with a background image (gradient field) laid over it' : ''}.
- **Surfaces:** card ${c.surface1}, raised (popover, dialog) ${c.surface2}, interactive (hover, selected, secondary button) ${c.surface3}.
- **Text:** primary ${c.text}, muted ${c.textMuted}, subtle ${c.textSubtle}.
- **Outlines:** hairline ${c.border}; control borders ${c.borderStrong}; focus ring ${c.focusRing}.
- **Status:** success ${c.success}, warning ${c.warning}, error ${c.danger} (error text on surfaces ${c.dangerFg}); each has a soft container colour.
- **Video:** tiles sit on ${c.videoBg} with ${c.textOnVideo} labels regardless of mode.
${translucent.length ? `- **Translucent surfaces:** in this style ${translucent.map(([k, val]) => `${k} = ${val}`).join('; ')}. The hex values above are the opaque fallbacks.\n` : ''}${glass ? `- **Glass material:** tint ${glass.tint}; clear glass ${Math.round(glass.clear * 100)}% opaque (bars, capsules, floating controls), regular glass ${Math.round(glass.regular * 100)}% opaque (panels, sheets, menus, dialogs).\n` : ''}
## Typography
- **UI font:** ${sans}${heading !== sans ? `; **headings:** ${heading}` : ''}. Self-hosted, full Latin (Uzbek) and Cyrillic coverage; no Google Fonts or CDN.
- **Numbers:** tabular figures for meeting codes, timers and tables (${mono} for code-like data).
- Sizes are in rem in the product (user font settings are respected); the px values in the tokens assume a 16px root.
- Weights: 400 body, 500 field labels, 600 headings, buttons, tabs and badges, 700 only for display headlines.

## Layout
- 4px base grid. Spacing scale: ${Object.values(scales.space).join(', ')}.
- Control height ${controlH} with a mouse; on touch screens every target is at least ${scales.target.coarse}.
- Breakpoints (the only widths a layout may switch at): ${Object.entries(breakpoints).map(([k, val]) => `${k} ${val}px`).join(', ')}.
- Density is a separate user choice: ${DENSITY_IDS.map((d) => `${d}${Object.keys(densities[d]).length ? ` (control height ${densities[d].controlH})` : ' (the base)'}`).join(', ')}; compact and spacious scale the spacing by 0.75 and 1.25.
- Pages work down to 320px wide without horizontal page scroll; wide tables scroll inside their own box.

## Elevation & Depth
${t.elevation}
Shadows: level 1 \`${shadows.shadow1}\`; level 2 \`${shadows.shadow2}\`; level 3 \`${shadows.shadow3}\`.
${glass && v.glassRim ? `Glass rim \`${v.glassRim}\`, glass shadow \`${v.glassShadow}\`, backdrop blur ${v.glassBlur} with saturation ${v.glassSat}.\n` : ''}Dialogs sit over a scrim (\`${themeEffects[mode].scrim}\`).

## Shapes
${t.shapes} Radius scale: ${Object.entries(radius).filter(([k]) => k !== 'none' && k !== 'full').map(([k, val]) => `${k} ${val}`).join(', ')}; badges and segmented pills are fully rounded.

## Components
- **Buttons:** variants primary (turquoise), secondary (interactive surface with a strong border), ghost, highlight (gold, rare), danger and danger-ghost. Sizes sm 32px, md ${controlH}, lg 48px. Label weight 600. Disabled buttons stay readable: filled variants go flat with a dashed border instead of fading out.
- **Action rows:** buttons are laid out only by the shared action bar: secondary actions first, the primary action last (right-aligned in forms and dialogs, on the bottom edge of a labelled field when they share a row). On phones (40rem and below) a bar may stack its buttons full width with the primary on top.
- **Inputs and selects:** 40px high, strong border, canvas fill, label above (500 weight), hint and error text below; invalid fields get an error border and a 3px inner bar. Dates, times and files use the product's own pickers so they read in the interface language.
- **Cards:** card surface, hairline border, ${radius.lg} corners, 20px padding. Lists of records are a column of cards with the record's actions under its text.
- **Dialogs:** raised surface, ${radius.xl} corners, up to 520px wide, header with a close button, footer action bar with a top hairline.
- **Tabs:** muted labels, the selected one in primary text with a 2px turquoise underline; the tab row scrolls sideways on narrow screens.
- **Badges:** pill, 12px semibold; soft container colour with the matching foreground.
- **Tooltips:** inverse surface, small text.
- **Video tiles (domain):** video surface, name label in video text, raised hand and active speaker marked with a gold ring and glow.
- **Davra mode (domain):** participants sit on a circle (up to 12) around the active speaker or shared screen; the new speaker glides to the centre in 150-400ms.

## Do's and Don'ts
- Do use the primary turquoise for the single most important action on a screen
- Don't use gold as a second accent; it marks emphasis only
- Do keep working screens clean; the davra (circle) ornament appears only on sign-in, empty states and connecting animations
- Do keep motion calm (150-400ms, standard easing) and remove it under reduced-motion
- Do use one stroke icon set drawn as inline SVG
- Don't put text on translucent or image backgrounds without a surface under it
- Don't stretch buttons to full width on desktop forms
${t.dos.map((d) => `- ${d}`).join('\n')}
`;
  return yaml + '\n' + body;
}

function pick(o: Record<string, string | undefined>, keys: string[]): Record<string, string> {
  return Object.fromEntries(keys.filter((k) => o[k]).map((k) => [k, o[k]!]));
}

/** 0.875rem -> 14px (DESIGN.md dimensions are px, em or rem; px keeps the values readable for design tools). */
function rem2px(v: string): string {
  return v.endsWith('rem') ? `${Math.round(parseFloat(v) * 16 * 100) / 100}px` : v;
}

/** Every generated file: path relative to the repo root -> content. */
export function designMdFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const style of STYLE_IDS) for (const mode of MODES) files[`docs/design-md/${style}-${mode}.md`] = designMd(style, mode);
  files['docs/design-md/README.md'] = readme();
  return files;
}

function readme(): string {
  const rows = STYLE_IDS.map((s) => `| ${STYLE_TEXT[s].title} (\`${s}\`) | ${STYLE_TEXT[s].overview} | [dark](${s}-dark.md) | [light](${s}-light.md) |`);
  return `# DESIGN.md files

Generated from \`packages/design-tokens\` (\`pnpm --filter @davrabox/design-tokens build\`). Do not edit by hand: change
\`tokens.ts\` or \`style-defs.ts\` and rebuild; a test fails when these files drift from the tokens.

Format: [DESIGN.md specification](https://stitch.withgoogle.com/docs/design-md/specification/) (YAML tokens + prose), so a
design agent such as Stitch, or any coding agent, generates screens that match the product. One file is one design system:
one style in one mode. The product brief behind them is [docs/DESIGN.md](../DESIGN.md).

The product has ${STYLE_IDS.length} styles x ${MODES.length} modes = ${STYLE_IDS.length * MODES.length} looks; density
(${DENSITY_IDS.join(', ')}) is a third, independent choice described in each file's Layout section. Dark is the default mode
and \`dashboard\` the default style.

| Style | Character | Dark | Light |
|---|---|---|---|
${rows.join('\n')}
`;
}
