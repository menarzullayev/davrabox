// @vitest-environment jsdom
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '../ui';
import { t } from '../i18n';

// Excalidraw itself does not run in jsdom: a stand-in hands the page its API, and the export fails.
vi.mock('@excalidraw/excalidraw', () => ({
  Excalidraw: ({ excalidrawAPI }: { excalidrawAPI: (api: unknown) => void }) => {
    useEffect(() => excalidrawAPI({ getSceneElements: () => [], getAppState: () => ({}), getFiles: () => ({}) }), [excalidrawAPI]);
    return null;
  },
  exportToBlob: vi.fn(() => Promise.reject(new Error('canvas too large'))),
  exportToSvg: vi.fn(() => Promise.reject(new Error('canvas too large'))),
  restoreElements: () => [],
}));
vi.mock('@excalidraw/excalidraw/index.css', () => ({}));

afterEach(cleanup);

describe('PersonalBoard export failure', () => {
  for (const lang of ['uz', 'ru', 'en'] as const) {
    it(`shows bdExportFailed in ${lang} when the PNG or SVG export throws`, async () => {
      const { default: PersonalBoard } = await import('./PersonalBoard');
      render(
        <ToastProvider dismissLabel="x" regionLabel="n">
          <PersonalBoard lang={lang} id="b1" name="Plan" />
        </ToastProvider>,
      );
      await waitFor(() => expect((screen.getByTestId('pb-png') as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(screen.getByTestId('pb-png'));
      expect(await screen.findByText(t(lang, 'bdExportFailed'))).toBeTruthy();
      cleanup();
    });
  }
});
