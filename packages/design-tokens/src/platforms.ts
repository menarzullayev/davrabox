// Keeps every place that must repeat a design colour in step with tokens.ts: the web boot screen and theme-color, the Android
// colour resources and plugin, the Electron window and the style guide swatches. `syncPlatforms(root, false)` only reports
// drift (the test uses it, so CI fails when a copy goes stale); `pnpm sync` rewrites the files.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromeColour, chromeOverrides, resolveColours, styles, themes, type StyleId, type ThemeName } from './tokens.js';

const dark = chromeColour('dark');
const light = chromeColour('light');
const argb = (hex: string) => `0xFF${hex.slice(1).toUpperCase()}`;
/** Styles with their own chrome colour: `{ 'liquid-glass': { dark: '#..', light: '#..' } }` as a TypeScript literal. */
const overrideLiteral = () => `{ ${chromeOverrides().map((o) => `'${o.style}': { dark: '${o.dark}', light: '${o.light}' }`).join(', ')} }`;

interface Target {
  file: string;
  /** Returns the file's new content; a regex that no longer matches is reported as an error, never skipped. */
  apply: (current: string, root: string) => string;
}

function replaceOnce(src: string, re: RegExp, to: string, what: string): string {
  if (!re.test(src)) throw new Error(`design-token sync: pattern not found (${what})`);
  return src.replace(re, to);
}


/** The sign-in page (Keycloak, PatternFly 5) dressed in the app's colours for both modes; its script picks the mode from the app's choice. */
function keycloakCss(): string {
  const block = (mode: ThemeName, selector: string) => {
    const c = themes[mode];
    return `${selector} {
  --pf-v5-global--primary-color--100: ${c.accent};
  --pf-v5-global--primary-color--200: ${c.accentHover};
  --pf-v5-global--link--Color: ${mode === 'dark' ? c.accent : c.accentActive};
  --pf-v5-global--link--Color--hover: ${c.accentHover};
  --pf-v5-global--BackgroundColor--100: ${c.surface1};
  --pf-v5-global--BackgroundColor--200: ${c.bg};
  --pf-v5-global--Color--100: ${c.text};
  --pf-v5-global--Color--200: ${c.textMuted};
  --pf-v5-global--BorderColor--100: ${c.borderStrong};
  --pf-v5-global--danger-color--100: ${c.danger};
}
${selector} body, ${selector} .pf-v5-c-login { background: ${c.bg}; color: ${c.text}; }
${selector} .pf-v5-c-login__main { background: ${c.surface1}; color: ${c.text}; border: 1px solid ${c.border}; border-radius: 14px; }
${selector} .pf-v5-c-login__main-header h1, ${selector} .pf-v5-c-title, ${selector} .pf-v5-c-form__label-text { color: ${c.text}; }
${selector} .pf-v5-c-form-control { background: ${c.surface3}; color: ${c.text}; border: 1px solid ${c.borderStrong}; border-radius: 10px; }
${selector} .pf-v5-c-button.pf-m-primary { background: ${c.accent}; color: ${c.textOnAccent}; border-radius: 10px; }
${selector} .pf-v5-c-button.pf-m-primary:hover { background: ${c.accentHover}; }
${selector} #kc-header-wrapper, ${selector} #kc-header, ${selector} .kc-logo-text { color: ${c.text} !important; }
${selector} select, ${selector} .pf-v5-c-button.pf-m-control { background-color: ${c.surface3}; color: ${c.text}; border: 1px solid ${c.borderStrong}; }
${selector} a { color: ${mode === 'dark' ? c.accent : c.accentActive}; }
${selector} :focus-visible { outline: 2px solid ${c.focusRing}; outline-offset: 2px; }
${selector} #kc-header-wrapper { font-size: 0; height: 36px; background: url(${mode === 'dark' ? '/brand/logo.svg' : '/brand/logo-light.svg'}) center / contain no-repeat; }
${selector} .dx-kc-langs { background: ${c.surface3}; box-shadow: inset 0 0 0 1px ${c.border}; }
${selector} .dx-kc-langs a { color: ${c.textMuted}; }
${selector} .dx-kc-langs a:hover { color: ${c.text}; }
${selector} .dx-kc-langs a[aria-current='true'] { background: ${c.surface1}; color: ${mode === 'dark' ? c.accent : c.accentActive}; box-shadow: 0 1px 3px rgb(0 0 0 / ${mode === 'dark' ? 0.4 : 0.12}); }
${selector} .pf-v5-c-login__main-footer-band::before, ${selector} .pf-v5-c-login__main-footer-band::after { background: ${c.border}; }
${selector} .pf-v5-c-login__main-footer-band-item { color: ${c.textMuted}; }
${selector} .pf-v5-c-form-control input:-webkit-autofill { -webkit-box-shadow: 0 0 0 100px ${c.surface3} inset; -webkit-text-fill-color: ${c.text}; caret-color: ${c.text}; }
${selector} #kc-social-providers a.dx-kc-social { color: ${c.text}; border-color: ${c.border}; }
${selector} .dx-kc-signup { border-top: 1px solid ${c.border}; }
${selector} .dx-kc-signup__ask { color: ${c.text}; }
${selector} .dx-kc-signup__hint, ${selector} a.dx-kc-home { color: ${c.textMuted}; }
${selector} a.dx-kc-home:hover { color: ${c.text}; }
${selector} .pf-v5-c-form__actions > a.pf-m-secondary { color: ${c.textMuted}; }
${selector} .pf-v5-c-form__actions > a.pf-m-secondary:hover { color: ${c.text}; }
${selector} #kc-social-providers a.dx-kc-social:hover { border-color: ${c.accent}; background: ${c.accentSoft}; }
${selector} #kc-social-providers a.dx-kc-social:focus-visible { outline: 2px solid ${c.focusRing}; outline-offset: 2px; }
${selector} .pf-v5-c-check__input { accent-color: ${c.accent}; }
${selector} .pf-v5-c-check__input:focus-visible { outline: 2px solid ${c.focusRing}; outline-offset: 2px; }
${selector} .pf-v5-c-form-control:focus-within { border-color: ${c.focusRing}; outline: none; box-shadow: 0 0 0 3px color-mix(in srgb, ${c.focusRing} 28%, transparent); }
${selector} .pf-v5-c-form-control input:focus-visible { outline: none; }
${selector} .pf-v5-c-input-group .pf-v5-c-form-control { border-radius: 10px 0 0 10px; border-inline-end-width: 0; }
${selector} .pf-v5-c-input-group .pf-v5-c-button.pf-m-control { border-radius: 0 10px 10px 0; }
${selector} .pf-v5-c-input-group:focus-within { border-radius: 10px; outline: none; box-shadow: 0 0 0 3px color-mix(in srgb, ${c.focusRing} 28%, transparent); }
${selector} .pf-v5-c-input-group:focus-within .pf-v5-c-form-control, ${selector} .pf-v5-c-input-group:focus-within .pf-v5-c-button.pf-m-control { border-color: ${c.focusRing}; }
${selector} .pf-v5-c-input-group .pf-v5-c-form-control:focus-within { outline: none; box-shadow: none; }
${selector} .pf-v5-c-input-group .pf-v5-c-button.pf-m-control:focus-visible { outline-offset: -4px; }
`;
  };
  const shared = `/* Layout shared by both modes: card margins, one border per field, the eye button joined to its field, tighter action spacing, language pills. */
.pf-v5-c-login__container { max-width: 30rem; margin-inline: auto; padding-inline: 1rem; }
.pf-v5-c-login__main { width: 100%; }
.pf-v5-c-form-control::before, .pf-v5-c-form-control::after { display: none; }
.pf-v5-c-form-control { min-height: 2.5rem; }
.pf-v5-c-form-control input { background: transparent; border: 0; box-shadow: none; outline: none; height: 100%; min-height: inherit; }
.pf-v5-c-button.pf-m-control::before, .pf-v5-c-button.pf-m-control::after { display: none; }
.pf-v5-c-input-group { gap: 0; }
.pf-v5-c-button.pf-m-primary { min-height: 2.75rem; }
.pf-v5-c-check { display: flex; align-items: center; gap: 0.625rem; min-height: 2.75rem; }
/* Keycloak nests a .pf-v5-c-check label inside a .pf-v5-c-check div: only the outer one keeps the touch height. */
.pf-v5-c-check .pf-v5-c-check { min-height: 0; }
/* PatternFly shifts the box with translateY for its own size; our 1.25rem box is centred on the label instead. */
.pf-v5-c-check__input { flex: none; width: 1.25rem; height: 1.25rem; margin: 0; transform: none; align-self: center; cursor: pointer; }
.pf-v5-c-check__label { line-height: 1.25rem; align-self: center; cursor: pointer; }
.pf-v5-c-input-group .pf-v5-c-form-control { border-start-end-radius: 0; border-end-end-radius: 0; }
.pf-v5-c-input-group .pf-v5-c-button.pf-m-control { min-width: 2.75rem; min-height: 2.5rem; border-start-start-radius: 0; border-end-start-radius: 0; border-inline-start: 0; border-radius: 0 10px 10px 0; }
.pf-v5-c-form__group.pf-m-action, .pf-v5-c-form__actions, #kc-login { margin: 0; }
/* The product's typeface: the web client serves it on the same origin (apps/web/public/fonts); elsewhere the system font stays. */
@font-face { font-family: 'Onest'; font-weight: 400 700; font-display: swap; src: url('/fonts/onest-latin.woff2') format('woff2'); unicode-range: U+0000-00FF, U+011E-011F, U+0130-0131, U+02BB-02BC, U+2000-206F, U+2190-2193; }
@font-face { font-family: 'Onest'; font-weight: 400 700; font-display: swap; src: url('/fonts/onest-cyrillic.woff2') format('woff2'); unicode-range: U+0301, U+0400-045F, U+0490-0493, U+049A-049B, U+04B2-04B3, U+04B6-04B7; }
:root { --pf-v5-global--FontFamily--text: 'Onest', system-ui, sans-serif; --pf-v5-global--FontFamily--heading: 'Onest', system-ui, sans-serif; }
body, button, input { font-family: 'Onest', system-ui, sans-serif; }
/* The stock language dropdown gives way to the pills only when davrabox.js ran (it marks <html> with dx-js): without script it stays usable. */
.dx-js .pf-v5-c-login__main-header-utilities .pf-v5-c-form-control { display: none; }
/* The whole page fits one screen (a 1366x768 laptop included): tighter page, card and form spacing, a gap between each label and its field. */
.pf-v5-c-login { padding-block: clamp(0.75rem, 3vh, 2rem); }
#kc-header { align-self: start; height: auto; margin-block: 0 clamp(0.75rem, 2vh, 1.25rem); }
/* The stock brand block keeps a 48px bottom margin under the logo: the header margin above is the only gap. */
#kc-header-wrapper { margin: 0; }
.pf-v5-c-login__main-body { padding: 1.25rem 2rem; }
.pf-v5-c-form { gap: 0.875rem; }
.pf-v5-c-form__group > .pf-v5-c-form__label { padding-block-end: 0.5rem; }
.pf-v5-c-form__label-text { font-weight: 600; }
.pf-v5-c-form__helper-text { margin-block-start: 0.5rem; }
.pf-v5-c-form-control input { padding-inline: 0.875rem; border-radius: inherit; }
.pf-v5-c-check { min-height: 1.5rem; }
/* "Or sign in with" as a short divider line instead of a tall band. */
.pf-v5-c-login__main-footer-band { display: flex; align-items: center; gap: 0.75rem; padding: 0 2rem 0.75rem; border: 0; font-size: 0.875rem; }
.pf-v5-c-login__main-footer-band::before, .pf-v5-c-login__main-footer-band::after { content: ''; flex: 1; height: 1px; }
.pf-v5-c-login__main-footer-band-item { margin: 0; }
/* The language choice: one compact segmented control beside the title. */
.dx-kc-langs { display: flex; gap: 2px; flex-wrap: nowrap; padding: 3px; border-radius: 999px; }
/* Social sign-in providers as two buttons side by side under "Or sign in with", each with its logo and name (davrabox.js adds the name). */
#kc-social-providers ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: 0.5rem; width: 100%; margin: 0; padding: 0 2rem 1.25rem; }
#kc-social-providers li { width: 100%; margin: 0; padding: 0; }
#kc-social-providers a.dx-kc-social { display: flex; align-items: center; justify-content: center; gap: 0.625rem; width: 100%; min-height: 2.75rem; padding-inline: 1rem; border: 1px solid; border-radius: 10px; font-weight: 600; text-decoration: none; }
/* The stock ".pf-v5-c-login__main > :last-child" rule adds a 4rem bottom padding to the sign-up block: the longer selector wins. */
.dx-kc-signup, .pf-v5-c-login .pf-v5-c-login__main > .dx-kc-signup:last-child { margin: 0; padding: 1rem 2rem 1.25rem; text-align: center; }
.dx-kc-signup__ask { margin: 0; font-size: 0.9375rem; }
.dx-kc-signup__ask a { font-weight: 600; }
.dx-kc-signup__hint { margin: 0.375rem 0 0; font-size: 0.8125rem; line-height: 1.4; }
a.dx-kc-home { display: block; margin: 0.875rem auto 0; width: max-content; font-size: 0.875rem; text-decoration: none; }
/* Buttons under a form (reset password, new password, verify email): full width like the fields, one small gap between them,
   and "Back to sign in" as a quiet text link instead of a second outlined button. */
.pf-v5-c-form__actions { display: flex; flex-direction: column; gap: 0.5rem; }
.pf-v5-c-form__actions > .pf-v5-c-button { margin: 0; width: 100%; }
.pf-v5-c-form__actions > a.pf-v5-c-button.pf-m-secondary { min-height: 0; padding: 0.25rem; border: 0; background: none; font-size: 0.875rem; font-weight: 500; }
.pf-v5-c-form__actions > a.pf-v5-c-button.pf-m-secondary::after { display: none; }
/* The instruction under the reset form ("we will send you a link") reads first: it moves above the field as a short lead. */
.pf-v5-c-login__main-body:has(> #kc-reset-password-form) { display: flex; flex-direction: column; }
.pf-v5-c-login__main-body > #kc-reset-password-form ~ #kc-info { order: -1; margin: 0 0 1rem; padding: 0; font-size: 0.9375rem; line-height: 1.5; }
.pf-v5-c-login__main-body > #kc-reset-password-form ~ #kc-info #kc-info-wrapper { padding: 0; }
/* The question on the sign-out page and the text of a message page keep a gap above their button. */
#kc-logout-confirm .instruction, #kc-info-message .instruction { margin: 0 0 1rem; line-height: 1.5; }
/* Messages (an email was sent, a link expired) as a compact note in the card instead of a tall banner. */
.pf-v5-c-login__main-body .pf-v5-c-alert { margin-block-end: 1rem; padding: 0.75rem 1rem; border-radius: 10px; }
#kc-social-providers a.dx-kc-social svg { flex: none; width: 1.25rem; height: 1.25rem; fill: currentColor; }
.pf-v5-c-login__main-header { display: flex; flex-wrap: nowrap; align-items: center; justify-content: space-between; gap: 1rem; padding: 1.5rem 2rem 0; }
/* "Forgot password?" sits on the password label's row, at its end, so an error message appears straight under the field it is about. */
.pf-v5-c-form__group:has(#password) { position: relative; }
.pf-v5-c-form__group:has(#password) > .pf-v5-c-form__helper-text:has(a[href*='reset-credentials']) { position: absolute; inset-block-start: 0; inset-inline-end: 0; margin: 0; font-size: 0.875rem; line-height: 1.5; }
.pf-v5-c-form__group:has(#password) > .pf-v5-c-form__label { padding-inline-end: 9rem; }
.pf-v5-c-login__main-header h1 { flex: 1 1 auto; min-width: 0; margin: 0; font-size: 1.5rem; line-height: 1.25; overflow-wrap: normal; word-break: normal; hyphens: none; }
.pf-v5-c-login__main-header-utilities { flex: none; margin: 0; }
.dx-kc-langs a { display: inline-flex; align-items: center; justify-content: center; min-width: 2.5rem; min-height: 2rem; padding-inline: 0.625rem; border: 0; border-radius: 999px; background: transparent; font-size: 0.8125rem; font-weight: 600; letter-spacing: 0.04em; text-decoration: none; transition: background-color 150ms, color 150ms; }
/* The same sizes as the app's controls (design tokens control-h, target-coarse): fields 40px and large buttons 48px with a
   mouse; on touch screens 44px fields, 52px buttons and finger-sized language pills. */
.pf-v5-c-button.pf-m-primary, #kc-social-providers a.dx-kc-social { min-height: 3rem; }
@media (pointer: coarse) {
  .pf-v5-c-form-control, .pf-v5-c-input-group .pf-v5-c-button.pf-m-control { min-height: 2.75rem; }
  .pf-v5-c-button.pf-m-primary, #kc-social-providers a.dx-kc-social { min-height: 3.25rem; }
  .dx-kc-langs a { min-height: 2.75rem; }
}
/* Short laptop windows (1366x768 and smaller): fields, gaps and the social buttons a little tighter so nothing scrolls. */
@media (max-height: 760px) and (min-width: 481px) {
  #kc-header { margin-block-end: 0.75rem; }
  .pf-v5-c-login__main-header { padding-block-start: 1.5rem; }
  .pf-v5-c-login__main-body { padding-block: 1.125rem 1.25rem; }
  .pf-v5-c-form { gap: 0.75rem; }
  .pf-v5-c-form__group > .pf-v5-c-form__label { padding-block-end: 0.375rem; }
  #kc-social-providers ul { padding-block-end: 1rem; }
  #kc-social-providers a.dx-kc-social { min-height: 2.75rem; padding-inline: 0.5rem; font-size: 0.875rem; }
  .dx-kc-signup, .pf-v5-c-login .pf-v5-c-login__main > .dx-kc-signup:last-child { padding-block: 0.75rem 1rem; }
  a.dx-kc-home { margin-top: 0.625rem; }
}
@media (max-width: 480px) {
  .pf-v5-c-login__main-header { padding: 1.25rem 1.25rem 0; gap: 0.75rem; }
  /* The language pills take their own row above the title: beside them "Hisobingizga kiring" broke in the middle of a word. */
  .pf-v5-c-login__main-header { flex-wrap: wrap; row-gap: 0.5rem; }
  .pf-v5-c-login__main-header-utilities { order: -1; margin-inline-start: auto; }
  .pf-v5-c-login__main-header h1 { flex-basis: 100%; font-size: 1.375rem; }
  .pf-v5-c-login__main-body { padding: 1.25rem 1.25rem 1.25rem; }
  .pf-v5-c-form { gap: 0.875rem; }
  .pf-v5-c-login__main-footer-band { padding-inline: 1.25rem; }
  #kc-social-providers ul { padding: 0 1.25rem 1.25rem; }
  .dx-kc-signup, .pf-v5-c-login .pf-v5-c-login__main > .dx-kc-signup:last-child { padding-inline: 1.25rem; }
}
`;
  return `/* Generated from packages/design-tokens (pnpm sync). Do not edit. */
${shared}${block('light', ':root')}${block('dark', ':root.pf-v5-theme-dark')}${keycloakGlassCss()}`;
}

/**
 * The glass look of the sign-in page for styles that have glass (liquid-glass). davrabox.js copies the app's style choice
 * into data-style; glass.js adds the refraction (--dx-refract) where the browser supports it, otherwise the frosted glass
 * below is what shows. Reduced transparency gets the opaque card back; reduced motion, no spring.
 */
function keycloakGlassCss(): string {
  const out: string[] = [];
  for (const id of Object.keys(styles) as StyleId[]) {
    const def = styles[id];
    if (!def.glass) continue;
    const v = def.vars ?? {};
    const r = (k: string, d: string) => v[k] ?? d;
    const frost = `blur(${r('glassBlur', '14px')}) saturate(${r('glassSat', '1.8')})`;
    for (const mode of ['light', 'dark'] as const) {
      const g = def.glass[mode];
      if (!g) continue;
      const c = resolveColours(id, mode);
      const mv = def.modeVars?.[mode] ?? {};
      const n = parseInt(g.tint.slice(1), 16);
      const tint = (a: number) => `rgb(${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255} / ${a})`;
      const rim = mv['glassRim'] ?? 'none';
      const sel = mode === 'dark' ? `:root.pf-v5-theme-dark[data-style='${id}']` : `:root[data-style='${id}']:not(.pf-v5-theme-dark)`;
      out.push(`${sel} body, ${sel} .pf-v5-c-login { background: ${mv['bgImage'] ? `${mv['bgImage']}, ` : ''}${c.bg}; background-attachment: fixed; }
${sel} body { font-family: ${r('fontSans', "'Onest', system-ui, sans-serif")}; }
${sel} .pf-v5-c-login__main { background: ${tint(g.regular)}; border: 0; border-radius: ${r('radiusXl', '28px')}; box-shadow: ${rim}, ${mv['glassShadow'] ?? 'none'}; -webkit-backdrop-filter: ${frost}; backdrop-filter: var(--dx-refract, ${frost}); }
${sel} .pf-v5-c-login__main-header h1, ${sel} .pf-v5-c-title { font-family: ${r('fontHeading', 'inherit').replace('var(--font-sans)', 'inherit')}; font-weight: 700; letter-spacing: -0.02em; }
${sel} .pf-v5-c-form-control { border-radius: 12px; }
${sel} .pf-v5-c-input-group .pf-v5-c-form-control { border-radius: 12px 0 0 12px; }
${sel} .pf-v5-c-input-group .pf-v5-c-button.pf-m-control { border-radius: 0 12px 12px 0; }
${sel} .pf-v5-c-input-group:focus-within { border-radius: 12px; }
${sel} .pf-v5-c-form-control input { padding-inline: 0.875rem; }
${sel} #kc-social-providers a.dx-kc-social { border-radius: 12px; }
${sel} .pf-v5-c-alert { border-radius: ${r('radiusLg', '14px')}; }
${sel} .pf-v5-c-button.pf-m-primary { border-radius: 12px; font-weight: 600; box-shadow: ${rim}; transition: transform ${r('durSpring', '400ms')} ${r('easeSpring', 'ease-out')}; }
${sel} .pf-v5-c-button.pf-m-primary:active { transform: scale(0.97); }
${sel} .dx-kc-langs { background: ${mode === 'dark' ? 'rgb(255 255 255 / 0.06)' : 'rgb(18 22 58 / 0.06)'}; box-shadow: none; }
${sel} .dx-kc-langs a { flex: 1; }
${sel} .dx-kc-langs a[aria-current='true'] { background: ${c.surface1}; color: ${mode === 'dark' ? c.accent : c.accentActive}; box-shadow: ${rim}, ${mv['shadow1'] ?? 'none'}; }
${sel} .pf-v5-c-input-group:focus-within { box-shadow: 0 0 0 3px color-mix(in srgb, ${c.focusRing} 28%, transparent); }
${sel} .pf-v5-c-form-control input:-webkit-autofill { -webkit-box-shadow: 0 0 0 100px ${c.surface3} inset; -webkit-text-fill-color: ${c.text}; }
`);
    }
    // The same two selectors as the glass rules above (same specificity, later in the file), so the opaque card really wins.
    const solid = [`:root.pf-v5-theme-dark[data-style='${id}']`, `:root[data-style='${id}']:not(.pf-v5-theme-dark)`].map((x) => `${x} .pf-v5-c-login__main`).join(', ');
    out.push(`@media (prefers-reduced-transparency: reduce) { ${solid} { -webkit-backdrop-filter: none; backdrop-filter: none; background: var(--pf-v5-global--BackgroundColor--100); } }
@media (prefers-reduced-motion: reduce) { :root[data-style='${id}'] .pf-v5-c-button.pf-m-primary { transition: none; } }
`);
  }
  return out.join('');
}

export const targets: Target[] = [
  {
    file: 'apps/web/src/prefs/theme-colors.generated.ts',
    apply: () =>
      `// Generated from packages/design-tokens by \`pnpm --filter @davrabox/design-tokens sync\`. Do not edit.\nexport const THEME_COLOR = { dark: '${dark}', light: '${light}' } as const;\n/** Styles whose page background (and so the browser and system bar colour) differs from the base. */\nexport const STYLE_THEME_COLOR: Readonly<Record<string, { dark: string; light: string }>> = ${overrideLiteral()};\n`,
  },
  {
    file: 'apps/web/index.html',
    apply: (s) => {
      let t = replaceOnce(s, /(<meta name="theme-color" content=")#[0-9a-fA-F]{6}(")/, `$1${dark}$2`, 'theme-color meta');
      t = replaceOnce(t, /(html \{ background: )#[0-9a-fA-F]{6}(; \})/, `$1${dark}$2`, 'boot dark background');
      t = replaceOnce(t, /(html\[data-theme='light'\] \{ background: )#[0-9a-fA-F]{6}(; \})/, `$1${light}$2`, 'boot light background');
      const boot = chromeOverrides()
        .map((o) => `      html[data-style='${o.style}'] { background: ${o.dark}; }\n      html[data-style='${o.style}'][data-theme='light'] { background: ${o.light}; }\n`)
        .join('');
      t = replaceOnce(t, /( *\/\* <style-boot> \*\/\n)[\s\S]*?( *\/\* <\/style-boot> \*\/)/, `$1${boot}$2`, 'boot style backgrounds');
      return t;
    },
  },
  {
    file: 'apps/mobile/android/app/src/main/res/values/colors_davra.xml',
    apply: () =>
      `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generated from packages/design-tokens (pnpm sync). Do not edit. -->\n<resources>\n    <color name="davra_bg">${dark.toUpperCase()}</color>\n    <color name="davra_bg_light">${light.toUpperCase()}</color>\n</resources>\n`,
  },
  {
    file: 'apps/mobile/android/app/src/main/res/values/ic_launcher_background.xml',
    apply: (s) => replaceOnce(s, /(<color name="ic_launcher_background">)#[0-9a-fA-F]{6}(<\/color>)/, `$1${dark.toUpperCase()}$2`, 'launcher background'),
  },
  {
    file: 'apps/mobile/android/app/src/main/java/uz/davrabox/app/ThemeBarsPlugin.java',
    apply: (s) => {
      let t = replaceOnce(s, /(DARK_BG = )0x[0-9A-Fa-f]{8}(;)/, `$1${argb(dark)}$2`, 'DARK_BG');
      t = replaceOnce(t, /(LIGHT_BG = )0x[0-9A-Fa-f]{8}(;)/, `$1${argb(light)}$2`, 'LIGHT_BG');
      const rows = chromeOverrides()
        .map((o) => `        if ("${o.style}".equals(style)) return new int[] { ${argb(o.dark)}, ${argb(o.light)} };\n`)
        .join('');
      t = replaceOnce(t, /( *\/\/ <generated-style-chrome>[^\n]*\n[^\n]*\n)[\s\S]*?( *return null;\n)/, `$1${rows}$2`, 'style chrome table');
      return t;
    },
  },
  {
    file: 'deploy/helm/davrabox/files/keycloak-theme/login/resources/css/davrabox.css',
    apply: () => keycloakCss(),
  },
  {
    // Keycloak serves theme files under a version path that does not change when the files do, and the CDN in front keeps
    // them for 30 days (ignoring query strings): the page loads content-hashed copies (see keycloakHashedCopies), so a
    // changed file is a new URL.
    file: 'deploy/helm/davrabox/files/keycloak-theme/login/theme.properties',
    apply: (s, root) => {
      const name = (src: string) => keycloakHashedCopies(root).find((c) => c.src === src)!.out;
      let t = replaceOnce(s, /^styles=.*$/m, `styles=css/styles.css ${name('css/davrabox.css')}`, 'keycloak styles');
      t = replaceOnce(t, /^scripts=.*$/m, `scripts=${name('js/davrabox.js')} ${name('js/glass.js')}`, 'keycloak scripts');
      return t;
    },
  },
  {
    file: 'apps/desktop/src/window.ts',
    apply: (s) => {
      let t = replaceOnce(s, /(WINDOW_BG = \{ dark: ')#[0-9a-fA-F]{6}(')/, `$1${dark}$2`, 'desktop dark window');
      t = replaceOnce(t, /(WINDOW_BG = \{ dark: '#[0-9a-fA-F]{6}', light: ')#[0-9a-fA-F]{6}(')/, `$1${light}$2`, 'desktop light window');
      t = replaceOnce(t, /(export const STYLE_WINDOW_BG: [^=]+= ).*?(;\n)/, `$1${overrideLiteral()}$2`, 'desktop style windows');
      return t;
    },
  },
  {
    file: 'apps/web/src/styleguide/styleguide.css',
    apply: (s) => {
      let t = replaceOnce(s, /(\.sg-tile--dark \{ background: )#[0-9a-fA-F]{6}/, `$1${dark}`, 'sg dark tile');
      t = replaceOnce(t, /(\.sg-tile--light \{ background: )#[0-9a-fA-F]{6}/, `$1${light}`, 'sg light tile');
      return t;
    },
  },
];

/** Files whose content differs from what the tokens say. With `write` true they are rewritten (line endings kept). */
export function syncPlatforms(root: string, write: boolean): string[] {
  const drift: string[] = [];
  for (const { file, apply } of targets) {
    const path = join(root, file);
    let raw = '';
    try {
      raw = readFileSync(path, 'utf8');
    } catch {
      /* a generated file that does not exist yet is created below */
    }
    const crlf = raw.includes('\r\n');
    const current = raw.replace(/\r\n/g, '\n');
    const next = apply(current, root);
    if (next !== current) {
      drift.push(file);
      if (write) writeFileSync(path, crlf ? next.replace(/\n/g, '\r\n') : next);
    }
  }
  // The content-hashed copies of the Keycloak theme files: present and identical, and no stale ones left behind.
  const copies = keycloakHashedCopies(root);
  for (const c of copies) {
    const out = join(root, KC_RESOURCES, c.out);
    let have: string | null = null;
    try {
      have = readFileSync(out, 'utf8').replace(/\r\n/g, '\n'); // a Windows checkout may have CRLF
    } catch {
      /* not written yet */
    }
    if (have !== c.content) {
      drift.push(`${KC_RESOURCES}/${c.out}`);
      if (write) writeFileSync(out, c.content);
    }
  }
  const keep = new Set(copies.map((c) => c.out));
  for (const sub of ['css', 'js']) {
    for (const f of readdirSync(join(root, KC_RESOURCES, sub))) {
      const rel = `${sub}/${f}`;
      if (HASHED.test(f) && !keep.has(rel)) {
        drift.push(`${KC_RESOURCES}/${rel}`);
        if (write) unlinkSync(join(root, KC_RESOURCES, rel));
      }
    }
  }
  return drift;
}

const KC_RESOURCES = 'deploy/helm/davrabox/files/keycloak-theme/login/resources';
const HASHED = /^[a-z]+\.[0-9a-f]{10}\.(css|js)$/;

/**
 * The theme files the sign-in page loads, as copies named after a hash of their content (davrabox.1a2b3c4d5e.js). The sources
 * (davrabox.css generated above, davrabox.js and glass.js written by hand) stay the files to edit. Line endings are normalised
 * first, so a Windows checkout and the Linux server agree on the names.
 */
export function keycloakHashedCopies(root: string): Array<{ src: string; out: string; content: string }> {
  return ['css/davrabox.css', 'js/davrabox.js', 'js/glass.js'].map((src) => {
    const content = readFileSync(join(root, KC_RESOURCES, src), 'utf8').replace(/\r\n/g, '\n');
    const hash = createHash('sha256').update(content).digest('hex').slice(0, 10);
    return { src, out: src.replace(/\.(css|js)$/, `.${hash}.$1`), content };
  });
}
