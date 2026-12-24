import { t, type Lang } from '../i18n';
import { IconButton, IconMore, Menu, type MenuItem } from '../ui';
import { fill } from './HrViews';

/**
 * The rare and risky actions of a table row, behind "…" (owner decision 2026-12-24): the row itself shows only its everyday
 * button. `name` says whose menu it is, for screen readers.
 */
export function RowMenu({ lang, name, items, testId = 'row-more' }: { lang: Lang; name: string; items: MenuItem[]; testId?: string }) {
  return <Menu align="end" items={items} trigger={(p) => <IconButton {...p} size="sm" label={fill(t(lang, 'admMoreFor'), { name })} icon={<IconMore />} data-testid={testId} />} />;
}
