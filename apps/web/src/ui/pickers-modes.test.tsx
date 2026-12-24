// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DateTimePicker, formatValue, parseValue, type PickerMode } from './DateTimePicker';
import { FileField } from './FileField';
import { setPicker } from './testing';

afterEach(() => cleanup());

describe('picker values keep the API text formats', () => {
  it.each<[PickerMode, string]>([
    ['datetime', '2026-12-01T09:05'],
    ['date', '2026-12-01'],
    ['time', '09:05'],
    ['month', '2026-12'],
  ])('%s round-trips %s', (mode, text) => {
    const p = parseValue(mode, text);
    expect(p).not.toBeNull();
    expect(formatValue(mode, p!)).toBe(text);
  });

  it.each<[PickerMode, string]>([
    ['date', '2026-02-30'],
    ['date', '26-12-01'],
    ['time', '24:00'],
    ['time', '9:05'],
    ['month', '2026-13'],
    ['month', '2026-1'],
  ])('%s refuses %s', (mode, text) => {
    expect(parseValue(mode, text)).toBeNull();
  });
});

function Modes({ mode, initial = '' }: { mode: PickerMode; initial?: string }) {
  const [v, setV] = useState(initial);
  return <DateTimePicker label="Pick" lang="en" mode={mode} value={v} onChange={(e) => setV(e.target.value)} data-testid="p" />;
}

describe('DateTimePicker modes', () => {
  it.each<[PickerMode, string, string]>([
    ['time', '09:05', '[data-hour="9"]'],
    ['month', '2026-12', '[data-month="12"]'],
    ['date', '2026-12-01', '[data-day="1"]'],
  ])('%s: opening puts the keyboard on the chosen value and Escape closes', (mode, value, at) => {
    render(<Modes mode={mode} initial={value} />);
    fireEvent.click(screen.getByTestId('p'));
    expect(document.activeElement?.matches(at)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('dt-done')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('p'));
  });

  it('date mode: a day closes the panel and stores YYYY-MM-DD', () => {
    render(<Modes mode="date" />);
    setPicker('p', '2027-03-14');
    expect(screen.getByTestId('p').getAttribute('data-value')).toBe('2027-03-14');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('p').textContent).toMatch(/Mar 14, 2027/);
    expect(document.querySelector('input[type="date"]')).toBeNull();
  });

  it('time mode: hour and minute, then Done, stores HH:mm and shows 24-hour time', () => {
    render(<Modes mode="time" />);
    setPicker('p', '18:45');
    expect(screen.getByTestId('p').getAttribute('data-value')).toBe('18:45');
    expect(screen.getByTestId('p').textContent).toBe('18:45');
  });

  it('month mode: pick a year, then a month; stores YYYY-MM', () => {
    render(<Modes mode="month" initial="2026-12" />);
    expect(screen.getByTestId('p').textContent).toMatch(/2026/);
    setPicker('p', '2028-02');
    expect(screen.getByTestId('p').getAttribute('data-value')).toBe('2028-02');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('FileField', () => {
  it('shows its own button text and the chosen file name, and reports the file', () => {
    const onFile = vi.fn();
    render(<FileField label="Upload" lang="en" accept=".xlsx" onFile={onFile} data-testid="f" />);
    expect(screen.getByText('No file chosen')).toBeTruthy();
    const file = new File(['x'], 'roster.xlsx');
    fireEvent.change(screen.getByTestId('f'), { target: { files: [file] } });
    expect(onFile).toHaveBeenLastCalledWith(file);
    expect(screen.getByText('roster.xlsx')).toBeTruthy();
    expect(screen.getByTestId('f').getAttribute('accept')).toBe('.xlsx');
    expect(screen.getByLabelText('Upload')).toBe(screen.getByTestId('f'));
  });

  it('clearAfterPick empties the native input and shows no name again', () => {
    const onFile = vi.fn();
    render(<FileField label="Import" lang="en" clearAfterPick onFile={onFile} data-testid="f" />);
    const input = screen.getByTestId('f') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.xlsx')] } });
    expect(onFile).toHaveBeenCalledTimes(1);
    expect(screen.getByText('No file chosen')).toBeTruthy();
  });
});
