import type { Key } from '../i18n';
import { IconDownload, IconHelp, IconLayoutGrid, IconTag, type IconComponent } from '../ui';

/** The repository whose CI builds the app downloads: a download is shown only when it names a run of this one. */
export const REPO_URL = 'https://github.com/menarzullayev/davrabox';

export interface MenuLink {
  id: string;
  href: string;
  icon: IconComponent;
  title: Key;
  desc: Key;
}

// Four plain links (owner decision 2026-12-20: no drop-down panels). Absolute "/#..." anchors so that the same menu works
// on the landing page and on /help.
export const MENU: ReadonlyArray<MenuLink> = [
  { id: 'features', href: '/#capabilities', icon: IconLayoutGrid, title: 'lnMenuFeaturesT', desc: 'lnMenuFeaturesD' },
  { id: 'apps', href: '/#download', icon: IconDownload, title: 'lnMenuAppsT', desc: 'lnMenuAppsD' },
  { id: 'pricing', href: '/#pricing', icon: IconTag, title: 'lnMenuPricing', desc: 'lnMenuPricingD' },
  { id: 'help', href: '/help', icon: IconHelp, title: 'lnMenuHelpT', desc: 'lnMenuHelpD' },
];
