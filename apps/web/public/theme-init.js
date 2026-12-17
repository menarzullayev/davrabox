// Applies the saved theme before first paint (external file: the CSP forbids inline scripts). Dark is the default.
// On the landing page (path "/") it also starts the hero screenshot early: the image is the LCP element and would otherwise
// be discovered only after the app bundle ran.
var theme = 'dark';
try {
  var saved = localStorage.getItem('theme');
  if (saved === 'light' || saved === 'dark') {
    theme = saved;
    document.documentElement.setAttribute('data-theme', saved);
  }
  // The style too: a style with its own page colour (liquid-glass) then boots on that colour. Only a short id is accepted.
  // Nothing saved: the product default (liquid-glass), so the boot screen already has its colour.
  var style = localStorage.getItem('style');
  document.documentElement.setAttribute('data-style', style && /^[a-z-]{1,32}$/.test(style) ? style : 'liquid-glass');
} catch (e) {
  /* storage unavailable: stay on the default theme */
}
// The page language before first paint, same rule as detectLang() in src/i18n.ts (?lang= wins, then the saved choice, then the
// device language, Uzbek otherwise). index.html says lang="uz" for crawlers; without this an English phone got an English page
// labelled Uzbek and Chrome offered (or silently applied) "Uzbek to English" translation over the app's own text (device test 2026-12-02).
try {
  var q = new URLSearchParams(location.search).get('lang');
  var sl = localStorage.getItem('lang');
  var nl = (navigator.language || '').slice(0, 2);
  var ok = function (v) {
    return v === 'uz' || v === 'ru' || v === 'en';
  };
  document.documentElement.lang = ok(q) ? q : ok(sl) ? sl : nl === 'ru' ? 'ru' : nl === 'en' ? 'en' : 'uz';
} catch (e) {
  /* storage unavailable: index.html keeps lang="uz" until the app sets it */
}
if (location.pathname === '/' || location.pathname === '') {
  var l = document.createElement('link');
  l.rel = 'preload';
  l.as = 'image';
  l.type = 'image/webp';
  l.href = '/landing/call-davra-' + theme + '-1280.webp';
  l.setAttribute('imagesrcset', '/landing/call-davra-' + theme + '-640.webp 640w, /landing/call-davra-' + theme + '-1280.webp 1280w');
  l.setAttribute('imagesizes', '(max-width: 959px) calc(100vw - 48px), min(52vw, 860px)');
  l.setAttribute('fetchpriority', 'high');
  document.head.appendChild(l);
}
