import worker from "./preview-worker.mjs";
export { CabinetStorage } from "./cabinet-storage.mjs";

const site = "https://cantor.agency";
const live = "cantor-cabinets-live.oxion-ezhkov.workers.dev";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== live) return worker.fetch(request, env);
    if (!url.pathname.startsWith("/api/")) {
      const page = /^\/(admin(\/(comments|staff|checklist))?|staff|cabinet)$/.test(url.pathname)
        ? url.pathname : "";
      return Response.redirect(site + "/app" + page + url.search, 302);
    }
    const origin = request.headers.get("origin");
    if (origin !== site) {
      if (origin || request.headers.get("sec-fetch-site") === "cross-site")
        return new Response("Forbidden", { status: 403 });
      return worker.fetch(request, env);
    }
    const cors = {
      "Access-Control-Allow-Origin": site,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "content-type, x-demo-password",
      "Cache-Control": "private, no-store",
      Vary: "Origin, Cookie",
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    // The inner same-origin handlers only receive requests from the exact approved site.
    const forwarded = new Request(request);
    forwarded.headers.set("origin", url.origin);
    forwarded.headers.delete("sec-fetch-site");
    const result = await worker.fetch(forwarded, env);
    const headers = new Headers(result.headers);
    for (const [name, value] of Object.entries(cors)) headers.set(name, value);
    headers.delete("set-cookie");
    const cookies = result.headers.getSetCookie?.() ?? result.headers.getAll("Set-Cookie");
    for (const cookie of cookies) {
      headers.append("Set-Cookie", cookie.replace(/SameSite=\w+/i, "SameSite=None") + "; Partitioned");
    }
    return new Response(result.body, { status: result.status, headers });
  },
};
