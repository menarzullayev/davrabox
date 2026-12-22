// Offline page: the shell passes the texts in the query (main.ts showOffline). Retrying asks the shell
// (davraDesktop.retry), which reloads the page that failed; this page never chooses an address itself.
(() => {
  const q = new URLSearchParams(location.search);
  const $ = (id) => document.getElementById(id);
  $('title').textContent = q.get('title') || '';
  $('body').textContent = q.get('body') || '';
  $('retry').textContent = q.get('retry') || 'Retry';
  document.title = q.get('title') || 'SamMeet';
  let tries = 0;

  function retry() {
    const shell = window.davraDesktop;
    if (!shell || typeof shell.retry !== 'function') return;
    $('status').textContent = q.get('waiting') || '';
    shell.retry();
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
