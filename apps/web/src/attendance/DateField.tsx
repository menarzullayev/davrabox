import { useState } from 'react';
import type { Lang } from '../i18n';
import { TextField } from '../ui';
import { badDate, dmy, parseDmy } from './files-state';
import { ft } from './i18n-files';

/**
 * A date that is typed: birthdays and passport dates are decades back, too far for a calendar that goes month by month.
 * The value is "YYYY-MM-DD", '' or, while it is not a date yet, what was typed (badDate says so and the form does not save it).
 */
export function DateField({ label, value, onChange, lang, error, check, testId }: { label: string; value: string; onChange: (v: string) => void; lang: Lang; error?: string; /** Show a wrong date also before the field was left. */ check?: boolean; testId?: string }) {
  const [left, setLeft] = useState(false);
  const shown = dmy(value);
  const type = (raw: string) => {
    // Phones show digits only: the dots come by themselves while the text grows.
    const s = raw.length > shown.length && /^(\d{2}|\d{2}\.\d{2})$/u.test(raw) ? `${raw}.` : raw;
    onChange(/^\d{1,2}[./-]\d{1,2}[./-]\d{4}$|^\d{4}-\d{2}-\d{2}$/u.test(s.trim()) ? (parseDmy(s) ?? s) : s);
  };
  return (
    <TextField
      label={label}
      inputMode="numeric"
      autoComplete="off"
      maxLength={10}
      placeholder={ft(lang, 'dateShape')}
      value={shown}
      error={badDate(value) && (left || check || shown.length === 10) ? ft(lang, 'errDate') : error}
      onChange={(e) => type(e.target.value)}
      onBlur={() => {
        setLeft(true);
        if (value !== value.trim()) onChange(value.trim());
      }}
      data-testid={testId}
    />
  );
}
