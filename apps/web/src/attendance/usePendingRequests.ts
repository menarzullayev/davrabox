import { useQuery } from '@tanstack/react-query';
import { FRESH } from '../data/freshness';
import type { HrAccess, HrClient } from './hrApi';

/** The attendance requests and shift swaps this person may decide on. */
export const countPending = async (client: Pick<HrClient, 'requests' | 'swaps'>): Promise<number> =>
  (await Promise.all([client.requests('pending'), client.swaps()])).flatMap((r) => r.items as Array<{ canDecide: boolean }>).filter((r) => r.canDecide).length;

/** How many attendance requests and shift swaps wait for this person's decision (managers and administrators; nobody else asks). */
export function usePendingRequests(client: HrClient, access: HrAccess | undefined, scope: string, managed?: string): number | undefined {
  const lead = Boolean(access && (access.isManager || access.isAdmin));
  return useQuery({ queryKey: ['hr-pending', scope, managed ?? ''], queryFn: () => countPending(client), enabled: lead, ...FRESH.quiet, retry: false }).data;
}

/** The same calls, but a decided request or swap leaves the number beside "Approvals" at once (`refresh` loads it again). */
export function refreshingPending(client: HrClient, refresh: () => void): HrClient {
  return {
    ...client,
    decide: (...a) => client.decide(...a).finally(refresh),
    decideSwap: (...a) => client.decideSwap(...a).finally(refresh),
  };
}
