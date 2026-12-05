// Preserve failed writes (including attachment blobs) so the next retry drains
// the same snapshots in order. Errors reach awaited actions and the status UI.
export function createWriteQueue(onStatus) {
  const entries = [];
  let running;
  let revision = 0;

  function flush() {
    if (running) return running;
    if (!entries.length) return Promise.resolve();
    onStatus('writing');
    running = Promise.resolve().then(async () => {
      try {
        while (entries.length) {
          const entry = entries[0];
          const value = await entry.work();
          entries.shift();
          entry.resolve(value);
        }
        onStatus('saved');
      } catch (error) {
        for (const entry of entries) entry.reject(error);
        onStatus('failed', error);
        throw error;
      } finally {
        running = undefined;
      }
    });
    return running;
  }

  function add(work) {
    revision++;
    const result = new Promise((resolve, reject) => entries.push({ work, resolve, reject }));
    result.catch(() => {}); // Editor changes save in the background.
    flush().catch(() => {});
    return result;
  }
  return { add, flush, get revision() { return revision; } };
}
