import { Component, type ErrorInfo, type ReactNode } from 'react';
import { detectLang, t, type Lang } from '../i18n';
import { ButtonLink } from '../landing/ButtonLink';
import { Button } from './Button';

/** A whole-page message with a way out: the 404 page and the "something broke" page share it. */
function ProblemPage({ lang, title, body, testId, reload }: { lang: Lang; title: string; body: string; testId: string; reload?: boolean }) {
  return (
    <main className="hm-center" data-testid={testId}>
      <h1 className="hm-wait__title">{title}</h1>
      <p className="pg-lead">{body}</p>
      <div className="pg-actions">
        {reload ? (
          <Button variant="primary" onClick={() => location.reload()}>
            {t(lang, 'pbReload')}
          </Button>
        ) : null}
        <ButtonLink href="/app" variant={reload ? 'secondary' : 'primary'}>
          {t(lang, 'pbHome')}
        </ButtonLink>
      </div>
    </main>
  );
}

/** Any address the site does not have: said plainly, instead of quietly showing the home screen under a wrong URL. */
export function NotFound({ lang = detectLang() }: { lang?: Lang }) {
  return <ProblemPage lang={lang} title={t(lang, 'pbNotFoundTitle')} body={t(lang, 'pbNotFoundBody')} testId="not-found" />;
}

/**
 * The last line of defence: a rendering error anywhere shows a short message with Reload instead of a blank white page.
 * The error itself is still written to the console.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('render failed', error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const lang = detectLang();
    return <ProblemPage lang={lang} title={t(lang, 'pbBrokenTitle')} body={t(lang, 'pbBrokenBody')} testId="page-broken" reload />;
  }
}
