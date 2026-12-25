import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, type OnboardingView } from '../api';
import { keys } from '../data/freshness';
import { useLastKnown } from '../data/last-known';

type Patch = { devicesTested?: true; meetingJoined?: true; dismissed?: true };

/** The "Get started" checklist: optional (no card on failure) and reloaded whenever the tab returns (the verification link is usually clicked in another tab). */
export function useOnboarding(token: string, scope: string) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.onboarding(scope), queryFn: () => api.onboarding(token), enabled: Boolean(token), staleTime: 0, refetchInterval: false, retry: false });
  const m = useMutation({
    mutationFn: (patch: Patch) => api.setOnboarding(token, patch),
    onSuccess: (v) => qc.setQueryData(keys.onboarding(scope), v),
  });
  const mark = useCallback(
    (patch: Patch) => {
      if (token) m.mutate(patch);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, m.mutate],
  );
  const reload = useCallback(() => void qc.invalidateQueries({ queryKey: keys.onboarding(scope) }), [qc, scope]);
  // Until the answer comes the card stands as it was last time, so the list under it does not move.
  const last = useLastKnown<OnboardingView>('checklist', scope, q.data);
  const view: OnboardingView | null = q.data ?? (q.isPending ? last : null) ?? null;
  return { onboarding: view, mark, reload };
}
