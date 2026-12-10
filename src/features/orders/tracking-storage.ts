const prefix = "dejavu.delivery.tracking.v1.";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const limit = 10;
const memory = new Map<string, number>();
const changeEvent = "dejavu:tracking-changed";

export interface SavedOrder {
  ref: string;
  savedAt: number;
}

function validTime(savedAt: number) {
  return Number.isSafeInteger(savedAt) && savedAt > 0 && savedAt <= 8640000000000000;
}

function savedOrders(store: Storage): SavedOrder[] {
  const orders: SavedOrder[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (!key?.startsWith(prefix)) continue;
    const ref = key.slice(prefix.length);
    const savedAt = Number(store.getItem(key));
    if (uuid.test(ref) && validTime(savedAt)) {
      orders.push({ ref, savedAt });
    }
  }
  return orders.sort((a, b) => b.savedAt - a.savedAt || a.ref.localeCompare(b.ref));
}

export function listSavedOrders(): SavedOrder[] {
  const entries = new Map(memory);
  try {
    for (const { ref, savedAt } of savedOrders(window.localStorage)) entries.set(ref, savedAt);
  } catch {
    // When storage is blocked, orders can still be followed in the current page session.
  }
  return Array.from(entries, ([ref, savedAt]) => ({ ref, savedAt }))
    .sort((a, b) => b.savedAt - a.savedAt || a.ref.localeCompare(b.ref))
    .slice(0, limit);
}

export function rememberOrder(ref: string) {
  if (typeof window === "undefined" || !uuid.test(ref)) return;
  const now = Date.now();
  try {
    const store = window.localStorage;
    // A key per order lets checkouts in different tabs save independently.
    const existing = Number(store.getItem(prefix + ref));
    if (validTime(existing)) return;
    store.setItem(prefix + ref, String(now));
    memory.delete(ref);
    for (const older of savedOrders(store).slice(limit)) store.removeItem(prefix + older.ref);
  } catch {
    if (memory.has(ref)) return;
    memory.set(ref, now);
    if (memory.size > limit) memory.delete(memory.keys().next().value!);
  }
  window.dispatchEvent(new Event(changeEvent));
}

export function watchSavedOrders(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(prefix)) onChange();
  };
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onChange);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", onChange);
  };
}
