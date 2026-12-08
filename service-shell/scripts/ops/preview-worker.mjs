import { isCommentRoute, workspaceComments } from "./workspace-comments.mjs";
import { cabinetApi, cabinetIdentity, isCabinetApi, hasCabinetSession, fail } from "./cabinet-admin.mjs";
import {liveRead} from "./avito-live.mjs";
import { avitoAudit } from "./avito-audit.mjs";
import { aiManager } from "./ai-manager.mjs";
import { readDobrynina } from "./dobrynina-source.mjs";
import { passwordAuthorized, imageSessionCookie, sessionAuthorized } from "./demo-session.mjs";
import { campaignSuggestion } from "./campaign-ai.mjs";
import { readTutorProfile, saveTutorProfile } from "./tutor-profile.mjs";
import { tutorMaterials } from "./tutor-materials.mjs";
// Workspace edits use fixed preview KV keys. Avito remains read-only.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (isCommentRoute(path)) return workspaceComments(request, env, cabinetIdentity);
    if (path === "/api/cabinet/campaign/suggest") {
      const identity = await cabinetIdentity(request, env);
      if (!identity || identity.role !== "tester" || identity.mustChangePassword) return fail("unauthorized", 401);
      if (identity.sandbox) return fail("sandbox_has_no_avito", 409);
      return campaignSuggestion(request, env, identity);
    }

    if (isCabinetApi(path)) {
      try { return await cabinetApi(request, env); }
      catch { return fail("cabinet_unavailable", 503); }
    }
    if (env.CABINET_ADMIN && (path.startsWith("/api/demo/") || path === "/api/campaign/suggest") &&
        (env.CABINET_SOURCE_MODE === "synthetic" || env.CABINET_SOURCE_MODE === "avito" || hasCabinetSession(request))) {
      return fail("cabinet_scope_required", 403);
    }
    if (path === "/api/demo/live") return liveRead(request,env);
    if (path === "/api/demo/avito-audit") return avitoAudit(request, env);
    if (path === "/api/demo/campaign/suggest" || path === "/api/campaign/suggest") return campaignSuggestion(request, env);
    const headers = {
      "x-robots-tag": "noindex, nofollow",
      "x-content-type-options": "nosniff",
      "referrer-policy": ["/cabinet","/staff"].includes(path) ? "no-referrer" : "strict-origin-when-cross-origin",
    };
    if (path.startsWith("/api/demo/")) {
      const privateHeaders = {
        ...headers,
        "cache-control": "no-store, private",
        vary: "cookie, x-demo-password",
      };
      if (path === "/api/demo/tutor-materials") return tutorMaterials(request, env, privateHeaders);
      if (path === "/api/demo/ai-manager") {
        if (!(await passwordAuthorized(request, env.DEMO_PASSWORD_SHA256)) && !(await sessionAuthorized(request, env.DEMO_PASSWORD_SHA256))) return Response.json({error:"unauthorized"},{status:401,headers:privateHeaders});
        return aiManager(request,env,privateHeaders);
      }
      if (path === "/api/demo/tutor-profile") {
        if (!(await sessionAuthorized(request, env.DEMO_PASSWORD_SHA256)))
          return Response.json({ error: "unauthorized" }, { status: 401, headers: privateHeaders });
        return saveTutorProfile(request, env, privateHeaders);
      }
      if (request.method !== "GET")
        return Response.json(
          { error: "read_only" },
          { status: 405, headers: { ...privateHeaders, allow: "GET" } },
        );
      const imageRequest = path === "/api/demo/image";
      if (
        !(await passwordAuthorized(request, env.DEMO_PASSWORD_SHA256)) &&
        !(await sessionAuthorized(request, env.DEMO_PASSWORD_SHA256))
      )
        return Response.json({ error: "unauthorized" }, { status: 401, headers: privateHeaders });
      if (!["/api/demo/bootstrap", "/api/demo/chat", "/api/demo/image"].includes(path))
        return Response.json({ error: "not_found" }, { status: 404, headers: privateHeaders });
      if (path === "/api/demo/bootstrap" && url.search)
        return Response.json({ error: "invalid_query" }, { status: 400, headers: privateHeaders });
      const id = url.searchParams.get("id");
      if (
        path === "/api/demo/chat" &&
        (!id || id.length > 150 || [...url.searchParams.keys()].some((k) => k !== "id"))
      )
        return Response.json({ error: "invalid_query" }, { status: 400, headers: privateHeaders });
      try {
        if (imageRequest) {
          const key = url.searchParams.get("key");
          const adId = url.searchParams.get("adId");
          const index = url.searchParams.get("index");
          if ([...url.searchParams.keys()].some((k) => !["adId", "index", "key"].includes(k)))
            return Response.json({ error: "invalid_query" }, { status: 400, headers: privateHeaders });
          let imageKey = key;
          if (!key && /^\d+$/.test(adId || "") && /^\d{1,2}$/.test(index || "")) {
            const data = await readDobrynina(env);
            const imageUrl = data.ads.find((a) => a.id === adId)?.photos?.[Number(index)];
            if (!imageUrl) return new Response(null, { status: 404, headers: privateHeaders });
            const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(imageUrl));
            imageKey = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
          }
          if (!/^[a-f0-9]{64}$/.test(imageKey || "") || (key && (adId || index)))
            return Response.json({ error: "invalid_query" }, { status: 400, headers: privateHeaders });
          const image = await env.DEMO_DATA.get(`image:${imageKey}`, "arrayBuffer");
          if (!image) return new Response(null, { status: 404, headers: privateHeaders });
          return new Response(image, { headers: { ...privateHeaders, "content-type": "image/jpeg", "cache-control": "private, max-age=3600" } });
        }

        const data = await readDobrynina(env, path === "/api/demo/chat" ? id : null);
        if (path === "/api/demo/bootstrap") {
          privateHeaders["set-cookie"] = await imageSessionCookie(env.DEMO_PASSWORD_SHA256);
          const localAvatar = async (source) => {
            if (!source || !source.startsWith("https://")) return "";
            const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
            const key = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
            return `${url.origin}/api/demo/image?key=${key}`;
          };
          data.live = {};
          data.tutorProfile = await readTutorProfile(env);
          data.chats = data.chats.map(({messages,...chat})=>{const last=(messages||[]).at(-1);return {...chat,lastText:chat.lastText||last?.text||"",lastAuthor:chat.lastAuthor||last?.author,lastMessageId:last?.id};});
          data.tutorAvatarUrl = await localAvatar(data.tutorAvatarUrl);
          await Promise.all(data.chats.map(async (chat) => {
            chat.avatarUrl = await localAvatar(chat.avatarUrl);
          }));
        }
        return Response.json(data || { error: "not_found" }, {
          status: data ? 200 : 404,
          headers: privateHeaders,
        });
      } catch {
        return Response.json(
          { error: "source_unavailable" },
          { status: 503, headers: privateHeaders },
        );
      }
    }
    if (path.startsWith("/api/") || path.startsWith("/_serverFn")) {
      return Response.json(
        {
          error: "preview_only",
          message: "Этот маршрут недоступен в превью.",
        },
        { status: 503, headers: { ...headers, "cache-control": "no-store" } },
      );
    }
    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    if (response.headers.get("content-type")?.includes("text/html") || path === "/__preview.json")
      response.headers.set("cache-control", "no-store");
    return response;
  },
};
