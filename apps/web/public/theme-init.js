// Applies the saved theme before first paint (external file: the CSP forbids inline scripts). Dark is the default.
// On the landing page (path "/") it also starts the hero screenshot early: the image is the LCP element and would otherwise
// be discovered only after the app bundle ran.
// An http:// page has no cryptography for the sign-in: a real host name goes to https before anything else (the server does the
// same; this covers a page kept in a cache). Addresses without a certificate (localhost, a bare IP) stay as they are.
if (location.protocol === 'http:' && !window.isSecureContext && /[a-z]\.[a-z]{2,}$/i.test(location.hostname) && !/\.(localhost|test|local|internal)$/i.test(location.hostname)) {
  location.replace('https:' + location.href.slice(5));
}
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
  // index.html preloads only the Latin font file (uz and en). A Russian page needs the Cyrillic one on its first screen:
  // start it now instead of when the stylesheet has been parsed and the first Cyrillic text laid out.
  if (document.documentElement.lang === 'ru') {
    var f = document.createElement('link');
    f.rel = 'preload';
    f.as = 'font';
    f.type = 'font/woff2';
    f.crossOrigin = 'anonymous';
    f.href = '/fonts/onest-cyrillic.woff2';
    document.head.appendChild(f);
  }
} catch (e) {
  /* storage unavailable: index.html keeps lang="uz" until the app sets it */
}
