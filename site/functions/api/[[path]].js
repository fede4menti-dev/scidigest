// /api/<anything> -> the Idea Check worker (service binding IDEA), same path without "/api".
// Keeps the site and its API on one address, so no other host is ever shown to visitors.
export async function onRequest({ request, env }) {
  if (!env.IDEA) {
    return new Response(JSON.stringify({ error: "Idea Check isn't connected yet." }),
      { status: 503, headers: { "Content-Type": "application/json" } });
  }
  const url = new URL(request.url);
  const target = new URL((url.pathname.replace(/^\/api/, "") || "/") + url.search, "https://idea-checker.internal");
  const hasBody = !["GET", "HEAD"].includes(request.method);
  return env.IDEA.fetch(new Request(target, {
    method: request.method,
    headers: request.headers,
    body: hasBody ? await request.arrayBuffer() : undefined,
    redirect: "manual",
  }));
}
