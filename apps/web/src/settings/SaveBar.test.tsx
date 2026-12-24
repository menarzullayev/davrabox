// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SaveBar } from './SaveBar';

afterEach(cleanup);
const props = { id: 'x', text: 'Unsaved', saveLabel: 'Save', cancelLabel: 'Cancel', onCancel: () => {}, onSave: () => {} };

describe('SaveBar', () => {
  it('shows Save and Cancel only while something differs', () => {
    const cancel = vi.fn();
    const { rerender } = render(<SaveBar {...props} dirty={false} onCancel={cancel} />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<SaveBar {...props} dirty onCancel={cancel} />);
    expect(screen.getByRole('status').textContent).toBe('Unsaved');
    fireEvent.click(screen.getByTestId('x-revert'));
    expect(cancel).toHaveBeenCalledOnce();
    rerender(<SaveBar {...props} dirty={false} onCancel={cancel} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.activeElement).not.toBe(document.body); // the keyboard focus is not lost with the pressed button
  });

  it('a changed but invalid form cannot be saved', () => {
    render(<SaveBar {...props} dirty invalid />);
    expect((screen.getByTestId('x-save') as HTMLButtonElement).disabled).toBe(true);
  });
});
