import { describe, expect, it, vi } from "vitest";
import { createVersionedCache } from "../versioned-cache";

function setup() {
  const db = { value: "a", version: 1 as number | null, down: false };
  let t = 0;
  const load = vi.fn(async () => {
    if (db.down) throw new Error("down");
    return { value: db.value, version: db.version };
  });
  const readVersion = vi.fn(async () => {
    if (db.down) throw new Error("down");
    return db.version;
  });
  const cache = createVersionedCache({ load, readVersion, ttlMs: 60, retryMs: 10, now: () => t });
  return { db, load, readVersion, cache, tick: (ms: number) => (t += ms) };
}

describe("createVersionedCache", () => {
  it("shares one load between requests that arrive together, then serves the copy", async () => {
    const s = setup();
    await Promise.all(Array.from({ length: 50 }, () => s.cache.get()));
    await s.cache.get();
    expect(s.load).toHaveBeenCalledTimes(1);
    expect(s.readVersion).not.toHaveBeenCalled();
  });

  it("only checks the version after the time limit when nothing changed", async () => {
    const s = setup();
    await s.cache.get();
    s.tick(60);
    expect(await s.cache.get()).toBe("a");
    await s.cache.get();
    expect(s.load).toHaveBeenCalledTimes(1);
    expect(s.readVersion).toHaveBeenCalledTimes(1);
  });

  it("shows a change made elsewhere once the time limit passes", async () => {
    const s = setup();
    await s.cache.get();
    Object.assign(s.db, { value: "b", version: 2 });
    s.tick(59);
    expect(await s.cache.get()).toBe("a");
    s.tick(1);
    expect(await s.cache.get()).toBe("b");
  });

  it("shows a change at once after expire()", async () => {
    const s = setup();
    await s.cache.get();
    Object.assign(s.db, { value: "b", version: 2 });
    s.cache.expire();
    expect(await s.cache.get()).toBe("b");
  });

  it("does not keep a load that started before a save", async () => {
    const s = setup();
    let release!: () => void;
    s.load.mockImplementationOnce(async () => {
      await new Promise<void>((r) => (release = r));
      return { value: "a", version: 1 };
    });
    const old = s.cache.get();
    Object.assign(s.db, { value: "b", version: 2 });
    s.cache.expire();
    const fresh = s.cache.get();
    release();
    expect(await old).toBe("a");
    expect(await fresh).toBe("b");
    expect(await s.cache.get()).toBe("b");
  });

  it("keeps serving the last copy while the database is down, then recovers", async () => {
    const s = setup();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await s.cache.get();
    s.db.down = true;
    s.tick(60);
    expect(await s.cache.get()).toBe("a");
    Object.assign(s.db, { down: false, value: "b", version: 2 });
    s.tick(10);
    expect(await s.cache.get()).toBe("b");
    log.mockRestore();
  });

  it("fails when there is no copy yet, and tries again next time", async () => {
    const s = setup();
    s.db.down = true;
    await expect(s.cache.get()).rejects.toThrow("down");
    s.db.down = false;
    expect(await s.cache.get()).toBe("a");
  });
});
