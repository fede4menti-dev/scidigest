// Paid idea-check packs: Stripe Checkout + signed webhook, then using the bought checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeGuardNS, memKV } from "./helpers.js";
import { handle } from "../src/index.js";
import { verifyStripeSignature } from "../src/billing.js";

function memoryKV() {
  const m = new Map();
  return { m,
    async get(k, t) { const v = m.get(k); return v === undefined ? null : t === "json" ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); } };
}
const OK = { terms: true, age16: true, version: "2026-11-30" };
const WHSEC = "whsec_test_secret";

async function sign(body, t) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(WHSEC), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`));
  return `t=${t},v1=${[...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

const claude = async (s, p, schema) => schema.properties.queries
  ? { is_research_question: true, field: "Biology", queries: ["q"] }
  : { verdict: "partly researched", novelty_score: 5, overall_score: 5, summary: "s", related: [],
      quality: Object.fromEntries(["clarity", "specificity", "feasibility", "significance", "testability"].map((k) => [k, { score: 5, comment: "c" }])),
      ethics: "none", gaps: [], suggestions: [], improved_question: "q" };

test("Stripe signatures: valid, tampered, stale", async () => {
  const body = '{"a":1}', t = 1_800_000_000;
  const h = await sign(body, t);
  assert.equal(await verifyStripeSignature(body, h, WHSEC, t), true);
  assert.equal(await verifyStripeSignature('{"a":2}', h, WHSEC, t), false);
  assert.equal(await verifyStripeSignature(body, h, "whsec_other", t), false);
  assert.equal(await verifyStripeSignature(body, h, WHSEC, t + 3600), false, "too old: replay protection");
});

test("2 free checks, then buy a pack, then paid checks are used; webhook is idempotent", async () => {
  const kv = memoryKV();
  const stripeCalls = [];
  const fetch = async (url, opts) => {
    if (url.startsWith("https://api.stripe.com")) {
      stripeCalls.push(Object.fromEntries(new URLSearchParams(opts.body)));
      return { ok: true, status: 200, json: async () => ({ id: "cs_1", url: "https://checkout.stripe.com/c/cs_1" }) };
    }
    return { ok: true, status: 200, json: async () => ({ results: [{ display_name: "P", id: "W", cited_by_count: 1 }] }) };
  };
  const env = { GUARD: fakeGuardNS(), DATA: kv, ANTHROPIC_API_KEY: "k", REQUIRE_ACCOUNT_FOR_CHECKS: "1", CHECKS_PER_ACCOUNT_PER_DAY: "2",
                STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: WHSEC, CHECK_PACK_SIZE: "10",
                CHECK_PACK_PRICE_CENTS: "199", SITE_URL: "https://site.example/scidigest/", DAILY_CHECK_LIMIT: "2" };
  const deps = { claude, fetch, rateLimited: () => false, authLimited: () => false, nowSeconds: 1_800_000_000 };
  const call = (method, path, body, token, headers = {}) => handle(new Request("https://w.dev" + path, {
    method, body: typeof body === "string" ? body : body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } }), env, deps);

  const info = await (await call("GET", "/billing/info")).json();
  assert.deepEqual(info, { enabled: true, pack_size: 10, price: "$1.99", currency: "usd" });

  const s = await (await call("POST", "/auth/signup", { email: "p@x.io", password: "12345678", consent: OK })).json();
  let r = await call("POST", "/check", { question: "Does sleep help memory in students?" }, s.token);
  assert.deepEqual((await r.json()).quota, { free_left: 1, credits: 0 });
  r = await call("POST", "/check", { question: "Do bees prefer blue flowers?" }, s.token);
  assert.deepEqual((await r.json()).quota, { free_left: 0, credits: 0 });
  r = await call("POST", "/check", { question: "Can soil microbes break down plastic?" }, s.token);
  assert.equal(r.status, 402);
  const pay = await r.json();
  assert.equal(pay.needs_purchase, true);
  assert.match(pay.error, /Buy 10 more for \$1\.99/);

  r = await call("POST", "/billing/checkout", {}, s.token);
  assert.equal((await r.json()).url, "https://checkout.stripe.com/c/cs_1");
  const sent = stripeCalls[0];
  assert.equal(sent["line_items[0][price_data][unit_amount]"], "199");
  assert.equal(sent["metadata[checks]"], "10");
  assert.equal(sent.success_url, "https://site.example/scidigest/idea.html?purchase=success");
  assert.equal(sent.customer_email, "p@x.io");

  const event = JSON.stringify({ type: "checkout.session.completed", data: { object: {
    id: "cs_1", payment_status: "paid", client_reference_id: sent.client_reference_id, amount_total: 199, currency: "usd",
    metadata: { user_email: "p@x.io", checks: "10", user_id: sent.client_reference_id } } } });
  assert.equal((await call("POST", "/billing/webhook", event, null, { "Stripe-Signature": "t=1,v1=bad" })).status, 400);
  const hdr = await sign(event, 1_800_000_000);
  assert.deepEqual(await (await call("POST", "/billing/webhook", event, null, { "Stripe-Signature": hdr })).json(), { added: 10 });
  assert.deepEqual(await (await call("POST", "/billing/webhook", event, null, { "Stripe-Signature": hdr })).json(), { duplicate: true });

  const me = await (await call("GET", "/me", undefined, s.token)).json();
  assert.deepEqual(me.checks, { free_per_day: 2, free_left: 0, credits: 10 });

  // Paid checks work even though the site-wide free limit (2) is used up, and cost one credit each.
  r = await call("POST", "/check", { question: "Can soil microbes break down plastic?" }, s.token);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).quota, { free_left: 0, credits: 9 });
  r = await call("POST", "/check", { question: "can soil microbes break down plastic" }, s.token);
  assert.equal((await r.json()).cached, true, "repeat questions stay free");
  assert.equal(JSON.parse(kv.m.get("user:p@x.io")).credits, 9);
});

test("without Stripe keys the limit message has no purchase option", async () => {
  const kv = memoryKV();
  const env = { GUARD: fakeGuardNS(), DATA: kv, ANTHROPIC_API_KEY: "k", REQUIRE_ACCOUNT_FOR_CHECKS: "1", CHECKS_PER_ACCOUNT_PER_DAY: "0" };
  const call = (method, path, body, token) => handle(new Request("https://w.dev" + path, { method, body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } }), env,
    { claude, rateLimited: () => false, authLimited: () => false });
  const s = await (await call("POST", "/auth/signup", { email: "n@x.io", password: "12345678", consent: OK })).json();
  const r = await call("POST", "/check", { question: "Does sleep help memory in students?" }, s.token);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).needs_purchase, false);
  assert.equal((await call("POST", "/billing/checkout", {}, s.token)).status, 503);
});
