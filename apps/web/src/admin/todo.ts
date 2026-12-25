import { freshToken } from '../auth';
import { createFilesClient } from '../attendance/filesApi';
import { FILE_FILTER, fileRows } from '../attendance/files-state';
import { createHrClient } from '../attendance/hrApi';
import { countPending } from '../attendance/usePendingRequests';
import { zoneToday } from '../attendance/useShowToday';

/** What waits for the administrator; null = that part could not be loaded (never shown as "nothing to do"). */
export interface Todo {
  requests: number | null;
  missing: number | null;
  expiring: number | null;
  /** The order letterhead has the organisation's name. */
  letterhead: boolean | null;
}

export async function loadTodo(): Promise<Todo> {
  const files = createFilesClient(freshToken);
  const [requests, rows, letterhead] = await Promise.all([
    countPending(createHrClient(freshToken)).catch(() => null),
    files.people().then((l) => fileRows(l.items.filter((p) => p.active), l.requiredDocs, zoneToday()), () => null),
    files.settings().then((s) => s.fullName.trim() !== '', () => null),
  ]);
  return { requests, missing: rows && rows.filter(FILE_FILTER.missing).length, expiring: rows && rows.filter(FILE_FILTER.expiring).length, letterhead };
}
