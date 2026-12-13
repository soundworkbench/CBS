// Each registration owns its cache. Invalidation detaches pending entries too:
// their continuations never insert a result into the new generation.
export function createReadCache<T>(capacity = 128) {
  type Entry = { result: Promise<T>; expires: number };
  const entries = new Map<string, Entry>();
  return {
    read(key: string, load: () => Promise<T>) {
      const now = Date.now();
      const current = entries.get(key);
      if (current && now < current.expires) return current.result;
      for (const [id, entry] of entries) {
        if (now >= entry.expires) entries.delete(id);
      }
      if (entries.size >= capacity) entries.delete(entries.keys().next().value!);
      const entry: Entry = { result: load(), expires: now + 30_000 };
      entries.set(key, entry);
      void entry.result.then(
        () => { entry.expires = Date.now() + 30_000; },
        () => { if (entries.get(key) === entry) entries.delete(key); },
      );
      return entry.result;
    },
    invalidate() { entries.clear(); },
  };
}
