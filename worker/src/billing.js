// Paid idea-check packs through Stripe Checkout.
//
// Flow: a signed-in reader who has used today's free checks taps "Buy" -> POST /billing/checkout
// creates a Stripe Checkout Session and returns its URL -> the reader pays on Stripe's page ->
// Stripe calls POST /billing/webhook (signed) -> the checks are added to the account, once.
//
// Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET. Vars: CHECK_PACK_SIZE (10),
// CHECK_PACK_PRICE_CENTS (199), CHECK_PACK_CURRENCY (usd), SITE_URL (where to send readers back).
// Card details never touch this server; Stripe handles them.

const enc = new TextEncoder();

export function billingConfig(env) {
  return {
    enabled: Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET),
    size: Math.max(1, Number(env.CHECK_PACK_SIZE || 10)),
    cents: Math.max(50, Number(env.CHECK_PACK_PRICE_CENTS || 199)),
    currency: String(env.CHECK_PACK_CURRENCY || "usd").toLowerCase(),
    siteUrl: String(env.SITE_URL || "").replace(/\/+$/, ""),
  };
}

export function priceLabel(cfg) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: cfg.currency.toUpperCase() }).format(cfg.cents / 100);
  } catch {
    return `${(cfg.cents / 100).toFixed(2)} ${cfg.currency.toUpperCase()}`;
  }
}

export function publicBillingInfo(env) {
  const cfg = billingConfig(env);
  return { enabled: cfg.enabled, pack_size: cfg.size, price: priceLabel(cfg), currency: cfg.currency };
}

export async function createCheckout(env, user, fetchFn = fetch) {
  const cfg = billingConfig(env);
  if (!cfg.enabled) throw Object.assign(new Error("Buying checks isn't available yet."), { status: 503 });
  const back = cfg.siteUrl || "https://fede4menti-dev.github.io/scidigest";
  const form = new URLSearchParams({
    mode: "payment",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": cfg.currency,
    "line_items[0][price_data][unit_amount]": String(cfg.cents),
    "line_items[0][price_data][product_data][name]": `${cfg.size} SciDigest idea checks`,
    "line_items[0][price_data][product_data][description]": "Extra Idea Check reports. They never expire.",
    client_reference_id: user.id,
    customer_email: user.email,
    "metadata[user_email]": user.email,
    "metadata[user_id]": user.id,
    "metadata[checks]": String(cfg.size),
    success_url: `${back}/idea.html?purchase=success`,
    cancel_url: `${back}/idea.html?purchase=cancelled`,
  });
  const r = await fetchFn("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.url) {
    throw Object.assign(new Error("The payment page couldn't be opened. Please try again later."), { status: 502 });
  }
  return { url: data.url };
}

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameString(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Verify a Stripe-Signature header ("t=...,v1=...") for the raw request body. */
export async function verifyStripeSignature(rawBody, header, secret, nowSeconds = Math.floor(Date.now() / 1000),
                                            toleranceSeconds = 300) {
  if (!header || !secret) return false;
  const parts = Object.create(null);
  const v1 = [];
  for (const kv of String(header).split(",")) {
    const [k, v] = kv.split("=");
    if (k === "v1") v1.push(v);
    else if (k) parts[k] = v;
  }
  const t = Number(parts.t);
  if (!t || !v1.length || Math.abs(nowSeconds - t) > toleranceSeconds) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${rawBody}`)));
  return v1.some((s) => sameString(s, expected));
}

/** Add purchased checks to the account named in a completed, paid Checkout Session. Idempotent. */
export async function handleWebhook(env, rawBody, signature, nowSeconds) {
  const kv = env.DATA;
  if (!(await verifyStripeSignature(rawBody, signature, env.STRIPE_WEBHOOK_SECRET, nowSeconds))) {
    return { status: 400, body: { error: "Invalid signature." } };
  }
  const event = JSON.parse(rawBody);
  if (event.type !== "checkout.session.completed") return { status: 200, body: { ignored: event.type } };
  const s = event.data?.object || {};
  if (s.payment_status !== "paid") return { status: 200, body: { ignored: "not paid" } };
  const doneKey = `paid:${s.id}`;
  if (await kv.get(doneKey)) return { status: 200, body: { duplicate: true } };   // Stripe can retry

  const email = String(s.metadata?.user_email || "").toLowerCase();
  const user = email ? await kv.get(`user:${email}`, "json") : null;
  if (!user || user.id !== (s.client_reference_id || s.metadata?.user_id)) {
    return { status: 200, body: { error: "account not found" } };   // e.g. deleted; refund manually
  }
  const checks = Math.max(0, Number(s.metadata?.checks || 0));
  user.credits = (user.credits || 0) + checks;
  user.purchases = [{ id: s.id, checks, amount: s.amount_total ?? null, currency: s.currency ?? null,
                      at: new Date().toISOString() }, ...(user.purchases || [])].slice(0, 50);
  user.updated = new Date().toISOString();
  await kv.put(`user:${email}`, JSON.stringify(user));
  await kv.put(doneKey, "1", { expirationTtl: 90 * 86_400 });
  return { status: 200, body: { added: checks } };
}
