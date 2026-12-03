import { useEffect, useState } from 'react';
import { t, type Lang } from '../i18n';
import { Button, Dialog, IconPaperclip } from '../ui';
import { formatFileSize } from './fileSize';

/** Only pictures a browser can show safely: no SVG (it can carry script). Judged by the file name; the server already scanned the bytes. */
const IMAGE_NAME = /\.(png|jpe?g|webp|gif)$/i;
/** A picture larger than this stays a plain attachment: it is not fetched until the person asks for it (saves data on a phone). */
export const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;

export const isPreviewable = (f: { name: string; size: number }): boolean => IMAGE_NAME.test(f.name) && f.size <= MAX_PREVIEW_BYTES;

export interface ChatImageProps {
  lang: Lang;
  file: { id: string; name: string; size: number };
  /** Fetches the stored bytes (an authenticated request, which is why a plain <img src> cannot be used). */
  fetchBlob(f: { id: string; name: string }): Promise<Blob>;
  onSave(f: { id: string; name: string }): void;
}

/** A shared picture shown inside the chat (decision 53). While it loads, and if it cannot load, it is the usual file chip. */
export function ChatImage({ lang, file, fetchBlob, onSave }: ChatImageProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    let made: string | null = null;
    fetchBlob(file).then(
      (b) => {
        if (!live) return;
        made = URL.createObjectURL(b);
        setUrl(made);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (failed || !url) {
    return (
      <Button variant="secondary" size="sm" className="file-chip dv-file" icon={<IconPaperclip size={16} />} onClick={() => onSave(file)} data-testid="file-chip">
        <span className="dv-file__name">{file.name}</span> <span className="muted">({formatFileSize(file.size)})</span>
      </Button>
    );
  }
  return (
    <>
      <Button variant="ghost" className="chat-img" onClick={() => setOpen(true)} aria-label={`${t(lang, 'imgOpen')}: ${file.name}`} data-testid="chat-image">
        <img src={url} alt={file.name} loading="lazy" />
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} closeLabel={t(lang, 'uiClose')} title={file.name} footer={<Button variant="secondary" onClick={() => onSave(file)}>{t(lang, 'imgSave')}</Button>}>
        <img className="chat-img__big" src={url} alt={file.name} />
      </Dialog>
    </>
  );
}
