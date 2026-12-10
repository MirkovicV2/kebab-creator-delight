import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class BrowserStorage {
  private entries = new Map<string, string>();
  get length() { return this.entries.size; }
  key(index: number) { return Array.from(this.entries.keys())[index] ?? null; }
  getItem(key: string) { return this.entries.get(key) ?? null; }
  setItem(key: string, value: string) { this.entries.set(key, value); }
  removeItem(key: string) { this.entries.delete(key); }
}

let storage: BrowserStorage;
beforeEach(() => {
  vi.resetModules();
  storage = new BrowserStorage();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: storage }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("customer order links", () => {
  it("keeps checkouts from two tabs after reloading and deduplicates repeat visits", async () => {
    const first = randomUUID(), second = randomUUID();
    const firstTab = await import("@/features/orders/tracking-storage");
    vi.resetModules();
    const secondTab = await import("@/features/orders/tracking-storage");
    firstTab.rememberOrder(first);
    secondTab.rememberOrder(second);
    secondTab.rememberOrder(first);
    vi.resetModules();
    const reopened = await import("@/features/orders/tracking-storage");
    expect(reopened.listSavedOrders().map(order => order.ref).sort()).toEqual([first, second].sort());
  });

  it("retains the ten most recent references, in order", async () => {
    const { rememberOrder, listSavedOrders } = await import("@/features/orders/tracking-storage");
    const refs = Array.from({ length: 12 }, () => randomUUID());
    const clock = vi.spyOn(Date, "now");
    refs.forEach((ref, index) => {
      clock.mockReturnValue(1700000000000 + index);
      rememberOrder(ref);
    });
    expect(listSavedOrders().map(order => order.ref)).toEqual(refs.slice(-10).reverse());
    expect(storage.length).toBe(10);
  });

  it("ignores malformed references and damaged entries", async () => {
    const { rememberOrder, listSavedOrders } = await import("@/features/orders/tracking-storage");
    rememberOrder("../gestion");
    expect(storage.length).toBe(0);
    rememberOrder(randomUUID());
    storage.setItem(storage.key(0)!, "invalid timestamp");
    const valid = randomUUID();
    rememberOrder(valid);
    expect(listSavedOrders().map(order => order.ref)).toEqual([valid]);
  });

  it("keeps the link available for this visit when the browser blocks storage", async () => {
    const { rememberOrder, listSavedOrders } = await import("@/features/orders/tracking-storage");
    Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Storage blocked", "SecurityError"); },
    });
    const ref = randomUUID();
    rememberOrder(ref);
    rememberOrder(ref);
    expect(listSavedOrders().map(order => order.ref)).toEqual([ref]);
  });
});
