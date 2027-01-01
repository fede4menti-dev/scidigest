// The gatekeeper for everything that costs money (Idea Check AI calls) or can be abused in bulk (signups,
// feedback). It runs as ONE Durable Object, so every request is handled one at a time: limits can't be
// raced by sending many requests at once, which plain KV read-then-write can't guarantee.
//
// Before an Idea Check calls the AI it must reserve() a slot. The reservation books the WORST-CASE cost
// against the monthly budget and counts the check against the daily and per-account limits straight away,
// so failed checks count too. settle() then replaces the worst case with what the API actually charged.
// If settle() never comes (the visitor closed the page, the worker crashed), the worst case stays booked,
// which errs on the safe side.

const RES_TTL_MS = 10 * 60 * 1000;   // a reservation older than this no longer counts as "running"

const monthOf = (t) => new Date(t).toISOString().slice(0, 7);
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const hourOf = (t) => new Date(t).toISOString().slice(0, 13);

export class GuardCore {
  // storage: {get(key), put(key, value), delete(key), list({prefix}) -> Map}
  constructor(storage, now = () => Date.now()) {
    this.s = storage;
    this.now = now;
    this.calls = 0;
    // Run every public operation one at a time, whoever calls it.
    let queue = Promise.resolve();
    for (const op of ["reserve", "settle", "bump", "usage", "peek", "reviewSet", "reviewsAll"]) {
      const fn = this[op].bind(this);
      this[op] = (...args) => { const run = queue.then(() => fn(...args)); queue = run.catch(() => {}); return run; };
    }
  }

  async num(key) { return Number((await this.s.get(key)) || 0); }

  async running(t) {
    const res = await this.s.list({ prefix: "res:" });
    let n = 0;
    for (const [key, r] of res) {
      if (t - r.at > RES_TTL_MS) await this.s.delete(key);   // stale: keep its worst-case cost booked
      else n++;
    }
    return n;
  }

  async sweep(t) {
    // Old per-hour and per-day counters are no longer needed; drop them now and then.
    if (++this.calls % 25 !== 1) return;
    const hour = hourOf(t), day = dayOf(t);
    for (const [key] of await this.s.list({ prefix: "ip:" })) if (!key.endsWith(":" + hour)) await this.s.delete(key);
    for (const prefix of ["uq:", "bump:"]) {
      for (const [key] of await this.s.list({ prefix })) if (!key.endsWith(":" + day)) await this.s.delete(key);
    }
  }

  /**
   * a: {ip, user, sample, paid, worstMicros, budgetMicros, dailyCap, perUser, perIpHour, maxRunning}
   * -> {ok: true, id} | {ok: false, status, code, error}
   */
  async reserve(a) {
    const t = this.now();
    await this.sweep(t);
    const month = monthOf(t), day = dayOf(t), hour = hourOf(t);
    const spendKey = `spend:${month}`, dayKey = `day:${day}`, ipKey = `ip:${a.ip}:${hour}`, uqKey = `uq:${a.user}:${day}`;
    const spent = await this.num(spendKey);
    if (a.budgetMicros > 0 && spent + a.worstMicros > a.budgetMicros) {
      return { ok: false, status: 429, code: "budget",
               error: "Idea Check has used this month's budget. It will be back on the 1st of next month. The sample reports still work." };
    }
    if (await this.running(t) >= a.maxRunning) {
      return { ok: false, status: 503, code: "busy", error: "Idea Check is busy right now. Please try again in a minute." };
    }
    if (await this.num(ipKey) >= a.perIpHour) {
      return { ok: false, status: 429, code: "ip", error: `Limit reached: ${a.perIpHour} checks per hour. Please try again later.` };
    }
    const counted = !a.sample && !a.paid;
    if (counted && a.user && await this.num(uqKey) >= a.perUser) {
      return { ok: false, status: 429, code: "quota", error: `You've used today's ${a.perUser} free idea checks. They reset tomorrow.` };
    }
    if (counted && await this.num(dayKey) >= a.dailyCap) {
      return { ok: false, status: 429, code: "daily", error: "Idea Check has reached today's limit for the whole site. Please try again tomorrow." };
    }
    const id = `res:${t}:${Math.random().toString(36).slice(2, 10)}`;
    await this.s.put(spendKey, spent + a.worstMicros);
    await this.s.put(ipKey, (await this.num(ipKey)) + 1);
    if (counted) await this.s.put(dayKey, (await this.num(dayKey)) + 1);
    if (counted && a.user) await this.s.put(uqKey, (await this.num(uqKey)) + 1);
    await this.s.put(id, { at: t, worst: a.worstMicros, month, day, user: a.user || "", counted });
    return { ok: true, id };
  }

  /** Replace the worst case with the real cost. With nothing spent (no AI call made), give the slot back. */
  async settle(id, actualMicros) {
    const r = await this.s.get(id);
    if (!r) return { ok: false };
    await this.s.delete(id);
    const spendKey = `spend:${r.month}`;
    await this.s.put(spendKey, Math.max(0, (await this.num(spendKey)) - r.worst + Math.max(0, actualMicros || 0)));
    if (!actualMicros && r.counted) {
      const dayKey = `day:${r.day}`;
      await this.s.put(dayKey, Math.max(0, (await this.num(dayKey)) - 1));
      if (r.user) { const uq = `uq:${r.user}:${r.day}`; await this.s.put(uq, Math.max(0, (await this.num(uq)) - 1)); }
    }
    return { ok: true };
  }

  /** A simple counter with a daily limit (signups and feedback per network). */
  async bump(name, max, delta = 1) {
    const t = this.now();
    await this.sweep(t);
    const key = `bump:${name}:${dayOf(t)}`;
    const n = await this.num(key);
    if (delta > 0 && n >= max) return { ok: false };
    await this.s.put(key, Math.max(0, n + delta));   // delta -1 gives a slot back (e.g. a failed signup)
    return { ok: true };
  }

  /** Reviews: {paper url: {status, by, note, headline, at, rid}}. One review per paper; only the reviewer
   *  who wrote it can replace or clear it. rid is a short hash of the reviewer's code (the code itself is
   *  never stored here). At most MAX_REVIEWS papers. */
  async reviewSet(key, entry, rid, clear) {
    const all = (await this.s.get("reviews")) || {};
    const cur = all[key];
    if (cur && cur.rid !== rid) return { ok: false, status: 409, error: "Another reviewer has already reviewed this paper." };
    if (clear) { if (cur) delete all[key]; }
    else {
      if (!cur && Object.keys(all).length >= 5000) return { ok: false, status: 507, error: "The review list is full." };
      all[key] = { ...entry, rid };
    }
    await this.s.put("reviews", all);
    return { ok: true };
  }

  async reviewsAll() { return (await this.s.get("reviews")) || {}; }

  async peek(name) {
    return { n: await this.num(`bump:${name}:${dayOf(this.now())}`) };
  }

  async usage(user) {
    const t = this.now();
    return { spentMicros: await this.num(`spend:${monthOf(t)}`), today: await this.num(`day:${dayOf(t)}`),
             mine: user ? await this.num(`uq:${user}:${dayOf(t)}`) : 0, running: await this.running(t) };
  }
}

// The Durable Object itself: a thin wrapper that runs one GuardCore over its own storage.
export class Guard {
  constructor(state) {
    this.core = new GuardCore(state.storage);
  }
  async fetch(request) {
    const { op, args } = await request.json();
    if (!["reserve", "settle", "bump", "usage", "peek", "reviewSet", "reviewsAll"].includes(op)) return new Response("bad op", { status: 400 });
    const out = await this.core[op](...(args || []));   // GuardCore runs one operation at a time
    return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
  }
}

// What the worker uses: calls the single global Guard instance.
export function guardClient(env) {
  if (!env.GUARD) return null;
  const stub = env.GUARD.get(env.GUARD.idFromName("global"));
  const call = async (op, ...args) => {
    const r = await stub.fetch("https://guard/", { method: "POST", body: JSON.stringify({ op, args }) });
    if (!r.ok) throw new Error(`guard ${r.status}`);
    return r.json();
  };
  return {
    reserve: (a) => call("reserve", a), settle: (id, m) => call("settle", id, m),
    bump: (n, max, d) => call("bump", n, max, d ?? 1), usage: (u) => call("usage", u), peek: (n) => call("peek", n),
    reviewSet: (k, e, rid, clear) => call("reviewSet", k, e, rid, clear), reviewsAll: () => call("reviewsAll"),
  };
}

// An in-memory storage with the same interface, for tests.
export function memoryStorage() {
  const m = new Map();
  return {
    get: async (k) => m.get(k), put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); },
    list: async ({ prefix }) => new Map([...m].filter(([k]) => k.startsWith(prefix))), _map: m,
  };
}
