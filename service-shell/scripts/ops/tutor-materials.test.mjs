import assert from "node:assert/strict";
import test from "node:test";
import worker from "./preview-worker.mjs";
import { imageSessionCookie } from "./demo-session.mjs";

const origin = "https://preview.test";
const route = `${origin}/api/demo/tutor-materials`;
const secret = "0123456789abcdef".repeat(4);
const png = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=",
    "base64",
  ),
);

async function fixture() {
  const records = new Map([
    ["image:legacy-image", {}],
    ["snapshot", {}],
  ]);
  const env = {
    DEMO_PASSWORD_SHA256: secret,
    DEMO_DATA: {
      async getWithMetadata(name) {
        return records.get(name) || { value: null, metadata: null };
      },
      async list({ prefix }) {
        return {
          list_complete: true,
          keys: [...records]
            .filter(([name]) => name.startsWith(prefix))
            .map(([name, { metadata }]) => ({ name, metadata })),
        };
      },
      async put(name, value, { metadata }) {
        records.set(name, { value, metadata });
      },
      async delete(name) {
        records.delete(name);
      },
    },
  };
  const cookie = (await imageSessionCookie(secret)).split(";")[0];
  return {
    records,
    cookie,
    fetch: (url = route, request) => worker.fetch(new Request(url, request), env),
  };
}

const upload = (
  cookie,
  { kind = "photo", type = "image/png", body = png, source = origin } = {},
) => ({
  method: "POST",
  headers: {
    cookie,
    origin: source,
    "content-type": type,
    "x-material-kind": kind,
    "x-material-name": encodeURIComponent("Материал.png"),
  },
  body,
});

test("protected materials persist independently and private asset bytes require authentication", async () => {
  const { fetch, records, cookie } = await fixture();
  assert.equal((await fetch()).status, 401);
  assert.equal((await fetch(route, upload(""))).status, 401);
  assert.equal((await fetch(route, upload(cookie, { source: "https://other.test" }))).status, 403);
  const saved = await Promise.all([
    fetch(route, upload(cookie)),
    fetch(route, upload(cookie, { kind: "review" })),
  ]);
  assert.deepEqual(
    saved.map((response) => response.status),
    [201, 201],
  );
  const [photo, review] = await Promise.all(saved.map((response) => response.json()));
  assert.notEqual(photo.id, review.id);
  const listing = await fetch(route, { headers: { cookie } });
  assert.equal(listing.headers.get("cache-control"), "no-store, private");
  const { materials } = await listing.json();
  assert.deepEqual(new Set(materials.map(({ kind }) => kind)), new Set(["photo", "review"]));
  const file = `${route}?id=${photo.id}`;
  assert.equal((await fetch(file)).status, 401);
  const image = await fetch(file, { headers: { cookie } });
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.equal(image.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), png);
  assert.equal((await fetch(file, { method: "DELETE", headers: { cookie } })).status, 403);
  assert.equal((await fetch(file, { method: "DELETE", headers: { cookie, origin } })).status, 204);
  assert.equal((await fetch(file, { headers: { cookie } })).status, 404);
  assert.equal(records.size, 3);
  assert(records.has("image:legacy-image") && records.has("snapshot"));
});

test("only credentials accept PDF and active or disguised files are rejected", async () => {
  const { fetch, cookie } = await fixture();
  assert.equal(
    (await fetch(route, upload(cookie, { type: "image/svg+xml", body: "<svg/>" }))).status,
    415,
  );
  assert.equal((await fetch(route, upload(cookie, { body: "fake PNG" }))).status, 415);
  assert.equal(
    (await fetch(route, upload(cookie, { body: new Uint8Array(8 * 1024 * 1024 + 1) }))).status,
    413,
  );
  assert.equal((await fetch(`${route}?account=alternative`, { headers: { cookie } })).status, 400);
  const pdf = { type: "application/pdf", body: "%PDF-1.6\n" };
  assert.equal((await fetch(route, upload(cookie, pdf))).status, 415);
  const saved = await fetch(route, upload(cookie, { ...pdf, kind: "credential" }));
  assert.equal(saved.status, 201);
  const { id } = await saved.json();
  assert.equal(
    (await fetch(`${route}?id=${id}`, { headers: { cookie } })).headers.get("content-disposition"),
    "attachment",
  );
});
