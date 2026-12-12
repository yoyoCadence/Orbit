/**
 * Web Locks as the spec has them, for one window (jsdom has none): requests
 * per name granted in order, shared ones together; a waiting one aborted by
 * its signal. Installed on `window.navigator`; the pages of a test (copies of
 * storage.js) share it, as a browser's pages do. Returns what is held and
 * how many wait, by name. BUG-243, BUG-253.
 */
export function installLocks() {
  const names = new Map();
  const state = name => {
    if (!names.has(name)) names.set(name, { held: [], waiting: [] });
    return names.get(name);
  };
  const pump = name => {
    const lock = state(name);
    while (lock.waiting.length) {
      const next = lock.waiting[0];
      const free = next.mode === 'shared' ? lock.held.every(mode => mode === 'shared') : !lock.held.length;
      if (!free) return;
      lock.waiting.shift();
      next.grant();
    }
  };
  const locks = {
    request(name, options, callback) {
      if (typeof options === 'function') [callback, options] = [options, {}];
      const mode = options.mode ?? 'exclusive';
      const lock = state(name);
      return new Promise((resolve, reject) => {
        if (options.signal?.aborted) {
          reject(new window.DOMException('The request was aborted.', 'AbortError'));
          return;
        }
        const entry = { mode };
        const abort = () => {
          const at = lock.waiting.indexOf(entry);
          if (at < 0) return;
          lock.waiting.splice(at, 1);
          reject(new window.DOMException('The request was aborted.', 'AbortError'));
          pump(name);
        };
        options.signal?.addEventListener('abort', abort, { once: true });
        entry.grant = () => {
          options.signal?.removeEventListener('abort', abort);
          lock.held.push(mode);
          const release = () => {
            lock.held.splice(lock.held.indexOf(mode), 1);
            pump(name);
          };
          Promise.resolve()
            .then(() => callback({ name, mode }))
            .then(value => { release(); resolve(value); }, error => { release(); reject(error); });
        };
        lock.waiting.push(entry);
        pump(name);
      });
    },
  };
  Object.defineProperty(window.navigator, 'locks', { value: locks, configurable: true });
  return { held: name => [...state(name).held], waiting: name => state(name).waiting.length };
}
