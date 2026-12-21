// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AdminClient, AttZone } from '../client';
import { AdminCtx } from '../ui';
import { clampRadius, coordText, locate, RADIUS_MAX, RADIUS_MIN, radiusToSlider, readPoint, searchGate, searchPlaces, sliderToRadius, SLIDER_STEPS } from './geo';
import type { ZoneMapProps } from './ZoneMap';
import { ZoneDialog, Zones } from './Zones';

// Leaflet needs a real layout; the dialog's logic is tested against a stand-in map that reports what it was given
// and lets the test "drop the pin".
vi.mock('./ZoneMap', () => ({
  default: (p: ZoneMapProps) =>
    p.mode === 'edit' ? (
      <div data-testid="map-edit" data-point={p.point ? `${p.point.lat},${p.point.lng}` : ''} data-radius={p.radiusM}>
        <span role="presentation" data-testid="map-drop" onClick={() => p.onPick({ lat: 41.2995123456, lng: 69.2401987654 })} />
      </div>
    ) : (
      <div data-testid="map-view" data-count={p.zones.length}>
        {p.zones.map((z) => <span key={z.id} role="presentation" data-testid={`map-zone-${z.id}`} onClick={() => p.onSelect?.(z.id)} />)}
      </div>
    ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

const HQ: AttZone = { id: 'z1', name: 'HQ', lat: 41.3, lng: 69.2, radiusM: 150 };

function renderWith(ui: React.ReactNode, over: Record<string, unknown> = {}) {
  const attendance = {
    listZones: vi.fn(async () => ({ items: [HQ] })),
    createZone: vi.fn(async (z: object) => ({ id: 'z2', ...z })),
    updateZone: vi.fn(async (id: string, z: object) => ({ id, ...z })),
    deleteZone: vi.fn(async () => ({ ok: true })),
    ...over,
  };
  const client = { attendance } as unknown as AdminClient;
  // StrictMode as in main.tsx: effects run, clean up and run again, which once left the dialog thinking it was unmounted.
  render(<StrictMode><AdminCtx.Provider value={{ client, lang: 'en', report: () => 'errGeneric', me: undefined } as never}>{ui}</AdminCtx.Provider></StrictMode>);
  return attendance;
}

function fakeGeo(result: { coords: { latitude: number; longitude: number; accuracy: number } } | { code: number }) {
  const getCurrentPosition = vi.fn((ok: PositionCallback, fail?: PositionErrorCallback | null, _opts?: PositionOptions) => {
    if ('coords' in result) ok(result as unknown as GeolocationPosition);
    else fail?.(result as unknown as GeolocationPositionError);
  });
  return { getCurrentPosition } as unknown as Geolocation & { getCurrentPosition: typeof getCurrentPosition };
}

describe('radius bounds and slider scale', () => {
  it('clamps to the API bounds as whole metres', () => {
    expect(clampRadius(5)).toBe(RADIUS_MIN);
    expect(clampRadius(99999)).toBe(RADIUS_MAX);
    expect(clampRadius(120.6)).toBe(121);
    expect(clampRadius(NaN)).toBe(RADIUS_MIN);
  });
  it('the slider ends are exactly 20 m and 5000 m and every position stays inside', () => {
    expect(sliderToRadius(0)).toBe(20);
    expect(sliderToRadius(SLIDER_STEPS)).toBe(5000);
    expect(sliderToRadius(-10)).toBe(20);
    expect(sliderToRadius(SLIDER_STEPS + 10)).toBe(5000);
    for (let p = 0; p <= SLIDER_STEPS; p += 37) {
      const r = sliderToRadius(p);
      expect(r).toBeGreaterThanOrEqual(20);
      expect(r).toBeLessThanOrEqual(5000);
    }
  });
  it('is logarithmic: the middle of the slider is a few hundred metres, and positions round-trip', () => {
    expect(sliderToRadius(SLIDER_STEPS / 2)).toBe(320);
    for (const r of [20, 50, 100, 150, 500, 1000, 5000]) expect(Math.abs(sliderToRadius(radiusToSlider(r)) - r) / r).toBeLessThan(0.05);
  });
  it('reads coordinates only when both are numbers in range', () => {
    expect(readPoint('41.3', '69.2')).toEqual({ lat: 41.3, lng: 69.2 });
    expect(readPoint('', '69.2')).toBeNull();
    expect(readPoint('91', '69.2')).toBeNull();
    expect(readPoint('x', '1')).toBeNull();
    expect(coordText(41.2995123456)).toBe('41.299512');
  });
});

describe('geolocation and address search helpers', () => {
  it('reports a denied permission, an unavailable position and a missing API', async () => {
    expect(await locate(fakeGeo({ code: 1 }))).toEqual({ ok: false, reason: 'denied' });
    expect(await locate(fakeGeo({ code: 3 }))).toEqual({ ok: false, reason: 'unavailable' });
    expect(await locate(undefined)).toEqual({ ok: false, reason: 'unsupported' });
  });
  it('asks for one fresh high-accuracy reading', async () => {
    const g = fakeGeo({ coords: { latitude: 41.1, longitude: 69.1, accuracy: 12.4 } });
    expect(await locate(g)).toEqual({ ok: true, point: { lat: 41.1, lng: 69.1 }, accuracyM: 12 });
    expect(g.getCurrentPosition.mock.calls[0]![2]).toMatchObject({ enableHighAccuracy: true, maximumAge: 0 });
  });
  it('searches Nominatim with the language, a small limit and the origin as referrer', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify([{ lat: '41.31', lon: '69.28', display_name: 'Amir Temur, Toshkent' }, { lat: 'x', lon: '1', display_name: 'bad' }])));
    const r = await searchPlaces('  Amir Temur 1 ', 'uz', f as unknown as typeof fetch);
    expect(r).toEqual([{ lat: 41.31, lng: 69.28, label: 'Amir Temur, Toshkent' }]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=Amir%20Temur%201&accept-language=uz');
    expect(init.referrerPolicy).toBe('strict-origin-when-cross-origin');
    expect(init.credentials).toBe('omit');
  });
  it('keeps one second between searches', () => {
    expect(searchGate(1000, 1200)).toBe(800);
    expect(searchGate(1000, 2500)).toBe(0);
  });
});

describe('zone dialog', () => {
  it('a new zone: the dropped pin fills the coordinates, the slider sets the radius, and those values are saved', async () => {
    const onSaved = vi.fn();
    const a = renderWith(<ZoneDialog zone={null} onClose={() => {}} onSaved={onSaved} />);
    const map = await screen.findByTestId('map-edit');
    expect(map.dataset['point']).toBe('');
    expect(map.dataset['radius']).toBe('100');
    fireEvent.change(screen.getByTestId('att-zone-name'), { target: { value: 'Annex' } });
    fireEvent.click(screen.getByTestId('map-drop'));
    expect((screen.getByTestId('att-zone-lat') as HTMLInputElement).value).toBe('41.299512');
    expect((screen.getByTestId('att-zone-lng') as HTMLInputElement).value).toBe('69.240199');
    expect(screen.getByTestId('map-edit').dataset['point']).toBe('41.299512,69.240199');
    fireEvent.change(screen.getByTestId('att-zone-radius-slider'), { target: { value: String(SLIDER_STEPS) } });
    expect((screen.getByTestId('att-zone-radius') as HTMLInputElement).value).toBe('5000');
    expect(screen.getByTestId('map-edit').dataset['radius']).toBe('5000');
    fireEvent.submit(screen.getByTestId('att-zone-save').closest('form')!);
    await waitFor(() => expect(a.createZone).toHaveBeenCalledWith({ name: 'Annex', lat: 41.299512, lng: 69.240199, radiusM: 5000 }));
    expect(onSaved).toHaveBeenCalled();
  });

  it('a radius outside 20…5000 is flagged, drawn clamped, refused on save and snapped back on leaving the field', async () => {
    const a = renderWith(<ZoneDialog zone={HQ} onClose={() => {}} onSaved={() => {}} />);
    const r = (await screen.findByTestId('att-zone-radius')) as HTMLInputElement;
    fireEvent.change(r, { target: { value: '9000' } });
    expect(screen.getByTestId('map-edit').dataset['radius']).toBe('5000');
    expect(r.getAttribute('aria-invalid')).toBe('true');
    fireEvent.submit(screen.getByTestId('att-zone-save').closest('form')!);
    expect((await screen.findByText(/radius 20…5000/)).textContent).toBeTruthy();
    expect(a.updateZone).not.toHaveBeenCalled();
    fireEvent.change(r, { target: { value: '10' } });
    fireEvent.blur(r);
    expect(r.value).toBe('20');
    fireEvent.submit(screen.getByTestId('att-zone-save').closest('form')!);
    await waitFor(() => expect(a.updateZone).toHaveBeenCalledWith('z1', { name: 'HQ', lat: 41.3, lng: 69.2, radiusM: 20 }));
  });

  it('"My current location" moves the point and shows the accuracy, warning when it is wider than the radius', async () => {
    vi.stubGlobal('navigator', { ...navigator, geolocation: fakeGeo({ coords: { latitude: 41.35, longitude: 69.33, accuracy: 240 } }) });
    renderWith(<ZoneDialog zone={HQ} onClose={() => {}} onSaved={() => {}} />);
    await act(async () => fireEvent.click(await screen.findByTestId('att-zone-locate')));
    expect((screen.getByTestId('att-zone-lat') as HTMLInputElement).value).toBe('41.35');
    expect((screen.getByTestId('att-zone-lng') as HTMLInputElement).value).toBe('69.33');
    const status = screen.getByTestId('att-zone-locate-status').textContent!;
    expect(status).toContain('±240 m');
    expect(status).toContain('less precise than the radius');
  });

  it('a denied location permission says so and leaves the point alone', async () => {
    vi.stubGlobal('navigator', { ...navigator, geolocation: fakeGeo({ code: 1 }) });
    renderWith(<ZoneDialog zone={HQ} onClose={() => {}} onSaved={() => {}} />);
    await act(async () => fireEvent.click(await screen.findByTestId('att-zone-locate')));
    expect(screen.getByRole('alert').textContent).toContain('Location access was denied');
    expect((screen.getByTestId('att-zone-lat') as HTMLInputElement).value).toBe('41.3');
  });

  it('address search runs on demand and a result sets the point', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify([{ lat: '41.311', lon: '69.279', display_name: 'Amir Temur xiyoboni' }])));
    vi.stubGlobal('fetch', f);
    renderWith(<ZoneDialog zone={null} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.change(await screen.findByTestId('att-zone-search'), { target: { value: 'Amir Temur' } });
    expect(f).not.toHaveBeenCalled(); // no search-as-you-type (Nominatim policy)
    fireEvent.click(screen.getByTestId('att-zone-search-go'));
    fireEvent.click(await screen.findByRole('button', { name: 'Amir Temur xiyoboni' }));
    expect(f).toHaveBeenCalledTimes(1);
    expect((screen.getByTestId('att-zone-lat') as HTMLInputElement).value).toBe('41.311');
    expect((screen.getByTestId('att-zone-lng') as HTMLInputElement).value).toBe('69.279');
  });
});

describe('zones list', () => {
  it('shows every zone on the overview map, and a zone on the map opens its editor', async () => {
    renderWith(<Zones />);
    const map = await screen.findByTestId('map-view');
    expect(map.dataset['count']).toBe('1');
    fireEvent.click(screen.getByTestId('map-zone-z1'));
    expect((await screen.findByTestId('att-zone-name') as HTMLInputElement).value).toBe('HQ');
    expect(screen.queryByTestId('map-view')).toBeNull();
  });
});
