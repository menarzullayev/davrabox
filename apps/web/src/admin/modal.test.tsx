// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Modal } from './ui';

beforeAll(() => {
  // jsdom has no modal dialogs: open the element so the cancel event can be fired at it.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

describe('admin Modal and Escape', () => {
  it('Escape closes an ordinary dialog', () => {
    const onClose = vi.fn();
    const { container } = render(<Modal title="T" onClose={onClose}>x</Modal>);
    fireEvent(container.ownerDocument.querySelector('dialog')!, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('Escape does nothing while a secret shown once is not copied yet', () => {
    const onClose = vi.fn();
    const { container } = render(<Modal title="T" onClose={onClose} escape={false}>secret</Modal>);
    const ev = new Event('cancel', { cancelable: true });
    fireEvent(container.ownerDocument.querySelector('dialog')!, ev);
    expect(onClose).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(true);
  });
});
