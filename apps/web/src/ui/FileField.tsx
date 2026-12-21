import { forwardRef, useId, useState, type ReactNode } from 'react';
import { t, type Lang } from '../i18n';
import { usePrefs } from '../prefs';
import { TextField } from './fields';
import { IconError } from './icons';

export interface FileFieldProps {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  /** MIME types or extensions, as in the HTML accept attribute. */
  accept?: string;
  disabled?: boolean;
  /** Defaults to the preferences language. */
  lang?: Lang;
  /** Called with the chosen file, or undefined when the choice is cleared. */
  onFile?: (file: File | undefined) => void;
  /** Empty the native input after each pick, so the same file can be chosen again (the File object stays valid). */
  clearAfterPick?: boolean;
  id?: string;
  'data-testid'?: string;
}

/**
 * File chooser with our own button text (the browser's "Choose file / No file chosen" is in the browser's language). The native
 * input is drawn transparent over the house-styled button: it keeps the label, keyboard focus and the file dialog, and shows our text.
 */
export const FileField = forwardRef<HTMLInputElement, FileFieldProps>(function FileField(
  { label, hint, error, required, accept, disabled, lang: langProp, onFile, clearAfterPick, id, 'data-testid': testId },
  ref,
) {
  const { lang: prefLang } = usePrefs();
  const lang = langProp ?? prefLang;
  const auto = useId();
  const fid = id ?? auto;
  const hintId = `${fid}-hint`;
  const errId = `${fid}-err`;
  const nameId = `${fid}-name`;
  const [name, setName] = useState('');
  return (
    <>
      <div className="dx-file">
        <TextField
          ref={ref}
          id={fid}
          type="file"
          label={label}
          required={required}
          accept={accept}
          disabled={disabled}
          className="dx-file__input"
          aria-describedby={[hint ? hintId : '', error ? errId : '', nameId].filter(Boolean).join(' ')}
          aria-invalid={error ? true : undefined}
          data-testid={testId}
          onChange={(e) => {
            const f = e.target.files?.[0];
            onFile?.(f);
            if (clearAfterPick) {
              e.target.value = '';
              setName('');
            } else setName(f?.name ?? '');
          }}
        />
        <span className="dx-file__btn" aria-hidden="true">
          {t(lang, 'uiChooseFile')}
        </span>
        <span className="dx-file__name" id={nameId}>
          {name || t(lang, 'uiNoFile')}
        </span>
      </div>
      {hint ? (
        <div className="dx-field__hint" id={hintId}>
          {hint}
        </div>
      ) : null}
      {error ? (
        <div className="dx-field__error" id={errId}>
          <IconError size={14} />
          <span>{error}</span>
        </div>
      ) : null}
    </>
  );
});
