/**
 * Keeps one loaded copy of a versioned document in this server's memory.
 *
 * - Within `ttlMs` the copy is served without touching the database.
 * - After that only the version number is read; the whole document is loaded
 *   again only when the version really changed.
 * - Requests that arrive together share one load.
 * - If the database is briefly unreachable, the last good copy keeps the
 *   storefront up and the check is retried after `retryMs`.
 */
export function createVersionedCache<T>(opts: {
  load: () => Promise<{ value: T; version: number | null }>;
  readVersion: () => Promise<number | null>;
  ttlMs: number;
  retryMs: number;
  now?: () => number;
}) {
  const now = opts.now ?? Date.now;
  let copy: { value: T; version: number | null; freshUntil: number } | null = null;
  let pending: Promise<T> | null = null;
  // Goes up on every expire(), so a load that started before a save never counts as fresh.
  let generation = 0;

  async function refresh(startedAt: number): Promise<T> {
    const previous = copy;
    const keep = (value: T, version: number | null, ms: number) => {
      if (generation === startedAt) copy = { value, version, freshUntil: now() + ms };
      return value;
    };
    try {
      if (previous && previous.version !== null && (await opts.readVersion()) === previous.version) {
        return keep(previous.value, previous.version, opts.ttlMs);
      }
      const next = await opts.load();
      return keep(next.value, next.version, opts.ttlMs);
    } catch (e) {
      if (!previous) throw e;
      console.error("storefront cache: refresh failed, serving the last copy", e);
      return keep(previous.value, previous.version, opts.retryMs);
    }
  }

  return {
    get(): Promise<T> {
      if (copy && now() < copy.freshUntil) return Promise.resolve(copy.value);
      if (pending) return pending;
      const run: Promise<T> = refresh(generation).finally(() => {
        if (pending === run) pending = null;
      });
      pending = run;
      return run;
    },
    /** Call after a save: the next read checks the database again. */
    expire() {
      generation++;
      pending = null;
      if (copy) copy = { ...copy, freshUntil: 0 };
    },
  };
}
