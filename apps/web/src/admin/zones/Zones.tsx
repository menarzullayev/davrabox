// Attendance → Zones tab: the office zones list (with a map of all zones) and the add/edit dialog with a map picker.
// The map itself (Leaflet + OpenStreetMap tiles) is a lazy chunk: see ZoneMap.tsx.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { EmptyState, ActionBar, Button, IconPlus, TextField, IconTrash } from '../../ui';
import { RowMenu } from '../../attendance/RowMenu';
import { ApiError } from '../../http';
import { Panel } from '../../attendance/Board';
import type { AttZone } from '../client';
import { ErrorBox, Modal, TableWrap, useAdmin, useAskDelete } from '../ui';
import { clampRadius, coordText, locate, RADIUS_MAX, RADIUS_MIN, radiusToSlider, readPoint, searchGate, searchPlaces, sliderToRadius, SLIDER_STEPS, type LocateResult, type Place, type Point } from './geo';
import './zones.css';

const ZoneMap = lazy(() => import('./ZoneMap'));

export function zoneInputError(z: { lat: number; lng: number; radiusM: number }): boolean {
  return !(Number.isFinite(z.lat) && Number.isFinite(z.lng) && z.lat >= -90 && z.lat <= 90 && z.lng >= -180 && z.lng <= 180 && Number.isInteger(z.radiusM) && z.radiusM >= RADIUS_MIN && z.radiusM <= RADIUS_MAX);
}

function MapSlot({ children }: { children: React.ReactNode }) {
  const { lang } = useAdmin();
  return <Suspense fallback={<div className="zm-map zm-map--edit" aria-busy="true"><p className="zm-note">{t(lang, 'attMapLoading')}</p></div>}>{children}</Suspense>;
}

type Locating = { kind: 'idle' } | { kind: 'busy' } | LocateResult;
type Search = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; places: Place[] } | { kind: 'fail' };

export function ZoneDialog({ zone, onClose, onSaved }: { zone: AttZone | null; onClose: () => void; onSaved: () => void }) {
  const { client, lang, report } = useAdmin();
  const [name, setName] = useState(zone?.name ?? '');
  const [lat, setLat] = useState(zone ? String(zone.lat) : '');
  const [lng, setLng] = useState(zone ? String(zone.lng) : '');
  const [radius, setRadius] = useState(zone ? String(zone.radiusM) : '100');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loc, setLoc] = useState<Locating>({ kind: 'idle' });
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<Search>({ kind: 'idle' });
  const lastSearch = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    // Set on mount too: StrictMode runs this effect's cleanup once before the real mount.
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const point = readPoint(lat, lng);
  const radiusM = clampRadius(Number(radius));
  const radiusOff = radius.trim() !== '' && Number(radius) !== radiusM;
  const pick = useCallback((p: Point) => {
    setLat(coordText(p.lat));
    setLng(coordText(p.lng));
  }, []);

  const useMyLocation = async () => {
    setLoc({ kind: 'busy' });
    const r = await locate();
    if (!alive.current) return;
    setLoc(r);
    if (r.ok) pick(r.point);
  };

  const runSearch = async () => {
    const q = query.trim();
    if (q.length < 3 || search.kind === 'busy') return;
    setSearch({ kind: 'busy' });
    const wait = searchGate(lastSearch.current, Date.now());
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSearch.current = Date.now();
    try {
      const places = await searchPlaces(q, lang);
      if (alive.current) setSearch({ kind: 'done', places });
    } catch {
      if (alive.current) setSearch({ kind: 'fail' });
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { name: name.trim(), lat: lat.trim() === '' ? NaN : Number(lat), lng: lng.trim() === '' ? NaN : Number(lng), radiusM: Number(radius) };
    if (!body.name || zoneInputError(body)) return setErr(t(lang, 'attZoneBad'));
    setBusy(true);
    try {
      await (zone ? client.attendance.updateZone(zone.id, body) : client.attendance.createZone(body));
      onSaved();
    } catch (x) {
      setErr(t(lang, report(x, { conflict: 'admErrConflict' })));
      setBusy(false);
    }
  };

  return (
    <Modal title={t(lang, zone ? 'attEdit' : 'attZoneAdd')} onClose={onClose} escape={!busy} wide>
      <form onSubmit={(e) => void submit(e)} className="form" noValidate>
        <TextField label={t(lang, 'attZoneName')} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="att-zone-name" />

        <ActionBar context="form" align="start" stack="none" className="zm-search">
          <TextField
            label={t(lang, 'attMapSearch')}
            value={query}
            maxLength={200}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void runSearch();
              }
            }}
            data-testid="att-zone-search"
          />
          <Button type="button" onClick={() => void runSearch()} loading={search.kind === 'busy'} disabled={query.trim().length < 3} data-testid="att-zone-search-go">{t(lang, 'attMapSearchGo')}</Button>
        </ActionBar>
        {search.kind === 'fail' && <p className="zm-note zm-note--warn" role="alert">{t(lang, 'attMapSearchFail')}</p>}
        {search.kind === 'done' && search.places.length === 0 && <p className="zm-note" role="status">{t(lang, 'attMapSearchNone')}</p>}
        {search.kind === 'done' && search.places.length > 0 && (
          <ul className="zm-results" data-testid="att-zone-results">
            {search.places.map((p) => (
              <li key={`${p.lat},${p.lng}`}>
                <Button type="button" size="sm" variant="ghost" onClick={() => { pick(p); setSearch({ kind: 'idle' }); }}>{p.label}</Button>
              </li>
            ))}
          </ul>
        )}

        <MapSlot>
          <ZoneMap mode="edit" label={t(lang, 'attMapLabel')} point={point} radiusM={radiusM} onPick={pick} />
        </MapSlot>
        <p className="zm-note">{t(lang, 'attMapHint')}</p>

        <ActionBar context="form" align="start" stack="wrap">
          <Button type="button" onClick={() => void useMyLocation()} loading={'kind' in loc && loc.kind === 'busy'} data-testid="att-zone-locate">{t(lang, 'attMapMyLocation')}</Button>
        </ActionBar>
        <div aria-live="polite" data-testid="att-zone-locate-status">
          {'ok' in loc && loc.ok && (
            <p className={loc.accuracyM > radiusM ? 'zm-note zm-note--warn' : 'zm-note'}>
              {t(lang, 'attMapAccuracy').replace('{m}', String(loc.accuracyM))}
              {loc.accuracyM > radiusM ? ` ${t(lang, 'attMapAccuracyWide')}` : ''}
            </p>
          )}
          {'ok' in loc && !loc.ok && (
            <p className="zm-note zm-note--warn" role="alert">
              {t(lang, loc.reason === 'denied' ? 'attMapDenied' : loc.reason === 'unsupported' ? 'attMapUnsupported' : 'attMapUnavailable')}
            </p>
          )}
        </div>

        <div className="zm-radius">
          <TextField
            label={t(lang, 'attRadiusSlider')}
            type="range"
            className="zm-range"
            min={0}
            max={SLIDER_STEPS}
            step={1}
            value={radiusToSlider(radiusM)}
            aria-valuetext={`${radiusM} m`}
            onChange={(e) => setRadius(String(sliderToRadius(Number(e.target.value))))}
            data-testid="att-zone-radius-slider"
          />
          <TextField
            label={t(lang, 'attRadius')}
            type="number"
            min={RADIUS_MIN}
            max={RADIUS_MAX}
            required
            value={radius}
            onChange={(e) => setRadius(e.target.value)}
            onBlur={() => setRadius(String(radiusM))}
            hint={t(lang, 'attRadiusRange')}
            error={radiusOff ? t(lang, 'attRadiusRange') : undefined}
            data-testid="att-zone-radius"
          />
        </div>
        <div className="zm-coords">
          <TextField label={t(lang, 'attLat')} type="number" step="any" min={-90} max={90} required value={lat} onChange={(e) => setLat(e.target.value)} data-testid="att-zone-lat" />
          <TextField label={t(lang, 'attLng')} type="number" step="any" min={-180} max={180} required value={lng} onChange={(e) => setLng(e.target.value)} data-testid="att-zone-lng" />
        </div>
        <ErrorBox text={err} />
        <ActionBar context="dialog">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy} data-testid="att-zone-save">{t(lang, 'attSave')}</Button>
        </ActionBar>
      </form>
    </Modal>
  );
}

export function Zones() {
  const { client, lang, report } = useAdmin();
  const [data, setData] = useState<AttZone[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData((await client.attendance.listZones()).items);
      setErr(null);
    } catch (e) {
      setErr(t(lang, report(e)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => void load(), [load]);
  const [editing, setEditing] = useState<AttZone | 'new' | null>(null);
  const [ask, askDialog] = useAskDelete();
  const del = async (z: AttZone) => {
    try {
      await client.attendance.deleteZone(z.id);
      await load();
    } catch (e) {
      setErr(t(lang, e instanceof ApiError && e.code === 'zone_has_kiosk' ? 'attZoneHasKiosk' : report(e)));
    }
  };
  return (
    <div className="adm-stack">
      <ErrorBox text={err} />
      <Panel title={t(lang, 'attZones')} count={data?.length} tools={<Button size="sm" variant="primary" icon={<IconPlus size={16} />} onClick={() => setEditing('new')} data-testid="att-zone-add">{t(lang, 'attZoneAdd')}</Button>}>
      {data?.length === 0 && <EmptyState compact title={t(lang, 'admNoItems')} />}
      {data && data.length > 0 && (
        <>
          {/* No map while the edit dialog is open: one Leaflet map at a time keeps a phone responsive. */}
          {!editing && (
            <div className="zm-zones-map">
              <MapSlot>
                <ZoneMap mode="view" label={t(lang, 'attZonesMapLabel')} zones={data} onSelect={(id) => setEditing(data.find((z) => z.id === id) ?? null)} />
              </MapSlot>
            </div>
          )}
          <TableWrap label={t(lang, 'admTableScroll')}>
            <table className="data board-table">
              <thead>
                <tr>
                  <th scope="col">{t(lang, 'attZoneName')}</th>
                  <th scope="col">{t(lang, 'attCoords')}</th>
                  <th scope="col">{t(lang, 'attRadius')}</th>
                  <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((z) => (
                  <tr key={z.id} data-testid="att-zone">
                    <th scope="row">{z.name}</th>
                    <td data-label={t(lang, 'attCoords')}>{z.lat}, {z.lng}</td>
                    <td data-label={t(lang, 'attRadius')}>{z.radiusM}</td>
                    <td className="board-acts board-acts--row">
                      <Button size="sm" onClick={() => setEditing(z)} aria-label={`${t(lang, 'attEdit')}: ${z.name}`}>{t(lang, 'attEdit')}</Button>
                      <RowMenu lang={lang} name={z.name} items={[{ id: 'delete', label: t(lang, 'attDelete'), icon: <IconTrash size={16} />, tone: 'danger', testId: 'att-zone-delete', onSelect: () => ask(z.name, () => del(z)) }]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </>
      )}
      </Panel>
      {editing && <ZoneDialog zone={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
      {askDialog}
    </div>
  );
}
