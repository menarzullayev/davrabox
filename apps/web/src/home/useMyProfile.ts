import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { api, type Profile } from '../api';
import { freshToken } from '../auth';
import { FRESH } from '../data/freshness';
import { setDisplay } from '../profile/display';
import { profileApiFor, type ProfileApi } from '../profile/profileApi';

/**
 * The signed-in person's profile for the header's picture and the display choices, kept under the key the admin panel's header
 * reads (App.tsx): asked once for all pages, and a change made on the profile page shows on every one of them at once.
 */
export function useMyProfile(scope: string, enabled: boolean): { avatarUrl: string | null; onAvatarChange: (url: string | null) => void; profileApi: ProfileApi } {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['photo', scope], queryFn: async () => api.profile(await freshToken()), enabled, ...FRESH.quiet, retry: false }).data;
  useEffect(() => {
    if (me) setDisplay({ timeZone: me.timeZone, dateFormat: me.dateFormat, timeFormat: me.timeFormat });
  }, [me]);
  return {
    avatarUrl: me?.avatarUrl ?? null,
    ...useMemo(() => {
      const keep = (p: Profile) => {
        qc.setQueryData(['photo', scope], p);
        return p;
      };
      const server = profileApiFor(freshToken);
      return {
        profileApi: { ...server, profile: async () => keep(await server.profile()), save: async (v) => keep(await server.save(v)) } satisfies ProfileApi as ProfileApi,
        onAvatarChange: (avatarUrl: string | null) => void qc.setQueryData<Profile>(['photo', scope], (p) => p && { ...p, avatarUrl }),
      };
    }, [qc, scope]),
  };
}
