import { useQuery } from '@tanstack/react-query';
import { FRESH } from '../data/freshness';
import type { HrAccess, HrClient } from './hrApi';

/** How many attendance requests and shift swaps wait for this person's decision (managers and administrators; nobody else asks). */
export function usePendingRequests(client: HrClient, access: HrAccess | undefined, scope: string, managed?: string): number | undefined {
  const lead = Boolean(access && (access.isManager || access.isAdmin));
  return useQuery({ queryKey: ['hr-pending', scope, managed ?? ''], queryFn: async () => (await Promise.all([client.requests('pending'), client.swaps()])).flatMap((r) => r.items as Array<{ canDecide: boolean }>).filter((r) => r.canDecide).length, enabled: lead, ...FRESH.quiet, retry: false }).data;
}
