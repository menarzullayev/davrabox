---
version: alpha
name: SamMeet Liquid Glass (light)
description: SamMeet (DavraBox) corporate video meetings and attendance. Style "liquid-glass", light mode. Generated from packages/design-tokens; do not edit by hand.
colors:
  primary: "#087069"
  primary-hover: "#06605a"
  primary-active: "#054d48"
  primary-container: "#d6f2ee"
  on-primary: "#ffffff"
  secondary: "#e6e9f5"
  tertiary: "#f2b42a"
  tertiary-ring: "#a86f00"
  tertiary-text: "#7a4f00"
  tertiary-container: "#fdf0cf"
  on-tertiary: "#2b1d00"
  neutral: "#eaeef8"
  surface: "#ffffff"
  surface-raised: "#ffffff"
  surface-interactive: "#e6e9f5"
  on-surface: "#12163a"
  on-surface-muted: "#454c7a"
  on-surface-subtle: "#575e8c"
  outline: "#d3d8ec"
  outline-strong: "#767ea9"
  focus-ring: "#4e59d6"
  success: "#0e7449"
  success-container: "#d8f3e6"
  on-success: "#ffffff"
  warning: "#955800"
  warning-container: "#fdebd3"
  on-warning: "#ffffff"
  error: "#b3202f"
  error-hover: "#8f1824"
  error-text: "#b3202f"
  error-container: "#fbe0e4"
  on-error: "#ffffff"
  inverse-surface: "#171c3d"
  on-inverse-surface: "#eef0fc"
  video-surface: "#05060f"
  on-video: "#eef0fc"
typography:
  headline-display:
    fontFamily: -apple-system
    fontSize: 48px
    fontWeight: 700
    lineHeight: 54px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: -apple-system
    fontSize: 38px
    fontWeight: 600
    lineHeight: 44px
    letterSpacing: -0.01em
  headline-md:
    fontFamily: -apple-system
    fontSize: 30px
    fontWeight: 600
    lineHeight: 38px
    letterSpacing: -0.01em
  title-lg:
    fontFamily: -apple-system
    fontSize: 24px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: -0.01em
  title-md:
    fontFamily: -apple-system
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.01em
  body-lg:
    fontFamily: -apple-system
    fontSize: 18px
    fontWeight: 400
    lineHeight: 26px
  body-md:
    fontFamily: -apple-system
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
  body-sm:
    fontFamily: -apple-system
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  label-lg:
    fontFamily: -apple-system
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.005em
  label-md:
    fontFamily: -apple-system
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
  label-sm:
    fontFamily: -apple-system
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
  data-mono:
    fontFamily: ui-monospace
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    fontFeature: "'tnum' 1"
rounded:
  none: 0px
  xs: 6px
  sm: 10px
  md: 14px
  lg: 18px
  xl: 24px
  full: 9999px
spacing:
  space-1: 4px
  space-2: 8px
  space-3: 12px
  space-4: 16px
  space-5: 20px
  space-6: 24px
  space-8: 32px
  space-10: 40px
  space-12: 48px
  space-16: 64px
  space-20: 80px
  control-height: 40px
  touch-target: 44px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    height: 40px
    padding: 16px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-primary-pressed:
    backgroundColor: "{colors.primary-active}"
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    height: 40px
    padding: 16px
  button-highlight:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.on-tertiary}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    height: 40px
  button-danger:
    backgroundColor: "{colors.error}"
    textColor: "{colors.on-error}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    height: 40px
  button-danger-hover:
    backgroundColor: "{colors.error-hover}"
  button-ghost:
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
    height: 40px
  button-small:
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 32px
    padding: 12px
  button-large:
    typography: "{typography.body-md}"
    rounded: "{rounded.lg}"
    height: 48px
    padding: 24px
  input:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 40px
    padding: 12px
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
    padding: 20px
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
---

# SamMeet Liquid Glass (light)

## Overview
SamMeet (formerly DavraBox) is a corporate video-meeting and attendance product. Character: "local trust + modern": calm,
premium, corporate-grade, with restrained Uzbek craft references (the word *davra* means circle). It must feel credible to a
bank and welcoming to a training centre. Brand line: "Xavfsiz. Oddiy. Sizning nazoratingizda."

This file describes the **Liquid Glass** style in **light** mode. Translucent material that bends the light of what is behind it (an SVG displacement map in the backdrop filter), continuous large corners, capsules, a floating control bar and spring motion. Behind the glass is a deep colour field or live video.
It is one of 7 styles; all share the same components and palette roles, a style only changes values.

Interface languages: Uzbek (Latin, with o‘ g‘ and modifier apostrophes) first, Russian and English of equal quality. Copy is
short, direct and polite; no jargon, no exclamation marks.

## Colors
The palette is a deep night-indigo base, **Samarkand turquoise** (firuza) as the single interactive accent, and **amber/gold**
only for emphasis: a raised hand, the active-speaker ring, the primary call-to-action highlight. Every text pairing passes
WCAG 2.1 AA (4.5:1) and every control border and focus ring passes 3:1; this is enforced by tests for each style and mode.

- **Primary / turquoise (#087069):** buttons, links, selected tabs, focus of action. Hover #06605a, pressed #054d48.
- **Primary container (#d6f2ee):** soft accent background (badges, selected rows); text on it uses the primary colour.
- **Tertiary / gold (#f2b42a):** emphasis only, never a second accent. Gold text on surfaces uses #7a4f00.
- **Neutral canvas (#eaeef8):** page background, with a background image (gradient field) laid over it.
- **Surfaces:** card #ffffff, raised (popover, dialog) #ffffff, interactive (hover, selected, secondary button) #e6e9f5.
- **Text:** primary #12163a, muted #454c7a, subtle #575e8c.
- **Outlines:** hairline #d3d8ec; control borders #767ea9; focus ring #4e59d6.
- **Status:** success #0e7449, warning #955800, error #b3202f (error text on surfaces #b3202f); each has a soft container colour.
- **Video:** tiles sit on #05060f with #eef0fc labels regardless of mode.
- **Glass material:** tint #ffffff; clear glass 76% opaque (bars, capsules, floating controls), regular glass 90% opaque (panels, sheets, menus, dialogs).

## Typography
- **UI font:** -apple-system. Self-hosted, full Latin (Uzbek) and Cyrillic coverage; no Google Fonts or CDN.
- **Numbers:** tabular figures for meeting codes, timers and tables (ui-monospace for code-like data).
- Sizes are in rem in the product (user font settings are respected); the px values in the tokens assume a 16px root.
- Weights: 400 body, 500 field labels, 600 headings, buttons, tabs and badges, 700 only for display headlines.

## Layout
- 4px base grid. Spacing scale: 4px, 8px, 12px, 16px, 20px, 24px, 32px, 40px, 48px, 64px, 80px.
- Control height 40px with a mouse; on touch screens every target is at least 44px.
- Breakpoints (the only widths a layout may switch at): sm 480px, md 640px, lg 960px, xl 1280px, xxl 1920px.
- Density is a separate user choice: compact (control height 36px), comfortable (the base), spacious (control height 48px); compact and spacious scale the spacing by 0.75 and 1.25.
- Pages work down to 320px wide without horizontal page scroll; wide tables scroll inside their own box.

## Elevation & Depth
Two glass tiers: clear glass for bars, capsules and floating controls, regular glass for panels, sheets, menus and dialogs. Each has a rim light, a top sheen and a soft drop shadow. Glass opacity is chosen so text stays WCAG AA over pure black and pure white.
Shadows: level 1 `0 2px 10px rgba(18, 22, 58, 0.08)`; level 2 `0 10px 30px rgba(18, 22, 58, 0.14)`; level 3 `0 24px 64px rgba(18, 22, 58, 0.2)`.
Glass rim `inset 0 1px 0 rgba(255, 255, 255, 0.9), inset 0 -1px 0 rgba(255, 255, 255, 0.4), inset 0 0 0 1px rgba(18, 22, 58, 0.08)`, glass shadow `0 10px 30px rgba(18, 22, 58, 0.16), 0 2px 8px rgba(18, 22, 58, 0.1)`, backdrop blur 14px with saturation 1.9.
Dialogs sit over a scrim (`rgba(18, 22, 58, 0.5)`).

## Shapes
Continuous large corners: 10px small parts, 14px controls, 18px cards, 24px sheets; bars and segmented controls are capsules. Radius scale: xs 6px, sm 10px, md 14px, lg 18px, xl 24px; badges and segmented pills are fully rounded.

## Components
- **Buttons:** variants primary (turquoise), secondary (interactive surface with a strong border), ghost, highlight (gold, rare), danger and danger-ghost. Sizes sm 32px, md 40px, lg 48px. Label weight 600. Disabled buttons stay readable: filled variants go flat with a dashed border instead of fading out.
- **Action rows:** buttons are laid out only by the shared action bar: secondary actions first, the primary action last (right-aligned in forms and dialogs, on the bottom edge of a labelled field when they share a row). On phones (40rem and below) a bar may stack its buttons full width with the primary on top.
- **Inputs and selects:** 40px high, strong border, canvas fill, label above (500 weight), hint and error text below; invalid fields get an error border and a 3px inner bar. Dates, times and files use the product's own pickers so they read in the interface language.
- **Cards:** card surface, hairline border, 18px corners, 20px padding. Lists of records are a column of cards with the record's actions under its text.
- **Dialogs:** raised surface, 24px corners, up to 520px wide, header with a close button, footer action bar with a top hairline.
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
- Do put only primary text on clear glass; every text level is allowed on regular glass
- Do animate appearing elements with the spring easing (400ms)
