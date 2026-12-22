/**
 * One at a time, by name. The popup, side panel and every dashboard tab run
 * separately but share the same storage, so where the browser offers locks that
 * work across all of them, use those. Elsewhere it's one at a time in this page.
 */
const queues = new Map<string, Promise<unknown>>();

export async function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return (await navigator.locks.request(name, task)) as T;
  }
  const result = (queues.get(name) ?? Promise.resolve()).then(task);
  const settled = result.catch(() => {});
  queues.set(name, settled);
  void settled.then(() => queues.get(name) === settled && queues.delete(name));
  return result;
}
