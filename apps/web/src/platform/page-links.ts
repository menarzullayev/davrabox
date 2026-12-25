// The Android app hands a meeting link to the page that is open as the window event "sammeet:join". The application listens itself
// (join-links.ts); the pages without it (help, legal pages, sign-up) open the link in their place, or it would be lost.
export function openLinksHere(win: Window = window, go: (url: string) => void = (u) => win.location.assign(u)): void {
  win.addEventListener('sammeet:join', (e) => {
    try {
      const u = new URL(String((e as CustomEvent<{ url?: unknown }>).detail?.url));
      if (u.origin === win.location.origin) go(u.href);
    } catch {
      /* not an address */
    }
  });
}
