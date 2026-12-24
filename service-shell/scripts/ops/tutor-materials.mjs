import { passwordAuthorized, sessionAuthorized } from "./demo-session.mjs";

// A private, fixed-account namespace. Each upload is an independent KV record so
// concurrent additions never overwrite one another or the saved Avito snapshot.
const prefix = "tutor-material:6c974a5d5326:v1:";
const maxBytes = 8 * 1024 * 1024;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const kinds = new Set(["photo", "credential", "review"]);
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

function hasSignature(bytes, type) {
  const at = (offset, signature) => signature.every((byte, i) => bytes[offset + i] === byte);
  switch (type) {
    case "image/jpeg":
      return at(0, [0xff, 0xd8, 0xff]);
    case "image/png":
      return at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/webp":
      return at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50]);
    case "application/pdf":
      return at(0, [0x25, 0x50, 0x44, 0x46, 0x2d]);
  }
  return false;
}

async function readUpload(request) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function tutorMaterials(request, env, privateHeaders) {
  const headers = { ...privateHeaders, vary: "cookie, x-demo-password" };
  const status = (error, code) => Response.json({ error }, { status: code, headers });
  if (
    !(await sessionAuthorized(request, env.DEMO_PASSWORD_SHA256)) &&
    !(await passwordAuthorized(request, env.DEMO_PASSWORD_SHA256))
  ) {
    return status("unauthorized", 401);
  }
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (
    [...url.searchParams.keys()].some((key) => key !== "id") ||
    url.searchParams.getAll("id").length > 1 ||
    (id !== null && !idPattern.test(id))
  ) {
    return status("invalid_query", 400);
  }
  if (!["GET", "POST", "DELETE"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { ...headers, allow: "GET, POST, DELETE" } });
  }
  if (request.method !== "GET" && request.headers.get("origin") !== url.origin) {
    return status("invalid_origin", 403);
  }
  const store = env.DEMO_DATA;
  if (!store) return status("storage_unavailable", 503);
  try {
    if (request.method === "GET" && id) {
      const { value, metadata } = await store.getWithMetadata(prefix + id, "arrayBuffer");
      if (!value || !metadata) return status("not_found", 404);
      return new Response(value, {
        headers: {
          ...headers,
          "content-type": metadata.type,
          "content-disposition": metadata.type === "application/pdf" ? "attachment" : "inline",
          "content-security-policy": "sandbox; default-src 'none'",
          "cross-origin-resource-policy": "same-origin",
        },
      });
    }
    if (request.method === "GET") {
      const materials = [];
      let cursor;
      do {
        const page = await store.list({ prefix, cursor });
        for (const { name, metadata } of page.keys) {
          if (metadata) materials.push({ id: name.slice(prefix.length), ...metadata });
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      materials.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return Response.json({ materials }, { headers });
    }
    if (request.method === "DELETE") {
      if (!id) return status("invalid_query", 400);
      await store.delete(prefix + id);
      return new Response(null, { status: 204, headers });
    }
    if (id) return status("invalid_query", 400);
    const kind = request.headers.get("x-material-kind");
    const type = request.headers.get("content-type");
    if (
      !kinds.has(kind) ||
      (!imageTypes.has(type) && !(kind === "credential" && type === "application/pdf"))
    ) {
      return status("unsupported_file", 415);
    }
    let name;
    try {
      name = decodeURIComponent(request.headers.get("x-material-name") || "").trim();
      if (!name || name.length > 150 || /[\p{Cc}]/u.test(name)) return status("invalid_name", 400);
    } catch {
      return status("invalid_name", 400);
    }
    if (Number(request.headers.get("content-length")) > maxBytes)
      return status("file_too_large", 413);
    const bytes = await readUpload(request);
    if (!bytes) return status("file_too_large", 413);
    if (!hasSignature(bytes, type)) return status("unsupported_file", 415);
    const materialId = crypto.randomUUID();
    const metadata = { kind, type, name, createdAt: new Date().toISOString() };
    await store.put(prefix + materialId, bytes.buffer, { metadata });
    return Response.json({ id: materialId, ...metadata }, { status: 201, headers });
  } catch {
    return status("storage_unavailable", 503);
  }
}
