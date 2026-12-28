const MAX_KEYS = 10_000;

/** Counts what an address does in a period of time, in memory only. */
export function createRateLimit(max: number, windowMs: number) {
  const counts = new Map<string, { since: number; count: number }>();
  return {
    /** Counts one more, or returns false if there were too many. */
    take(key: string, now = Date.now()): boolean {
      const known = counts.get(key);
      if (known && now - known.since < windowMs) {
        if (known.count >= max) return false;
        known.count += 1;
        return true;
      }
      counts.delete(key);
      // The oldest ones come first, so they are over the soonest
      while (counts.size >= MAX_KEYS) counts.delete(counts.keys().next().value!);
      counts.set(key, { since: now, count: 1 });
      return true;
    },
    clear: () => counts.clear(),
  };
}
