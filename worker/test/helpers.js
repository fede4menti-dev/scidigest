// Test stand-in for the GUARD Durable Object namespace: the same GuardCore over in-memory storage.
import { Guard, memoryStorage } from "../src/guard.js";

export function fakeGuardNS() {
  const obj = new Guard({ storage: memoryStorage() });
  return { idFromName: () => "global", get: () => ({ fetch: (url, init) => obj.fetch(new Request(url, init)) }) };
}

export function memKV() {
  const m = new Map();
  return {
    m,
    async get(k, type) { const v = m.get(k); return v === undefined ? null : type === "json" ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}
