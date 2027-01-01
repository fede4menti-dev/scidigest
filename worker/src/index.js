// Cloudflare Worker for SciDigest: idea checker + reader accounts.
//
//   GET    /health                -> {"ok": true, ...}
//   POST   /check                 {"question", "level"?, "time"?, "paper"?} -> idea report (see checker.js)
//   POST   /auth/signup           {"email","password","data"?} -> {token, recovery_code, account}
//   POST   /auth/login            {"email","password"}    -> {token, account}
//   POST   /auth/reset            {"email","recovery_code","new_password"} -> {token, recovery_code, account}
//   GET    /me                    (Authorization: Bearer)  -> {email, created, updated, data}
//   PUT    /me/data               {"data"}                 -> {updated}
//   POST   /me/delete             {"password"}             -> {deleted}
//   POST   /feedback              {"message","page"?}     -> {ok}   (stored in KV for 180 days, no email needed)
//   GET    /reviews               -> {reviews: {paper url: {status, by, note, at}}}   (public, cached 5 minutes)
//   POST   /review/verify         {"code"}                -> {ok, name}   (reviewer sign-in)
//   POST   /review                {"code","key","status","note"?,"headline"?} -> {ok}
//          Reviewer codes are KV keys "reviewer:<code>" holding {"name": "PhD student in Neuroscience"},
//          created by the owner in the Cloudflare dashboard. status is "checked" or "flagged".
//
// Secrets (set by the deploy workflow): ANTHROPIC_API_KEY, OPENALEX_API_KEY (optional),
// APP_TOKEN (optional: idea checks must send it in X-App-Token).
// Bindings: DATA (KV) for accounts, the idea-check cache and the daily counter.
// Vars: DAILY_CHECK_LIMIT (default 30 idea checks per day for the whole site),
//       MONTHLY_BUDGET_USD (default 5: a hard stop on what Idea Check may spend on the AI in one month,
//       counted from the token usage the API reports, at list prices).
import Anthropic from "@anthropic-ai/sdk";
import { checkIdea, cleanContext, isSample, IdeaError } from "./checker.js";
import { AccountError, deleteAccount, getMe, login, putData, readToken, resetPassword, saveAccount, signup,
         userFromToken } from "./accounts.js";
import { billingConfig, createCheckout, handleWebhook, priceLabel, publicBillingInfo } from "./billing.js";
import { Guard, guardClient } from "./guard.js";

export { Guard };   // the Durable Object class (see wrangler.toml)

// IDEA_CHECK_MODEL (variable): "claude-sonnet-5-5" (default) or "claude-opus-5-5".
const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5"];
const PER_IP_PER_HOUR = 10;          // idea checks per person per hour
const AUTH_PER_IP_PER_10MIN = 20;    // sign-in attempts, to slow password guessing
const CACHE_DAYS = 30;               // same question again -> cached report, no AI cost
const SIGNUPS_PER_IP_PER_DAY = 3;    // slows down making many accounts to collect free checks
const FEEDBACK_PER_IP_PER_DAY = 5;
const REVIEWS_PER_CODE_PER_DAY = 100;

// List prices in USD per million tokens (input, output). Unknown models are priced like the most
// expensive one, so the budget errs on the safe side. A fallback after a refusal can change the model.
const PRICES = {
  "claude-haiku-5-5": [0.1, 0.5], "claude-sonnet-5-5": [2, 10], "claude-sonnet-5": [2, 10],
  "claude-opus-5-5": [4, 20], "claude-opus-5": [5, 25], "claude-opus-4-8": [5, 25],
};
export function costMicros(model, usage = {}) {
  const [pin, pout] = PRICES[model] || [10, 50];
  const input = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
  return Math.ceil(input * pin + (usage.output_tokens || 0) * pout);   // micro-dollars (1e-6 USD)
}
const MAX_RUNNING = 3;               // at most this many Idea Checks call the AI at the same time
// Worst case for one check: the plan call (4,000 output tokens) plus the report call (10,000), with a
// generous allowance for input. Booked before the calls and corrected afterwards (see guard.js).
const worstMicros = (model) => costMicros(model, { input_tokens: 14_000, output_tokens: 14_000 });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-App-Token",
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });

// Best-effort limits per worker instance (cheap, no storage writes).
function limiter(max, windowMs) {
  const hits = new Map();
  return (ip, now = Date.now()) => {
    const recent = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) return true;
    recent.push(now);
    hits.set(ip, recent);
    if (hits.size > 5000) hits.clear();
    return false;
  };
}
const ideaLimited = limiter(PER_IP_PER_HOUR, 3_600_000);
const authLimited = limiter(AUTH_PER_IP_PER_10MIN, 600_000);

// onUsage(micros) is called after every API call, whether or not the answer is usable, so failed and
// cut-off calls count towards the monthly budget too.
export const makeClient = (apiKey) => new Anthropic({ apiKey, maxRetries: 0 });

export function makeClaude(client, model = "claude-sonnet-5-5", onUsage = () => {}) {
  if (!MODELS.includes(model)) model = "claude-sonnet-5-5";
  return async function claude(system, prompt, schema, effort) {
    // No model fallbacks and no automatic retries: every call that can cost money is one call on one
    // known model, so its cost is always counted (see makeClient).
    const resp = await client.messages.create({
      model,
      // Caps what one call can cost. The query plan is short; the report fits easily in 10,000 tokens.
      max_tokens: effort === "low" ? 4000 : 10000,
      system,
      output_config: { effort, format: { type: "json_schema", schema } },
      messages: [{ role: "user", content: prompt }],
    });
    await onUsage(costMicros(resp.model || model, resp.usage));
    if (resp.stop_reason === "refusal") throw new IdeaError("This question couldn't be checked. Try rephrasing it.", 422);
    if (resp.stop_reason === "max_tokens") throw new IdeaError("The report was cut off. Please try again.", 502);
    const text = resp.content.find((b) => b.type === "text")?.text;
    if (!text) throw new IdeaError("Empty response from the model.", 502);
    return JSON.parse(text);
  };
}

async function questionKey(question, ctx) {
  // The same question with a different level, time or starting paper gets its own report.
  const extra = ctx ? ` | ${ctx.level} ${ctx.time} ${ctx.paper ? ctx.paper.title : ""}` : "";
  const norm = (String(question || "") + extra).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(norm));
  return "idea3:" + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

const today = () => new Date().toISOString().slice(0, 10);

async function handleCheck(request, env, deps) {
  if (env.APP_TOKEN && request.headers.get("X-App-Token") !== env.APP_TOKEN) {
    return json({ error: "Not authorised." }, 401);
  }
  if (!env.ANTHROPIC_API_KEY) return json({ error: "The idea checker isn't configured yet (no API key)." }, 503);
  const body = await request.json().catch(() => null);
  if (!body) return json({ error: "Send JSON like {\"question\": \"...\"}." }, 400);

  const kv = env.DATA;
  const ctx = cleanContext(body);
  const sample = isSample(body.question, ctx);
  const cacheKey = kv ? await questionKey(body.question, ctx) : null;
  if (kv) {
    const cached = await kv.get(cacheKey, "json");
    if (cached) return json({ ...cached, cached: true, sample });   // free: no AI call
  }

  // Every limit that protects money lives in the Guard (one Durable Object): without it, or without
  // KV storage, Idea Check refuses to call the AI at all.
  const guard = deps.guard || guardClient(env);
  if (!kv || !guard) return json({ error: "Idea Check isn't fully set up on this server yet." }, 503);

  // Full AI reports for signed-in readers: CHECKS_PER_ACCOUNT_PER_DAY free checks a day (default 2),
  // then checks they bought (see billing.js). REQUIRE_ACCOUNT_FOR_CHECKS = "1" turns this on.
  let perUser = Number(env.CHECKS_PER_ACCOUNT_PER_DAY || 2), userId = null, token = "";
  if (env.REQUIRE_ACCOUNT_FOR_CHECKS === "1" && !sample) {   // sample questions are open to everyone
    token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Sign in (Settings → Account) to get the full AI report. Without an account you can still see related papers.", needs_account: true }, 401);
    let claims;
    try { claims = await readToken(kv, token); } catch { return json({ error: "Please sign in again to use Idea Check.", needs_account: true }, 401); }
    userId = claims.sub;
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if ((deps.rateLimited || ideaLimited)(ip)) {
    return json({ error: `Limit reached: ${PER_IP_PER_HOUR} checks per hour. Please try again later.` }, 429);
  }
  const model = MODELS.includes(env.IDEA_CHECK_MODEL) ? env.IDEA_CHECK_MODEL : "claude-sonnet-5-5";
  const limits = {
    ip, user: userId, sample, paid: false, worstMicros: worstMicros(model),
    budgetMicros: Math.round(Number(env.MONTHLY_BUDGET_USD || 5) * 1_000_000),
    dailyCap: Number(env.DAILY_CHECK_LIMIT || 30), perUser, perIpHour: PER_IP_PER_HOUR, maxRunning: MAX_RUNNING,
  };
  let slot = await guard.reserve(limits);
  let usePaid = false;
  if (!slot.ok && slot.code === "quota") {
    const user = await userFromToken(kv, token);
    const bill = billingConfig(env);
    if (bill.enabled && (user.credits || 0) > 0) {   // a bought check: still within the monthly budget
      usePaid = true;
      slot = await guard.reserve({ ...limits, paid: true });
    } else {
      return json({
        error: bill.enabled
          ? `You've used today's ${perUser} free idea checks. Buy ${bill.size} more for ${priceLabel(bill)}, or come back tomorrow.`
          : `You've used today's ${perUser} free idea checks. They reset tomorrow.`,
        needs_purchase: bill.enabled, billing: publicBillingInfo(env),
      }, bill.enabled ? 402 : 429);
    }
  }
  if (!slot.ok) return json({ error: slot.error }, slot.status);

  let spent = 0;
  let report;
  try {
    report = await checkIdea(body.question, {
      claude: deps.claude || makeClaude(makeClient(env.ANTHROPIC_API_KEY), model, (m) => { spent += m; }),
      fetch: deps.fetch || fetch,
      openAlexKey: env.OPENALEX_API_KEY,
    }, ctx);
  } finally {
    // Replace the booked worst case with the real cost (a failed check keeps what it really cost).
    await guard.settle(slot.id, deps.claude ? (deps.testSpend ?? 1) : spent).catch(() => {});
  }
  let quota = null;
  await kv.put(cacheKey, JSON.stringify(report), { expirationTtl: (sample ? 365 : CACHE_DAYS) * 86_400 });
  if (usePaid) {
    const user = await userFromToken(kv, token);        // charge only after a successful report
    user.credits = Math.max(0, (user.credits || 0) - 1);
    await saveAccount(kv, user);
    quota = { free_left: 0, credits: user.credits };
  } else if (userId) {
    const u = await guard.usage(userId);
    const user = await userFromToken(kv, token);
    quota = { free_left: Math.max(0, perUser - u.mine), credits: user.credits || 0 };
  }
  return json(quota ? { ...report, quota, sample } : { ...report, sample });
}

// Feedback from the site's "Contact" form: kept in KV (keys "fb:…", 180 days) and readable in the
// Cloudflare dashboard (Workers & Pages → KV → the DATA namespace). No email address is needed.
async function handleFeedback(request, env, deps = {}) {
  const kv = env.DATA;
  if (!kv) return json({ error: "Feedback isn't set up on this server yet." }, 503);
  const body = await request.json().catch(() => ({}));
  const message = String(body.message || "").trim().slice(0, 3000);
  if (message.length < 5) return json({ error: "Please write a few words." }, 400);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const g = deps.guard || guardClient(env);
  if (!g) return json({ error: "Feedback isn't fully set up on this server yet." }, 503);
  if (!(await g.bump(`fb:${ip}`, FEEDBACK_PER_IP_PER_DAY)).ok) {
    return json({ error: "Thanks! You've sent several messages today. Please try again tomorrow." }, 429);
  }
  const entry = { message, page: String(body.page || "").slice(0, 300), kind: String(body.kind || "feedback").slice(0, 40),
                  reply_to: String(body.reply_to || "").trim().slice(0, 200), at: new Date().toISOString() };
  const id = `fb:${entry.at}:${crypto.randomUUID().slice(0, 8)}`;
  await kv.put(id, JSON.stringify(entry), { expirationTtl: 180 * 86_400 });
  return json({ ok: true });
}

// Expert review: invited scientists mark summaries as checked, or flag a problem, and every reader sees it.
async function reviewerFor(kv, code) {
  code = String(code || "").trim();
  if (!/^[A-Za-z0-9-]{6,64}$/.test(code)) return null;
  const r = await kv.get(`reviewer:${code}`, "json").catch(() => null);
  return r && r.name ? { code, name: String(r.name).slice(0, 80) } : null;
}
export async function reviewerId(code) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("scidigest-reviewer:" + code));
  return [...new Uint8Array(d)].slice(0, 6).map((x) => x.toString(16).padStart(2, "0")).join("");
}
// Only papers that SciDigest actually published can be reviewed (checked against the site's search index).
async function publishedPapers(env, deps) {
  const site = String(env.SITE_URL || "https://scidigest.pages.dev").replace(/\/+$/, "");
  const r = await (deps.fetch || fetch)(`${site}/data/search.json`, { cf: { cacheTtl: 900, cacheEverything: true } });
  if (!r.ok) throw new IdeaError("Couldn't check the paper list. Please try again in a minute.", 503);
  const d = await r.json();
  return new Set((d.papers || []).map((p) => p.k));
}
async function handleReview(request, env, url, deps) {
  const kv = env.DATA;
  const g = deps.guard || guardClient(env);
  if (!kv || !g) return json({ error: "Reviews aren't set up on this server yet." }, 503);
  if (url.pathname === "/reviews") {
    if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Use GET." }, 405);
    // Cached at Cloudflare's edge for 2 minutes, so busy pages don't each reach the Durable Object.
    const cache = deps.cache || (typeof caches !== "undefined" ? caches.default : null);
    const cacheKey = new Request(new URL("/reviews", url.origin).toString());
    if (cache && !url.searchParams.has("fresh")) { const hit = await cache.match(cacheKey); if (hit) return hit; }
    const all = await g.reviewsAll();
    const res = new Response(request.method === "HEAD" ? null : JSON.stringify({ reviews: all }),
      { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=120", ...CORS } });
    if (cache && request.method === "GET") await cache.put(cacheKey, res.clone()).catch(() => {});
    return res;
  }
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  const body = await request.json().catch(() => ({}));
  const code = String(body.code || "").trim();
  if (!/^[A-Za-z0-9-]{6,64}$/.test(code)) return json({ error: "Reviewer codes are 6 to 64 letters, numbers or dashes." }, 400);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  // A valid code always works. Wrong codes count (20 a day per network); after that, wrong codes are refused
  // without even being checked, so codes can't be guessed.
  const who = await reviewerFor(kv, code);
  if (!who) {
    if (!(await g.bump(`rvtry:${ip}`, 20)).ok) return json({ error: "Too many wrong codes today. Please try again tomorrow." }, 429);
    return json({ error: "That reviewer code isn't valid." }, 403);
  }
  const rid = await reviewerId(who.code);
  if (url.pathname === "/review/verify") return json({ ok: true, name: who.name, rid });
  if (url.pathname !== "/review") return json({ error: "Not found" }, 404);
  const key = String(body.key || "").trim();
  const status = ["checked", "flagged", "clear"].includes(body.status) ? body.status : null;
  if (!status) return json({ error: "Choose checked or flagged." }, 400);
  const note = String(body.note || "").trim().slice(0, 600);
  if (status === "flagged" && note.length < 5) return json({ error: "Please say briefly what's wrong (at least 5 characters)." }, 400);
  if (!(await publishedPapers(env, deps)).has(key)) return json({ error: "That paper isn't in SciDigest." }, 400);
  if (!(await g.bump(`rv:${rid}`, REVIEWS_PER_CODE_PER_DAY)).ok) return json({ error: "That's a lot of reviews for one day. Thank you! Please continue tomorrow." }, 429);
  const entry = { status, by: who.name, note, headline: String(body.headline || "").slice(0, 200), at: new Date().toISOString() };
  const r = await g.reviewSet(key, entry, rid, status === "clear");
  if (!r.ok) return json({ error: r.error }, r.status);
  await kv.put(`reviewlog:${entry.at}:${crypto.randomUUID().slice(0, 6)}`,
    JSON.stringify({ key, status, note, by: who.name, rid }), { expirationTtl: 400 * 86_400 });
  if (deps.cache || typeof caches !== "undefined") {
    await (deps.cache || caches.default).delete(new Request(new URL("/reviews", url.origin).toString())).catch(() => {});
  }
  return json({ ok: true, rid });
}

async function handleAccount(request, env, url, deps) {
  const kv = env.DATA;
  if (!kv) return json({ error: "Accounts aren't set up on this server yet." }, 503);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const path = url.pathname;
  const body = request.method === "GET" ? {} : await request.json().catch(() => ({}));
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");

  if (path.startsWith("/auth/")) {
    if ((deps.authLimited || authLimited)(ip)) return json({ error: "Too many attempts. Wait a few minutes and try again." }, 429);
    if (path === "/auth/signup" && request.method === "POST") {
      const g = deps.guard || guardClient(env);
      if (!g) return json({ error: "Accounts aren't fully set up on this server yet." }, 503);
      if (!(await g.bump(`su:${ip}`, SIGNUPS_PER_IP_PER_DAY)).ok) {
        return json({ error: "Too many new accounts from this network today. Try again tomorrow." }, 429);
      }
      try {
        return json(await signup(kv, body), 201);
      } catch (e) {
        await g.bump(`su:${ip}`, SIGNUPS_PER_IP_PER_DAY, -1);   // a refused signup doesn't use up the limit
        throw e;
      }
    }
    if (path === "/auth/login" && request.method === "POST") return json(await login(kv, body));
    if (path === "/auth/reset" && request.method === "POST") return json(await resetPassword(kv, body));
  }
  if (path === "/me" && request.method === "GET") {
    const me = await getMe(kv, token);
    if (env.REQUIRE_ACCOUNT_FOR_CHECKS === "1") {
      const claims = await readToken(kv, token);
      const perUser = Number(env.CHECKS_PER_ACCOUNT_PER_DAY || 2);
      const g = deps.guard || guardClient(env);
      const used = g ? (await g.usage(claims.sub)).mine : 0;
      me.checks = { free_per_day: perUser, free_left: Math.max(0, perUser - used), credits: me.credits };
    }
    return json(me);
  }
  if (path === "/billing/checkout" && request.method === "POST") {
    const user = await userFromToken(kv, token);
    try {
      return json(await createCheckout(env, user, deps.fetch || fetch));
    } catch (e) {
      return json({ error: e.message }, e.status || 502);
    }
  }
  if (path === "/me/data" && request.method === "PUT") return json(await putData(kv, token, body.data));
  if (path === "/me/delete" && request.method === "POST") return json(await deleteAccount(kv, token, body.password));
  return json({ error: "Not found" }, 404);
}

export async function handle(request, env, deps = {}) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (url.pathname === "/billing/info") return json(publicBillingInfo(env));
  if (url.pathname === "/billing/webhook" && request.method === "POST") {
    if (!env.DATA || !env.STRIPE_WEBHOOK_SECRET) return json({ error: "Billing isn't set up." }, 503);
    const raw = await request.text();
    const r = await handleWebhook(env, raw, request.headers.get("Stripe-Signature"), deps.nowSeconds);
    return json(r.body, r.status);
  }
  if (url.pathname === "/health") {
    return json({ ok: true, ai: Boolean(env.ANTHROPIC_API_KEY), openalex_key: Boolean(env.OPENALEX_API_KEY),
                  accounts: Boolean(env.DATA), payments: billingConfig(env).enabled });
  }
  try {
    if (url.pathname === "/check" && request.method === "POST") return await handleCheck(request, env, deps);
    if (url.pathname === "/feedback" && request.method === "POST") return await handleFeedback(request, env, deps);
    if (url.pathname === "/reviews" || url.pathname.startsWith("/review/") || url.pathname === "/review") return await handleReview(request, env, url, deps);
    if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/me") || url.pathname === "/billing/checkout") {
      return await handleAccount(request, env, url, deps);
    }
    return json({ error: "Not found" }, 404);
  } catch (err) {
    if (err instanceof IdeaError || err instanceof AccountError) return json({ error: err.message }, err.status);
    if (err instanceof Anthropic.AuthenticationError) return json({ error: "The server's API key was rejected." }, 502);
    if (err instanceof Anthropic.RateLimitError) return json({ error: "Too busy right now. Try again in a minute." }, 503);
    if (err instanceof Anthropic.APIError) return json({ error: `AI service error (${err.status}). Try again shortly.` }, 502);
    console.error(err);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}

export default {
  fetch: (request, env) => handle(request, env),
};
