// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStore, shallowEqual, useStore } from './store';

afterEach(cleanup);

describe('store', () => {
  it('tells subscribers only about a real change, and stops after unsubscribe', () => {
    const s = createStore({ a: 1, b: 'x' });
    const cb = vi.fn();
    const off = s.subscribe(cb);
    s.patch({ a: 1 });
    s.patch({});
    expect(cb).not.toHaveBeenCalled();
    s.patch({ a: 2 });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(s.get()).toEqual({ a: 2, b: 'x' });
    off();
    s.patch({ a: 3 });
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('a component reading one slice re-renders only when that slice changes', () => {
    const s = createStore({ a: 1, b: 1 });
    let renders = 0;
    function A() {
      renders++;
      return <span data-testid="a">{useStore(s, (x) => x.a)}</span>;
    }
    const { getByTestId } = render(<A />);
    expect(renders).toBe(1);
    act(() => s.patch({ b: 2 }));
    expect(renders).toBe(1);
    act(() => s.patch({ a: 5 }));
    expect(renders).toBe(2);
    expect(getByTestId('a').textContent).toBe('5');
  });

  it('a slice that is a new but equal object (by the given comparison) does not re-render', () => {
    const s = createStore({ a: 1, b: 1 });
    let renders = 0;
    function A() {
      renders++;
      useStore(s, (x) => ({ a: x.a }), shallowEqual);
      return null;
    }
    render(<A />);
    act(() => s.patch({ b: 2 }));
    expect(renders).toBe(1);
  });

  it('shallowEqual compares own values, not identity of the objects', () => {
    expect(shallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'x' })).toBe(true);
    expect(shallowEqual({ a: 1 }, { a: 1, b: 2 } as never)).toBe(false);
    expect(shallowEqual({ a: [] }, { a: [] })).toBe(false);
  });
});
