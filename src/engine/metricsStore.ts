/** Latest measured latencies, shared with the settings drawer. */
import { useSyncExternalStore } from 'react';
import type { Metrics } from './useSession';

let current: Metrics = {};
const subs = new Set<() => void>();
export const setMetricsStore = (m: Metrics) => { current = m; subs.forEach((f) => f()); };
export const useMetricsStore = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current);
