// Offline tests: Claude and the paper databases are faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeGuardNS, memKV } from "./helpers.js";
import { writeFileSync } from "node:fs";
import { abstractFromInverted, checkIdea, cleanContext, mergeResults, IdeaError, SAMPLE_QUESTIONS } from "../src/checker.js";
import { handle } from "../src/index.js";

const OPENALEX = {
  results: [
    { id: "https://openalex.org/W1", doi: "https://doi.org/10.1/a", display_name: "Exercise and memory in older adults",
      publication_year: 2019, cited_by_count: 850, type: "article",
      authorships: [{ author: { display_name: "A. One" } }, { author: { display_name: "B. Two" } },
                    { author: { display_name: "C. Three" } }, { author: { display_name: "D. Four" } }],
      primary_location: { source: { display_name: "Neurology" } },
      abstract_inverted_index: { Aerobic: [0], exercise: [1], improved: [2], memory: [3] } },
    { id: "https://openalex.org/W2", doi: null, display_name: "Walking <i>and</i> cognition", publication_year: 2021,
      cited_by_count: 12, authorships: [], primary_location: { landing_page_url: "https://x.org/w2", source: null },
      abstract_inverted_index: null },
  ],
};
const EPMC = { resultList: { result: [
  { title: "Exercise and memory in older adults.", authorString: "One A, Two B", pubYear: "2019", doi: "10.1/a",
    citedByCount: 900, abstractText: "A much longer abstract about aerobic exercise improving memory in a trial.",
    journalInfo: { journal: { title: "Neurology" } }, source: "MED", id: "1" },
  { title: "Hippocampal volume after training", authorString: "Five E", pubYear: "2011", doi: "10.1/b",
    citedByCount: 3000, abstractText: "Training increased hippocampal volume.", journalInfo: { journal: { title: "PNAS" } },
    source: "MED", id: "2" },
] } };

function fakeFetch(calls) {
  return async (url, opts) => {
    calls.push({ url, headers: opts?.headers || {} });
    const body = url.includes("openalex") ? OPENALEX : EPMC;
    return { ok: true, status: 200, json: async () => body };
  };
}

function fakeClaude(log) {
  return async (system, prompt, schema, effort) => {
    log.push({ schema: Object.keys(schema.properties), effort, prompt });
    if (schema.properties.queries) {
      return { is_research_question: true, field: "Neuroscience",
               queries: ["exercise memory older adults", "aerobic training cognition aging", "exercise memory older adults"] };
    }
    return {
      verdict: "already well researched", novelty_score: 3, overall_score: 6,
      summary: "Several trials show exercise helps memory.",
      related: [{ index: 0, relevance: "directly addresses it", how_it_relates: "A trial of the same idea." },
                { index: 0, relevance: "closely related", how_it_relates: "duplicate, should be dropped" },
                { index: 99, relevance: "useful background", how_it_relates: "bad index, dropped" },
                { index: 1, relevance: "useful background", how_it_relates: "Brain structure changes." }],
      quality: Object.fromEntries(["clarity", "specificity", "feasibility", "significance", "testability"]
        .map((k) => [k, { score: 6, comment: `${k} ok` }])),
      ethics: "None stand out.", gaps: ["Dose of exercise"], suggestions: ["Name the age range"],
      improved_question: "Does 30 minutes of daily walking improve recall in adults over 65?",
      starter_plan: {
        hypothesis: "Walking 30 minutes a day improves delayed recall.", design: "Reanalysis of a public cohort.",
        steps: ["Read the 3 closest papers", "Get the data", "Run a regression"], data_and_tools: "UK Biobank, R",
        skills: "Basic statistics", first_step: "Read the top paper", who_to_ask: "A cognitive ageing lab",
      },
      builds_on: "The paper showed X; this adds Y.",
    };
  };
}

test("rebuilds OpenAlex abstracts", () => {
  assert.equal(abstractFromInverted({ b: [1], a: [0], c: [2] }), "a b c");
  assert.equal(abstractFromInverted(null), "");
});

test("merge dedupes by DOI, counts hits and ranks relevance then citations", () => {
  const p = (doi, title, rank, cited, abstract = "") => ({ doi, title, rank, cited_by: cited, abstract });
  const merged = mergeResults([[p("10.1/a", "A", 0, 10), p(null, "B", 1, 5000)], [p("10.1/A", "A", 0, 20, "longer")]]);
  assert.equal(merged[0].title, "A");
  assert.equal(merged[0].cited_by, 20);
  assert.equal(merged[0].abstract, "longer");
  assert.equal(merged.length, 2);
  assert.ok(!("hits" in merged[0]) && !("rank" in merged[0]));
});

test("full check: queries, both sources, report shape", async () => {
  const calls = [], log = [];
  const report = await checkIdea("  Does regular aerobic exercise improve memory in older adults? ", {
    claude: fakeClaude(log), fetch: fakeFetch(calls), openAlexKey: "KEY", now: () => new Date("2026-11-20T00:00:00Z"),
  });
  assert.equal(log[0].effort, "low");
  assert.equal(log[1].effort, "medium");
  assert.equal(report.search.queries.length, 2, "duplicate query removed");
  assert.equal(calls.length, 4, "2 queries x 2 sources");
  assert.ok(calls.filter((c) => c.url.includes("openalex")).every((c) => c.headers.Authorization === "Bearer KEY"));
  assert.deepEqual(report.search.sources, ["Europe PMC", "OpenAlex"]);
  assert.equal(report.related.length, 2, "duplicate and out-of-range picks dropped");
  assert.equal(report.related[0].title, "Exercise and memory in older adults");
  assert.equal(report.related[0].cited_by, 900);
  assert.equal(report.related[0].authors, "A. One, B. Two, C. Three et al.");
  assert.ok(!("abstract" in report.related[0]));
  assert.equal(report.verdict, "already well researched");
  assert.equal(report.generated_at, "2026-11-20T00:00:00.000Z");
  writeFileSync(new URL("../../tests/fixtures/idea_report.json", import.meta.url), JSON.stringify(report, null, 1));
});

test("rejects non-questions and too-short text", async () => {
  const claude = async () => ({ is_research_question: false, field: "", queries: [] });
  await assert.rejects(checkIdea("hello there how are you today", { claude, fetch: fakeFetch([]) }), IdeaError);
  await assert.rejects(checkIdea("short", { claude, fetch: fakeFetch([]) }), /full sentence/);
});

test("one database down still works; both down gives 503", async () => {
  const halfDown = async (url) => url.includes("openalex")
    ? { ok: false, status: 429, json: async () => ({}) }
    : { ok: true, status: 200, json: async () => EPMC };
  const r = await checkIdea("Does exercise improve memory in older adults?", { claude: fakeClaude([]), fetch: halfDown });
  assert.deepEqual(r.search.sources, ["Europe PMC"]);
  assert.match(r.search.failures[0], /OpenAlex 429/);
  const down = async () => ({ ok: false, status: 500, json: async () => ({}) });
  await assert.rejects(checkIdea("Does exercise improve memory in older adults?", { claude: fakeClaude([]), fetch: down }),
    (e) => e.status === 503);
});

test("HTTP handler: routes, token, rate limit, errors", async () => {
  const env = { GUARD: fakeGuardNS(), DATA: memKV(), ANTHROPIC_API_KEY: "k", APP_TOKEN: "t" };
  const deps = { claude: fakeClaude([]), fetch: fakeFetch([]), rateLimited: () => false };
  const post = (body, headers = { "X-App-Token": "t" }) =>
    new Request("https://w.dev/check", { method: "POST", body, headers: { "Content-Type": "application/json", ...headers } });

  assert.equal((await handle(new Request("https://w.dev/health"), env)).status, 200);
  assert.equal((await handle(new Request("https://w.dev/nope"), env)).status, 404);
  assert.equal((await handle(post("{}", {}), env, deps)).status, 401);
  assert.equal((await handle(post("not json"), env, deps)).status, 400);
  assert.equal((await handle(post(JSON.stringify({ question: "hi" })), env, deps)).status, 400);
  const ok = await handle(post(JSON.stringify({ question: "Does exercise improve memory in older adults?" })), env, deps);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal((await ok.json()).verdict, "already well researched");
  const limited = await handle(post(JSON.stringify({ question: "x" })), env, { ...deps, rateLimited: () => true });
  assert.equal(limited.status, 429);
  assert.equal((await handle(post("{}"), { APP_TOKEN: "t" }, deps)).status, 503, "no API key configured");
});

test("context: level, time and a starting paper reach the prompts; bad values fall back", async () => {
  const log = [];
  const r = await checkIdea("Does regular aerobic exercise improve memory in older adults?",
    { claude: fakeClaude(log), fetch: fakeFetch([]) },
    { level: "masters", time: "weeks", paper: { title: "Walking and memory", url: "https://doi.org/10.1/x", summary: "Walking helped." } });
  assert.match(log[0].prompt, /started from this paper: Walking and memory/);
  assert.match(log[1].prompt, /a master's student with a few weeks/);
  assert.match(log[1].prompt, /Starting paper: Walking and memory\nWhat it found: Walking helped\./);
  assert.ok(log[1].schema.includes("starter_plan"));
  assert.equal(r.starter_plan.steps.length, 3);
  assert.equal(r.builds_on, "The paper showed X; this adds Y.");
  assert.deepEqual(r.context, { level: "masters", time: "weeks", paper: { title: "Walking and memory", url: "https://doi.org/10.1/x" } });

  const plain = await checkIdea("Does regular aerobic exercise improve memory in older adults?", { claude: fakeClaude([]), fetch: fakeFetch([]) });
  assert.equal(plain.builds_on, "", "no starting paper, no builds_on");
  assert.deepEqual(plain.context, { level: "undergraduate", time: "term", paper: null });

  const bad = cleanContext({ level: "wizard", time: 5, paper: { title: "  ", url: "javascript:alert(1)" } });
  assert.deepEqual(bad, { level: "undergraduate", time: "term", paper: null });
  assert.equal(cleanContext({ paper: { title: "T", url: "javascript:alert(1)" } }).paper.url, "");
});

test("HTTP handler: a different level gets its own cached report", async () => {
  const store = new Map();
  const kv = { get: async (k, t) => (store.has(k) ? (t === "json" ? JSON.parse(store.get(k)) : store.get(k)) : null),
               put: async (k, v) => { store.set(k, v); } };
  const env = { GUARD: fakeGuardNS(), ANTHROPIC_API_KEY: "k", DATA: kv };
  const log = [];
  const deps = { claude: fakeClaude(log), fetch: fakeFetch([]), rateLimited: () => false };
  const post = (body) => new Request("https://w.dev/check", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
  const q = "Does exercise improve memory in older adults?";
  await handle(post({ question: q, level: "phd" }), env, deps);
  const again = await (await handle(post({ question: q, level: "phd" }), env, deps)).json();
  assert.equal(again.cached, true);
  const other = await (await handle(post({ question: q, level: "school" }), env, deps)).json();
  assert.ok(!other.cached, "different level is not served from the cache");
  assert.equal(other.context.level, "school");
});

test("HTTP handler: sample questions work without an account; other questions need one", async () => {
  const store = new Map();
  const kv = { get: async (k, t) => (store.has(k) ? (t === "json" ? JSON.parse(store.get(k)) : store.get(k)) : null),
               put: async (k, v) => { store.set(k, v); } };
  const env = { GUARD: fakeGuardNS(), ANTHROPIC_API_KEY: "k", DATA: kv, REQUIRE_ACCOUNT_FOR_CHECKS: "1" };
  const deps = { claude: fakeClaude([]), fetch: fakeFetch([]), rateLimited: () => false };
  const post = (body) => new Request("https://w.dev/check", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
  const sample = SAMPLE_QUESTIONS[0];
  const r1 = await handle(post({ question: sample }), env, deps);
  assert.equal(r1.status, 200);
  assert.equal((await r1.json()).sample, true);
  const r2 = await (await handle(post({ question: sample }), env, deps)).json();
  assert.equal(r2.cached, true);
  assert.equal(r2.sample, true);
  assert.ok(![...store.keys()].some((k) => k.startsWith("count:")), "samples don't use the daily allowance");
  const own = await handle(post({ question: "Does exercise improve memory in older adults?" }), env, deps);
  assert.equal(own.status, 401);
  assert.equal((await own.json()).needs_account, true);
  const tweaked = await handle(post({ question: sample, level: "phd" }), env, deps);
  assert.equal(tweaked.status, 401, "a sample with a different level is a real check");
});

test("cost controls: monthly budget, cheaper max_tokens, usage counted even on failure", async () => {
  const { costMicros, makeClaude } = await import("../src/index.js");
  assert.equal(costMicros("claude-sonnet-5-5", { input_tokens: 1_000_000, output_tokens: 100_000 }), 3_000_000);   // $2 + $1
  assert.equal(costMicros("some-new-model", { input_tokens: 1000, output_tokens: 0 }), 10_000, "unknown models priced high");

  const calls = [], spent = [];
  const fakeClient = { messages: { create: async (req) => {
    calls.push(req.max_tokens);
    return { model: "claude-sonnet-5-5", stop_reason: calls.length === 2 ? "max_tokens" : "end_turn",
             usage: { input_tokens: 1000, output_tokens: 500 }, content: [{ type: "text", text: "{}" }] };
  } } };
  const claude = makeClaude(fakeClient, "claude-sonnet-5-5", (m) => spent.push(m));
  await claude("s", "p", { type: "object" }, "low");
  await assert.rejects(claude("s", "p", { type: "object" }, "medium"), /cut off/);
  assert.deepEqual(calls, [4000, 10000]);
  assert.deepEqual(spent, [7000, 7000], "a cut-off call is still counted");

  const store = new Map();
  const kv = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); } };
  let claudeCalled = false;
  const env = { GUARD: fakeGuardNS(), ANTHROPIC_API_KEY: "k", DATA: kv, MONTHLY_BUDGET_USD: "0.1" };   // below one check's worst case
  const deps = { claude: async () => { claudeCalled = true; return {}; }, fetch: fakeFetch([]), rateLimited: () => false };
  const res = await handle(new Request("https://w.dev/check", { method: "POST", body: JSON.stringify({ question: "Does exercise improve memory in older adults?" }), headers: { "Content-Type": "application/json" } }), env, deps);
  assert.equal(res.status, 429);
  assert.match((await res.json()).error, /this month's budget/);
  assert.equal(claudeCalled, false, "no AI call once the budget is used");
});

test("signups per network are limited and feedback is stored without an email", async () => {
  const store = new Map();
  const kv = { get: async (k, t) => (store.has(k) ? (t === "json" ? JSON.parse(store.get(k)) : store.get(k)) : null),
               put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } };
  const env = { GUARD: fakeGuardNS(), DATA: kv };
  const deps = { authLimited: () => false };
  const post = (path, body) => new Request("https://w.dev" + path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4" } });
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await handle(post("/auth/signup", { email: `u${i}@example.com`, password: "a-long-password-1", consent: { terms: true, age16: true } }), env, deps)).status);
  assert.deepEqual(codes.slice(0, 3).every((c) => c === 201), true, JSON.stringify(codes));
  assert.equal(codes[3], 429);

  assert.equal((await handle(post("/feedback", { message: "hi" }), env, deps)).status, 400);
  const ok = await handle(post("/feedback", { message: "The search page is great", page: "/search.html" }), env, deps);
  assert.equal(ok.status, 200);
  const saved = [...store.keys()].filter((k) => k.startsWith("fb:"));
  assert.equal(saved.length, 1);
  assert.equal(JSON.parse(store.get(saved[0])).message, "The search page is great");
  for (let i = 0; i < 5; i++) await handle(post("/feedback", { message: "more feedback " + i }), env, deps);
  assert.equal((await handle(post("/feedback", { message: "one too many" }), env, deps)).status, 429);
});

test("the guard can't be raced: concurrent checks respect the running limit, the budget and the daily cap", async () => {
  const { GuardCore, memoryStorage } = await import("../src/guard.js");
  const env = { GUARD: fakeGuardNS(), DATA: memKV(), ANTHROPIC_API_KEY: "k", DAILY_CHECK_LIMIT: "100", MONTHLY_BUDGET_USD: "1" };
  let inFlight = 0, maxInFlight = 0, aiCalls = 0;
  const slowClaude = async (system, prompt, schema) => {
    aiCalls++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 30));
    inFlight--;
    return fakeClaude([])(system, prompt, schema);
  };
  const deps = { claude: slowClaude, fetch: fakeFetch([]), rateLimited: () => false, testSpend: 1 };
  const post = (i) => handle(new Request("https://w.dev/check", { method: "POST",
    body: JSON.stringify({ question: `Does exercise number ${i} improve memory in older adults?` }),
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": `10.0.0.${i % 250}` } }), env, deps);
  const codes = (await Promise.all(Array.from({ length: 40 }, (_, i) => post(i)))).map((r) => r.status);
  assert.ok(maxInFlight <= 3, `at most 3 checks call the AI at once (saw ${maxInFlight})`);
  assert.equal(codes.filter((c) => c === 200).length, aiCalls / 2, "every 200 is one check of 2 AI calls");
  assert.ok(codes.filter((c) => c === 503).length > 0, "the rest are told it's busy");

  // Budget: $1 with a ~$0.17 worst case per check books at most 5 at a time, whatever the concurrency.
  const g = new GuardCore(memoryStorage());
  const lim = { ip: "x", user: "", sample: false, paid: false, worstMicros: 170_000, budgetMicros: 1_000_000,
                dailyCap: 100, perUser: 2, perIpHour: 1000, maxRunning: 1000 };
  const res = await Promise.all(Array.from({ length: 20 }, () => g.reserve(lim)));
  assert.equal(res.filter((r) => r.ok).length, 5);
  // An unsettled reservation (the visitor closed the page) keeps its worst case booked.
  assert.equal((await g.usage()).spentMicros, 850_000);
  // Settling with the real cost frees the difference; a failed check with no AI call gives the slot back.
  await g.settle(res[0].id, 20_000);
  await g.settle(res[1].id, 0);
  const u = await g.usage();
  assert.equal(u.spentMicros, 850_000 - 170_000 + 20_000 - 170_000);
  assert.equal(u.today, 4);
});

test("no storage or guard means no AI call at all", async () => {
  let called = false;
  const deps = { claude: async () => { called = true; return {}; }, fetch: fakeFetch([]), rateLimited: () => false };
  const req = () => new Request("https://w.dev/check", { method: "POST", body: JSON.stringify({ question: SAMPLE_QUESTIONS[0] }), headers: { "Content-Type": "application/json" } });
  assert.equal((await handle(req(), { ANTHROPIC_API_KEY: "k" }, deps)).status, 503);
  assert.equal((await handle(req(), { ANTHROPIC_API_KEY: "k", DATA: memKV() }, deps)).status, 503);
  assert.equal(called, false);
});

const searchFetch = (urls) => async (url) => url.endsWith("/data/search.json")
  ? { ok: true, status: 200, json: async () => ({ papers: urls.map((k) => ({ k })) }) }
  : { ok: false, status: 404, json: async () => ({}) };

test("expert reviews: invited reviewers only, one review per paper, only the author can change it", async () => {
  const kv = memKV();
  await kv.put("reviewer:abc-123-xyz", JSON.stringify({ name: "PhD student in Neuroscience" }));
  await kv.put("reviewer:def-456-uvw", JSON.stringify({ name: "Lecturer in Physics" }));
  const env = { GUARD: fakeGuardNS(), DATA: kv };
  const deps = { fetch: searchFetch(["https://doi.org/10.1/a", "https://doi.org/10.1/b"]) };
  const post = (path, body, ip = "1.1.1.1") => handle(new Request("https://w.dev" + path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip } }), env, deps);
  assert.equal((await post("/review/verify", { code: "wrong-code-1" })).status, 403);
  const v = await (await post("/review/verify", { code: "abc-123-xyz" })).json();
  assert.equal(v.name, "PhD student in Neuroscience");
  assert.equal((await post("/review", { code: "abc-123-xyz", key: "https://doi.org/10.1/a", status: "flagged" })).status, 400, "a flag needs a note");
  assert.equal((await post("/review", { code: "abc-123-xyz", key: "https://evil.example/x", status: "checked" })).status, 400, "only published papers");
  assert.equal((await post("/review", { code: "abc-123-xyz", key: "https://doi.org/10.1/a", status: "checked" })).status, 200);
  assert.equal((await post("/review", { code: "abc-123-xyz", key: "https://doi.org/10.1/b", status: "flagged", note: "It was in mice, not people." })).status, 200);
  // Someone else can't clear or overwrite it
  assert.equal((await post("/review", { code: "def-456-uvw", key: "https://doi.org/10.1/a", status: "clear" })).status, 409);
  const r = await handle(new Request("https://w.dev/reviews"), env, deps);
  const all = (await r.json()).reviews;
  assert.equal(all["https://doi.org/10.1/a"].status, "checked");
  assert.equal(all["https://doi.org/10.1/a"].rid, v.rid);
  assert.equal(all["https://doi.org/10.1/b"].note, "It was in mice, not people.");
  assert.ok(!JSON.stringify(all).includes("abc-123-xyz"), "codes are never published");
  assert.equal((await post("/review", { code: "abc-123-xyz", key: "https://doi.org/10.1/a", status: "clear" })).status, 200);
  assert.equal((await (await handle(new Request("https://w.dev/reviews"), env, deps)).json()).reviews["https://doi.org/10.1/a"], undefined);
  assert.equal((await handle(new Request("https://w.dev/reviews", { method: "PUT" }), env, deps)).status, 405);
  assert.equal((await handle(new Request("https://w.dev/reviews", { method: "HEAD" }), env, deps)).status, 200);
});

test("simultaneous reviews are never lost", async () => {
  const kv = memKV();
  await kv.put("reviewer:abc-123-xyz", JSON.stringify({ name: "Reviewer" }));
  const urls = Array.from({ length: 30 }, (_, i) => `https://doi.org/10.1/p${i}`);
  const env = { GUARD: fakeGuardNS(), DATA: kv };
  const deps = { fetch: searchFetch(urls) };
  await Promise.all(urls.map((k) => handle(new Request("https://w.dev/review", { method: "POST", body: JSON.stringify({ code: "abc-123-xyz", key: k, status: "checked" }), headers: { "Content-Type": "application/json" } }), env, deps)));
  const all = (await (await handle(new Request("https://w.dev/reviews"), env, deps)).json()).reviews;
  assert.equal(Object.keys(all).length, 30);
});

test("reviewer codes can't be guessed, and a valid code is never locked out", async () => {
  const kv = memKV();
  await kv.put("reviewer:real-code-123", JSON.stringify({ name: "Reviewer" }));
  const env = { GUARD: fakeGuardNS(), DATA: kv };
  const post = (code) => handle(new Request("https://w.dev/review/verify", { method: "POST", body: JSON.stringify({ code }), headers: { "Content-Type": "application/json", "CF-Connecting-IP": "9.9.9.9" } }), env, {});
  assert.equal((await post("")).status, 400, "an empty or malformed code doesn't count as a wrong guess");
  for (let i = 0; i < 20; i++) assert.equal((await post("wrong-code-" + i)).status, 403);
  assert.equal((await post("wrong-code-x")).status, 429, "the 21st wrong code is refused");
  assert.equal((await post("real-code-123")).status, 200, "a valid code still works on that network");
});
