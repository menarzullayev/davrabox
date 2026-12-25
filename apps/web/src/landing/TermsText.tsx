import { tx } from '../home/text';
import type { Lang } from '../i18n';

/** A sentence with {terms} and {privacy} in it, both shown as links that open beside the half-filled form. */
export function TermsText({ lang, text }: { lang: Lang; text: string }) {
  const link = { terms: ['/terms', 'lnSuTermsLink'], privacy: ['/privacy', 'lnSuPrivacyLink'] } as const;
  return text.split(/\{(terms|privacy)\}/).map((part, i) => {
    if (i % 2 === 0) return part;
    const [href, key] = link[part as keyof typeof link];
    return (
      <a key={part} href={href} target="_blank" rel="noopener">
        {tx(lang, key)}
      </a>
    );
  });
}
