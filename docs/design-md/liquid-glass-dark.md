---
version: alpha
name: SamMeet Liquid Glass (dark)
description: SamMeet (DavraBox) corporate video meetings and attendance. Style "liquid-glass", dark mode. Generated from packages/design-tokens; do not edit by hand.
colors:
  primary: "#3dd6c8"
  primary-hover: "#6fe5da"
  primary-active: "#2bb8ab"
  primary-container: "#0e3a43"
  on-primary: "#04211f"
  secondary: "#1e2550"
  tertiary: "#f4c24f"
  tertiary-ring: "#f4c24f"
  tertiary-text: "#f4c24f"
  tertiary-container: "#3b2f10"
  on-tertiary: "#2b1d00"
  neutral: "#060818"
  surface: "#0f1430"
  surface-raised: "#151b3c"
  surface-interactive: "#1e2550"
  on-surface: "#eef0fc"
  on-surface-muted: "#b4b9de"
  on-surface-subtle: "#9ca2cb"
  outline: "#2c3468"
  outline-strong: "#6f78b9"
  focus-ring: "#7ee9df"
  success: "#46d392"
  success-container: "#0d3326"
  on-success: "#04210f"
  warning: "#ff9f4a"
  warning-container: "#3b2410"
  on-warning: "#2b1400"
  error: "#ff6b7a"
  error-hover: "#ff8d99"
  error-text: "#ff6b7a"
  error-container: "#3d1220"
  on-error: "#2a0309"
  inverse-surface: "#e6e9fb"
  on-inverse-surface: "#10142f"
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

# SamMeet Liquid Glass (dark)

## Overview
SamMeet (formerly DavraBox) is a corporate video-meeting and attendance product. Character: "local trust + modern": calm,
premium, corporate-grade, with restrained Uzbek craft references (the word *davra* means circle). It must feel credible to a
bank and welcoming to a training centre. Brand line: "Xavfsiz. Oddiy. Sizning nazoratingizda."

This file describes the **Liquid Glass** style in **dark** mode. Translucent material that bends the light of what is behind it (an SVG displacement map in the backdrop filter), continuous large corners, capsules, a floating control bar and spring motion. Behind the glass is a deep colour field or live video.
It is one of 7 styles; all share the same components and palette roles, a style only changes values.

Interface languages: Uzbek (Latin, with o‘ g‘ and modifier apostrophes) first, Russian and English of equal quality. Copy is
short, direct and polite; no jargon, no exclamation marks.

## Colors
The palette is a deep night-indigo base, **Samarkand turquoise** (firuza) as the single interactive accent, and **amber/gold**
only for emphasis: a raised hand, the active-speaker ring, the primary call-to-action highlight. Every text pairing passes
WCAG 2.1 AA (4.5:1) and every control border and focus ring passes 3:1; this is enforced by tests for each style and mode.

- **Primary / turquoise (#3dd6c8):** buttons, links, selected tabs, focus of action. Hover #6fe5da, pressed #2bb8ab.
- **Primary container (#0e3a43):** soft accent background (badges, selected rows); text on it uses the primary colour.
- **Tertiary / gold (#f4c24f):** emphasis only, never a second accent. Gold text on surfaces uses #f4c24f.
- **Neutral canvas (#060818):** page background, with a background image (gradient field) laid over it.
- **Surfaces:** card #0f1430, raised (popover, dialog) #151b3c, interactive (hover, selected, secondary button) #1e2550.
- **Text:** primary #eef0fc, muted #b4b9de, subtle #9ca2cb.
- **Outlines:** hairline #2c3468; control borders #6f78b9; focus ring #7ee9df.
- **Status:** success #46d392, warning #ff9f4a, error #ff6b7a (error text on surfaces #ff6b7a); each has a soft container colour.
- **Video:** tiles sit on #05060f with #eef0fc labels regardless of mode.
- **Glass material:** tint #0c1029; clear glass 70% opaque (bars, capsules, floating controls), regular glass 90% opaque (panels, sheets, menus, dialogs).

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
Shadows: level 1 `0 2px 10px rgba(0, 0, 0, 0.32)`; level 2 `0 10px 30px rgba(0, 0, 0, 0.4)`; level 3 `0 24px 64px rgba(0, 0, 0, 0.52)`.
Glass rim `inset 0 1px 0 rgba(255, 255, 255, 0.28), inset 0 -1px 0 rgba(255, 255, 255, 0.06), inset 0 0 0 1px rgba(255, 255, 255, 0.12)`, glass shadow `0 10px 34px rgba(0, 0, 0, 0.42), 0 2px 8px rgba(0, 0, 0, 0.28)`, backdrop blur 14px with saturation 1.9.
Dialogs sit over a scrim (`rgba(4, 6, 18, 0.72)`).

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
