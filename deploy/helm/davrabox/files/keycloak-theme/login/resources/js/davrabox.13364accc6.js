// Makes the sign-in page follow the look the person chose in the app. The app and this page share one origin, so the choice
// the app keeps in localStorage ("theme": dark or light, "style": a short id) is readable here. Nothing else from storage is used.
// The stock theme also sets its own dark class from the browser's colour scheme, so the choice is re-applied whenever it changes.
(function () {
  var theme = 'dark';
  var style = 'liquid-glass'; // the product default when the app has saved no choice in this browser
  try {
    var saved = localStorage.getItem('theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
    // The app's style too (only a short id): a style with a sign-in look of its own (liquid-glass) applies it here.
    var savedStyle = localStorage.getItem('style');
    if (savedStyle && /^[a-z-]{1,32}$/.test(savedStyle)) style = savedStyle;
  } catch (e) {
    /* storage unavailable: the default (dark) applies */
  }
  var root = document.documentElement;
  root.classList.add('dx-js');
  function apply() {
    root.setAttribute('data-theme', theme);
    if (style) root.setAttribute('data-style', style);
    var has = root.classList.contains('pf-v5-theme-dark');
    if (theme === 'dark' && !has) root.classList.add('pf-v5-theme-dark');
    if (theme === 'light' && has) root.classList.remove('pf-v5-theme-dark');
  }
  apply();
  // The logo is a background picture, which the browser asks for only after the styles: asked for here, it comes with the form.
  new Image().src = theme === 'dark' ? '/brand/logo.svg' : '/brand/logo-light.svg';
  new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ['class'] });
})();

// The language choice as three short buttons (links) instead of the browser's own dropdown: no native popup, no script needed to follow them.
(function () {
  function init() {
  var select = document.getElementById('login-select-toggle');
  if (!select || !select.options.length) return;
  var box = document.createElement('div');
  box.className = 'dx-kc-langs';
  box.setAttribute('role', 'group');
  var LABEL = { uz: 'Til', ru: 'Язык', en: 'Language' };
  box.setAttribute('aria-label', LABEL[(document.documentElement.lang || 'en').slice(0, 2)] || LABEL.en);
  // Keycloak orders the languages by their names; the product order is fixed: Uzbek, English, Russian (owner decision 186).
  var ORDER = ['uz', 'en', 'ru'];
  var code = function (o) { var c = /[?&]kc_locale=([a-z-]+)/i.exec(o.value); return c ? c[1] : ''; };
  var rank = function (o) { var i = ORDER.indexOf(code(o)); return i < 0 ? ORDER.length : i; };
  Array.prototype.slice.call(select.options).sort(function (a, b) { return rank(a) - rank(b); }).forEach(function (o) {
    var m = /[?&]kc_locale=([a-z-]+)/i.exec(o.value);
    var a = document.createElement('a');
    a.href = o.value;
    a.textContent = (m ? m[1] : o.text).toUpperCase().slice(0, 2);
    a.title = o.text.trim();
    a.setAttribute('aria-label', o.text.trim());
    a.setAttribute('lang', m ? m[1] : '');
    if (o.selected) a.setAttribute('aria-current', 'true');
    box.appendChild(a);
  });
  var holder = select.closest('.pf-v5-c-login__main-header-utilities') || select.parentNode;
  holder.appendChild(box);
  }
  // The script is loaded in <head>: wait for the page before looking for the language select.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

// Social sign-in: the stock button says "Sign in with Google" beside its logo. The divider above already says "Or sign in with",
// so the visible label is the name alone and the full translated phrase ("Continue with Google") the accessible name: the two
// buttons fit side by side; without script the stock text stays.
(function () {
  var TEXT = { en: 'Continue with ', ru: 'Продолжить через ', uz: '' };
  var SUFFIX = { en: '', ru: '', uz: ' bilan davom etish' };
  var NAME = { google: 'Google', microsoft: 'Microsoft' };
  function init() {
    var links = document.querySelectorAll('#kc-social-providers a[id^="social-"]');
    var lang = (document.documentElement.lang || 'en').slice(0, 2);
    if (!(lang in TEXT)) lang = 'en';
    Array.prototype.forEach.call(links, function (a) {
      if (a.querySelector('.dx-kc-social__label')) return;
      var alias = a.id.slice('social-'.length);
      var name = NAME[alias] || alias;
      var label = TEXT[lang] + name + SUFFIX[lang];
      var span = a.querySelector('span') || a.appendChild(document.createElement('span'));
      span.className = 'dx-kc-social__label';
      span.textContent = name;
      a.setAttribute('aria-label', label);
      a.className = 'dx-kc-social'; // our own look, not the stock button's
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

// One sign-in window (owner decision 2026-12-21): the app no longer shows a screen of its own before this page, so the two
// links it had live here, under the form: "Sign up" (opens a personal account, owner decision 2026-12-22; organisations and
// their employees are created by the platform and organisation administrators, so there is no self-registration in this realm) and the way back to the home page. Same origin as the app, so plain relative links.
(function () {
  var T = {
    uz: { ask: 'Hisobingiz yo‘qmi?', signup: 'Ro‘yxatdan o‘tish', hint: 'Shaxsiy hisob ochiladi. Tashkilot xodimlarini ularning administratori qo‘shadi.', agree: 'Google yoki Microsoft orqali birinchi marta kirsangiz, {terms} va {privacy}ga rozilik bildirasiz.', terms: 'foydalanish shartlari', privacy: 'maxfiylik siyosati', home: 'Bosh sahifa' },
    ru: { ask: 'Нет аккаунта?', signup: 'Зарегистрироваться', hint: 'Создаётся личный аккаунт. Сотрудников организации добавляет её администратор.', agree: 'Входя впервые через Google или Microsoft, вы принимаете {terms} и {privacy}.', terms: 'условия использования', privacy: 'политику конфиденциальности', home: 'Главная' },
    en: { ask: 'No account yet?', signup: 'Sign up', hint: 'This creates a personal account. Employees of an organisation are added by its administrator.', agree: 'By signing in with Google or Microsoft for the first time you agree to the {terms} and the {privacy}.', terms: 'terms of use', privacy: 'privacy notice', home: 'Home page' }
  };
  function init() {
    if (document.querySelector('.dx-kc-home')) return;
    var lang = (document.documentElement.lang || 'en').slice(0, 2);
    var t = T[lang] || T.en;
    var home = document.createElement('a');
    home.className = 'dx-kc-home';
    home.href = '/';
    home.textContent = '← ' + t.home;
    var form = document.getElementById('kc-form-login');
    // Signing in again as a known person (re-authentication, linking a Google or Microsoft account): "No account yet?" would mislead.
    if (form && document.getElementById('kc-attempted-username')) form = null;
    // Every other page (reset password, new password, a message or an error) gets only the way back to the home page.
    if (!form) {
      var card = document.querySelector('.pf-v5-c-login__main');
      if (card && card.parentNode) card.parentNode.appendChild(home);
      return;
    }
    var box = document.createElement('div');
    box.className = 'dx-kc-signup';
    var p = document.createElement('p');
    p.className = 'dx-kc-signup__ask';
    p.appendChild(document.createTextNode(t.ask + ' '));
    var a = document.createElement('a');
    a.href = '/app/signup';
    a.id = 'dx-kc-signup-link';
    a.textContent = t.signup;
    a.setAttribute('aria-describedby', 'dx-kc-signup-hint');
    p.appendChild(a);
    var hint = document.createElement('p');
    hint.className = 'dx-kc-signup__hint';
    hint.id = 'dx-kc-signup-hint';
    hint.textContent = t.hint;
    box.appendChild(p);
    box.appendChild(hint);
    // A first sign-in through Google or Microsoft opens a personal account: say what the person agrees to by it (there is no form).
    if (document.getElementById('kc-social-providers')) {
      var agree = document.createElement('p');
      agree.className = 'dx-kc-signup__hint';
      t.agree.split(/\{(terms|privacy)\}/).forEach(function (part, i) {
        if (i % 2 === 0) { agree.appendChild(document.createTextNode(part)); return; }
        var link = document.createElement('a');
        link.href = '/' + part;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = t[part];
        agree.appendChild(link);
      });
      box.appendChild(agree);
    }
    var main = form.closest('.pf-v5-c-login__main') || form.parentNode;
    main.appendChild(box);
    var page = main.parentNode;
    if (page) page.appendChild(home);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

// Inside the Android app Google and Microsoft do not open: they refuse embedded pages, so the shell sent only their page to the
// phone's browser, and the way back ended there without this page's cookie ("page has expired"). The whole sign-in now happens in
// the browser: the same request (state and PKCE challenge of the app) is opened there through the www name, which the shell hands to
// the browser and the server redirects here. The app page the browser ends on hands the answer back to the app (app-return.ts).
(function () {
  if (!window.Capacitor && !window.androidBridge) return;
  var KEY = 'dx.signin.request';
  try {
    if (/\/protocol\/openid-connect\/auth$/.test(location.pathname) && /[?&]code_challenge=/.test(location.search)) {
      sessionStorage.setItem(KEY, location.pathname + location.search);
    }
  } catch (e) {
    /* storage unavailable: the provider's own link applies */
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[id^="social-"]') : null;
    if (!a) return;
    var request = null;
    try {
      request = sessionStorage.getItem(KEY);
    } catch (x) {
      /* as above */
    }
    if (!request) return;
    e.preventDefault();
    location.assign('https://www.' + location.host + request + '&kc_idp_hint=' + encodeURIComponent(a.id.slice(7)));
  });
  // The app got a link (the finished sign-in, or a meeting link) while this page is showing: open it.
  window.addEventListener('sammeet:join', function (e) {
    try {
      var u = new URL(e.detail.url);
      if (u.origin === location.origin) location.assign(u.href);
    } catch (x) {
      /* not an address: ignored */
    }
  });
})();
