import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { freshToken } from '../auth';
import { FRESH } from '../data/freshness';
import { ApiError } from '../http';
import { t, type Key, type Lang } from '../i18n';
import { setActiveOrg } from '../platform/org';
import { ActionBar, Alert, Button } from '../ui';

const KEY = ['my-invitations'];

/** Organisations that ask this account to join (owner request 2026-12-25): nobody is added to one without their own yes. */
export default function MyInvitations({ lang }: { lang: Lang }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: async () => (await api.myInvitations(await freshToken())).items, ...FRESH.quiet, retry: false });
  const [busy, setBusy] = useState<string | null>(null);
  const [declining, setDeclining] = useState<string | null>(null);
  const [err, setErr] = useState<Key | null>(null);
  const answer = async (id: string, what: 'accept' | 'decline') => {
    setBusy(`${what}:${id}`);
    setErr(null);
    try {
      const r = await api.answerInvitation(await freshToken(), id, what);
      if (r.orgSlug) {
        setActiveOrg(r.orgSlug); // the new organisation opens at once, on a fresh page
        location.assign('/');
        return;
      }
      setDeclining(null);
      await qc.invalidateQueries({ queryKey: KEY });
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      setErr(code === 'seat_limit' ? 'lnJoErrSeat' : code === 'email_not_verified' ? 'lnJoNotVerified' : e instanceof ApiError && e.status === 404 ? 'inGone' : 'errGeneric');
      if (e instanceof ApiError && e.status === 404) void qc.invalidateQueries({ queryKey: KEY });
    }
    setBusy(null);
  };
  if (!q.data?.length && !err) return null;
  return (
    <div className="sh-invites" data-testid="my-invitations">
      {err ? <Alert tone="danger">{t(lang, err)}</Alert> : null}
      {q.data?.map((i) => (
        <Alert key={i.id} tone="info" title={t(lang, 'inTitle').replace('{org}', i.orgName)}>
          <p>{t(lang, declining === i.id ? 'inDeclineAsk' : i.needsEmail ? 'lnJoNotVerified' : 'inLead')}</p>
          <ActionBar align="start">
            {declining === i.id ? (
              <>
                <Button variant="danger" loading={busy === `decline:${i.id}`} onClick={() => void answer(i.id, 'decline')} data-testid="inv-decline-yes">{t(lang, 'lnJoDecline')}</Button>
                <Button onClick={() => setDeclining(null)}>{t(lang, 'cancel')}</Button>
              </>
            ) : (
              <>
                {i.needsEmail ? null : <Button variant="primary" loading={busy === `accept:${i.id}`} onClick={() => void answer(i.id, 'accept')} data-testid="inv-accept">{t(lang, 'lnJoAccept')}</Button>}
                <Button disabled={busy !== null} onClick={() => setDeclining(i.id)} data-testid="inv-decline">{t(lang, 'lnJoDecline')}</Button>
              </>
            )}
          </ActionBar>
        </Alert>
      ))}
    </div>
  );
}
