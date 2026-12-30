/* Task 139: localStorage for suites that run in Node, where there is none. */

/** localStorage as a browser keeps it, in memory; `refuse` makes it throw
    the way a full or switched-off storage does */
export function memStorage() {
  const map = new Map<string, string>()
  const st = {
    refuse: false,
    getItem: (k: string) => {
      if (st.refuse) throw new DOMException('the storage is off', 'SecurityError')
      return map.get(k) ?? null
    },
    setItem: (k: string, v: string) => {
      if (st.refuse) throw new DOMException('the quota is full', 'QuotaExceededError')
      map.set(k, String(v))
    },
    removeItem: (k: string) => {
      if (st.refuse) throw new DOMException('the storage is off', 'SecurityError')
      map.delete(k)
    },
    dump: () => [...map.entries()].map(([k, v]) => `${k}=${v}`).join('\n'),
    map,
  }
  return st
}
