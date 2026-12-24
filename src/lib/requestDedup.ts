/**
 * FIX-014 — Origin-level request deduplication for identical in-flight public GETs.
 *
 * When a burst of identical requests arrives while the first is still querying the
 * database, the duplicates coalesce onto the in-flight work instead of issuing N
 * parallel queries. Once the request completes, later requests run independently —
 * only concurrent duplicates are coalesced, so sequential reads always observe fresh
 * data (required by the reconciliation contract: a completed response is the source of
 * truth, and nothing is ever replayed from a stale cache).
 *
 * The CDN already deduplicates at the edge via `s-maxage`; this is the origin-side
 * backstop that protects the database from stampedes at cache expiry.
 */

const MAX_TRACKED = 5_000;

type Entry = {
  promise: Promise<unknown>;
  waiters: number;
};

const inFlight = new Map<string, Entry>();

function evictIdleEntries() {
  // Bound memory for very high-cardinality origins: evict settled entries if map grows large.
  if (inFlight.size >= MAX_TRACKED) {
    for (const [k, entry] of inFlight) if (entry.waiters === 0) inFlight.delete(k);
  }
}

export function withRequestDedup<T>(key: string, work: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) {
    existing.waiters += 1;
    return existing.promise as Promise<T>;
  }
  evictIdleEntries();
  const entry: Entry = { waiters: 1, promise: work() };
  inFlight.set(key, entry);
  // Use two-arg .then so rejections do not spawn an unhandled derived promise.
  const cleanup = () => {
    entry.waiters = 0;
    if (inFlight.get(key) === entry) inFlight.delete(key);
  };
  entry.promise.then(cleanup, cleanup);
  return entry.promise as Promise<T>;
}

/** Test/ops introspection: number of keys currently coalesced. */
export function inFlightDedupCount(): number {
  return inFlight.size;
}
