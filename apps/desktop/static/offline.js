// Offline page: the shell passes the texts and the app address in the query (main.ts showOffline). Retrying is an
// ordinary navigation, which the shell's allowlist only lets through to the app origin.
(() => {
  const q = new URLSearchParams(location.search);
  const $ = (id) => document.getElementById(id);
  $('title').textContent = q.get('title') || '';
  $('body').textContent = q.get('body') || '';
  $('retry').textContent = q.get('retry') || 'Retry';
  document.title = q.get('title') || 'SamMeet';
  const target = q.get('url') || '';
  let tries = 0;

  function retry() {
    if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(target)) return;
    $('status').textContent = q.get('waiting') || '';
    location.href = target;
  }

  $('retry').addEventListener('click', retry);
  window.addEventListener('online', retry);
  // Also retry on a slow backoff (10 s, 20 s, ... up to 60 s): "online" does not fire when only the server was down.
  const tick = () => {
    tries += 1;
    setTimeout(() => {
      if (navigator.onLine) retry();
      else tick();
    }, Math.min(60, 10 * tries) * 1000);
  };
  tick();
  $('retry').focus();
})();
