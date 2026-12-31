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

// IDEA_CHECK_MODEL (variable): "claude-sonnet-5-5" (default) or "claude-opus-5-5".
const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5"];
const PER_IP_PER_HOUR = 10;          // idea checks per person per hour
const AUTH_PER_IP_PER_10MIN = 20;    // sign-in attempts, to slow password guessing
const CACHE_DAYS = 30;               // same question again -> cached report, no AI cost
const SIGNUPS_PER_IP_PER_DAY = 3;    // slows down making many accounts to collect free checks
const FEEDBACK_PER_IP_PER_DAY = 5;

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
const month = () => new Date().toISOString().slice(0, 7);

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
export function makeClaude(client, model = "claude-sonnet-5-5", onUsage = () => {}) {
  if (!MODELS.includes(model)) model = "claude-sonnet-5-5";
  return async function claude(system, prompt, schema, effort) {
    const resp = await client.beta.messages.create({
      model,
      // Caps what one call can cost. The query plan is short; the report fits easily in 10,000 tokens.
      max_tokens: effort === "low" ? 4000 : 10000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // if a safety classifier declines, retry on a suitable model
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

  // Full AI reports for signed-in readers: CHECKS_PER_ACCOUNT_PER_DAY free checks a day (default 2),
  // then checks they bought (see billing.js). REQUIRE_ACCOUNT_FOR_CHECKS = "1" turns this on.
  let quotaKey = null, perUser = 0, usePaid = false, userId = null, token = "";
  if (env.REQUIRE_ACCOUNT_FOR_CHECKS === "1" && !sample) {   // sample questions are open to everyone
    token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!kv || !token) return json({ error: "Sign in (Settings → Account) to get the full AI report. Without an account you can still see related papers.", needs_account: true }, 401);
    let claims;
    try { claims = await readToken(kv, token); } catch { return json({ error: "Please sign in again to use Idea Check.", needs_account: true }, 401); }
    userId = claims.sub;
    perUser = Number(env.CHECKS_PER_ACCOUNT_PER_DAY || 2);
    quotaKey = `uq:${claims.sub}:${today()}`;
    if (Number((await kv.get(quotaKey)) || 0) >= perUser) {
      const user = await userFromToken(kv, token);
      if ((user.credits || 0) > 0) {
        usePaid = true;
      } else {
        const bill = billingConfig(env);
        return json({
          error: bill.enabled
            ? `You've used today's ${perUser} free idea checks. Buy ${bill.size} more for ${priceLabel(bill)}, or come back tomorrow.`
            : `You've used today's ${perUser} free idea checks. They reset tomorrow.`,
          needs_purchase: bill.enabled, billing: publicBillingInfo(env),
        }, bill.enabled ? 402 : 429);
      }
    }
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if ((deps.rateLimited || ideaLimited)(ip)) {
    return json({ error: `Limit reached: ${PER_IP_PER_HOUR} checks per hour. Please try again later.` }, 429);
  }
  // Hard monthly budget for the AI, counted from real usage (micro-dollars in KV). Checked before any call.
  const budgetMicros = Math.round(Number(env.MONTHLY_BUDGET_USD || 5) * 1_000_000);
  const spendKey = `spend:${month()}`;
  if (kv && budgetMicros > 0) {
    const spent = Number((await kv.get(spendKey)) || 0);
    if (spent >= budgetMicros) {
      return json({ error: "Idea Check has used this month's budget. It will be back on the 1st of next month. The sample reports still work." }, 429);
    }
  }
  // The site-wide daily cap protects against free use; paid checks are already covered by the buyer.
  const dailyLimit = Number(env.DAILY_CHECK_LIMIT || 30);
  const counterKey = `count:${today()}`;
  if (kv && !usePaid && !sample) {
    const used = Number((await kv.get(counterKey)) || 0);
    if (used >= dailyLimit) {
      return json({ error: "Idea Check has reached today's limit for the whole site. Please try again tomorrow." }, 429);
    }
  }

  const addSpend = async (micros) => {
    if (!kv || !micros) return;
    const now = Number((await kv.get(spendKey)) || 0);
    await kv.put(spendKey, String(now + micros), { expirationTtl: 400 * 86_400 });
  };
  const report = await checkIdea(body.question, {
    claude: deps.claude || makeClaude(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }), env.IDEA_CHECK_MODEL || "claude-sonnet-5-5", addSpend),
    fetch: deps.fetch || fetch,
    openAlexKey: env.OPENALEX_API_KEY,
  }, ctx);
  let quota = null;
  if (kv) {
    await kv.put(cacheKey, JSON.stringify(report), { expirationTtl: (sample ? 365 : CACHE_DAYS) * 86_400 });
    if (usePaid) {
      const user = await userFromToken(kv, token);        // charge only after a successful report
      user.credits = Math.max(0, (user.credits || 0) - 1);
      await saveAccount(kv, user);
      quota = { free_left: 0, credits: user.credits };
    } else if (!sample) {
      const used = Number((await kv.get(counterKey)) || 0);
      await kv.put(counterKey, String(used + 1), { expirationTtl: 3 * 86_400 });
      if (quotaKey) {
        const mine = Number((await kv.get(quotaKey)) || 0) + 1;
        await kv.put(quotaKey, String(mine), { expirationTtl: 2 * 86_400 });
        const user = await userFromToken(kv, token);
        quota = { free_left: Math.max(0, perUser - mine), credits: user.credits || 0 };
      }
    }
  }
  return json(quota ? { ...report, quota, sample } : { ...report, sample });
}

// Feedback from the site's "Contact" form: kept in KV (keys "fb:…", 180 days) and readable in the
// Cloudflare dashboard (Workers & Pages → KV → the DATA namespace). No email address is needed.
async function handleFeedback(request, env) {
  const kv = env.DATA;
  if (!kv) return json({ error: "Feedback isn't set up on this server yet." }, 503);
  const body = await request.json().catch(() => ({}));
  const message = String(body.message || "").trim().slice(0, 3000);
  if (message.length < 5) return json({ error: "Please write a few words." }, 400);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const fbKey = `fbq:${ip}:${today()}`;
  const sent = Number((await kv.get(fbKey)) || 0);
  if (sent >= FEEDBACK_PER_IP_PER_DAY) return json({ error: "Thanks! You've sent several messages today. Please try again tomorrow." }, 429);
  const entry = { message, page: String(body.page || "").slice(0, 300), kind: String(body.kind || "feedback").slice(0, 40),
                  reply_to: String(body.reply_to || "").trim().slice(0, 200), at: new Date().toISOString() };
  const id = `fb:${entry.at}:${crypto.randomUUID().slice(0, 8)}`;
  await kv.put(id, JSON.stringify(entry), { expirationTtl: 180 * 86_400 });
  await kv.put(fbKey, String(sent + 1), { expirationTtl: 2 * 86_400 });
  return json({ ok: true });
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
      const suKey = `su:${ip}:${today()}`;
      const made = Number((await kv.get(suKey)) || 0);
      if (made >= SIGNUPS_PER_IP_PER_DAY) return json({ error: "Too many new accounts from this network today. Try again tomorrow." }, 429);
      const res = await signup(kv, body);
      await kv.put(suKey, String(made + 1), { expirationTtl: 2 * 86_400 });
      return json(res, 201);
    }
    if (path === "/auth/login" && request.method === "POST") return json(await login(kv, body));
    if (path === "/auth/reset" && request.method === "POST") return json(await resetPassword(kv, body));
  }
  if (path === "/me" && request.method === "GET") {
    const me = await getMe(kv, token);
    if (env.REQUIRE_ACCOUNT_FOR_CHECKS === "1") {
      const claims = await readToken(kv, token);
      const perUser = Number(env.CHECKS_PER_ACCOUNT_PER_DAY || 2);
      const used = Number((await kv.get(`uq:${claims.sub}:${today()}`)) || 0);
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
    if (url.pathname === "/feedback" && request.method === "POST") return await handleFeedback(request, env);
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
