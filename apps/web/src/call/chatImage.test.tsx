// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatImage, MAX_PREVIEW_BYTES, isPreviewable } from './ChatImage';

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:fake');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

const file = { id: 'f1', name: 'photo.png', size: 3000 };

describe('isPreviewable (decision 53)', () => {
  it.each([
    ['photo.png', 3000, true],
    ['PHOTO.JPG', 3000, true],
    ['a.jpeg', 1, true],
    ['a.webp', 1, true],
    ['a.gif', 1, true],
    ['logo.svg', 100, false], // SVG can carry script
    ['notes.txt', 100, false],
    ['photo.png.exe', 100, false],
    ['big.png', MAX_PREVIEW_BYTES + 1, false],
    ['edge.png', MAX_PREVIEW_BYTES, true],
  ])('%s (%d bytes) -> %s', (name, size, ok) => expect(isPreviewable({ name, size })).toBe(ok));
});

describe('ChatImage', () => {
  it('shows the picture once fetched, with the file name as its description, and enlarges on click', async () => {
    const fetchBlob = vi.fn(async () => new Blob(['x'], { type: 'image/png' }));
    render(<ChatImage lang="en" file={file} fetchBlob={fetchBlob} onSave={vi.fn()} />);
    expect(screen.getByTestId('file-chip')).toBeTruthy(); // the chip while it loads
    const img = await screen.findByAltText('photo.png');
    expect(img.getAttribute('src')).toBe('blob:fake');
    expect(fetchBlob).toHaveBeenCalledWith(file);
    fireEvent.click(screen.getByTestId('chat-image'));
    await waitFor(() => expect(screen.getAllByAltText('photo.png')).toHaveLength(2));
  });

  it('falls back to the plain attachment when the picture cannot be fetched, and the chip still saves it', async () => {
    const onSave = vi.fn();
    render(<ChatImage lang="en" file={file} fetchBlob={vi.fn(async () => Promise.reject(new Error('503')))} onSave={onSave} />);
    await waitFor(() => expect(screen.queryByTestId('chat-image')).toBeNull());
    fireEvent.click(screen.getByTestId('file-chip'));
    expect(onSave).toHaveBeenCalledWith(file);
  });

  it('releases the object URL when it goes away', async () => {
    const { unmount } = render(<ChatImage lang="en" file={file} fetchBlob={async () => new Blob(['x'])} onSave={vi.fn()} />);
    await screen.findByAltText('photo.png');
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fake');
  });
});
