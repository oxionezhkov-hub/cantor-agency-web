import {
  hasUnsupportedProfileCharacters,
  TUTOR_PROFILE_FIELDS,
} from "../../src/features/service/tutor-profile-model.ts";

const PROFILE_KEY = "tutor-profile:6c974a5d5326:v1";
const MAX_BYTES = 48 * 1024;

function profileValues(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== TUTOR_PROFILE_FIELDS.length
  )
    return null;
  const fields = {};
  for (const { key, limit } of TUTOR_PROFILE_FIELDS) {
    if (
      !Object.hasOwn(value, key) ||
      typeof value[key] !== "string" ||
      value[key].length > limit ||
      hasUnsupportedProfileCharacters(value[key])
    )
      return null;
    fields[key] = value[key].trim();
  }
  return fields;
}

export async function readTutorProfile(env) {
  if (!env.DEMO_DATA) return { editable: false };
  try {
    const saved = await env.DEMO_DATA.get(PROFILE_KEY, "json");
    if (saved === null) return { editable: true };
    const fields = profileValues(saved);
    return fields ? { editable: true, fields } : { editable: false };
  } catch {
    return { editable: false };
  }
}

async function parseRequest(request) {
  const stream = request.body?.getReader();
  if (!stream) return null;
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await stream.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_BYTES) {
      await stream.cancel();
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
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return profileValues(JSON.parse(text));
}

export async function saveTutorProfile(request, env, headers) {
  const respond = (status, error) => Response.json({ error }, { status, headers });
  const url = new URL(request.url);
  if (request.method !== "PUT")
    return Response.json(
      { error: "method_not_allowed" },
      { status: 405, headers: { ...headers, allow: "PUT" } },
    );
  if (request.headers.get("origin") !== url.origin) return respond(403, "invalid_origin");
  if (url.search) return respond(400, "invalid_query");
  if (!/^application\/json(?:\s*;|$)/iu.test(request.headers.get("content-type") || ""))
    return respond(415, "invalid_content_type");
  if (Number(request.headers.get("content-length")) > MAX_BYTES)
    return respond(413, "body_too_large");
  if (!env.DEMO_DATA) return respond(503, "storage_unavailable");
  let fields;
  try {
    fields = await parseRequest(request);
  } catch {
    return respond(400, "invalid_profile");
  }
  if (!fields) return respond(400, "invalid_profile");
  try {
    await env.DEMO_DATA.put(PROFILE_KEY, JSON.stringify(fields));
    return Response.json(fields, { headers });
  } catch {
    return respond(503, "storage_unavailable");
  }
}
