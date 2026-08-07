import { useSyncExternalStore } from 'react';
import { getFetchReports, subscribeFetchReports } from '@/lib/freshness';
import type { FetchReport } from '@/lib/freshness';

export function useFetchReports(): FetchReport[] {
  return useSyncExternalStore(subscribeFetchReports, getFetchReports, getFetchReports);
}
