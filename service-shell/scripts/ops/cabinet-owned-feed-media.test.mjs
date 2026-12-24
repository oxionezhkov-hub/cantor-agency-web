import test from "node:test";
import assert from "node:assert/strict";
import {
  safeOwnedFeedImage,
  feedImageKey,
  readOwnedFeedMedia,
  fetchOwnedFeedImage,
} from "./cabinet-owned-feed-media.mjs";
const account = "aaaaaaaaaaaa",
  slug = "fixture-feed",
  secret = "only-fixture-secret";
async function signed() {
  const enc = "cDpkaXNrOi9maXh0dXJlL2ltYWdlLmpwZw";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = [
    ...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(enc))),
  ]
    .slice(0, 10)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
  return (
    "https://functions.yandexcloud.net/d4eiu56ijlg0jn5o9rch?p=" +
    encodeURIComponent("/feed/" + slug + "/img/" + sig + "/" + enc + ".jpg")
  );
}
async function fixture() {
  const url = await signed();
  const values = {
    ["feed:" + slug]: { slug, secret, avitoAccountId: account, enabled: true },
    ["feedxml:" + slug]:
      `<Ads><Ad><Id>row</Id><AvitoId>201</AvitoId><Images><Image url="${url.replaceAll("&", "&amp;")}"/></Images></Ad></Ads>`,
  };
  return {
    url,
    values,
    store: {
      async list() {
        return { keys: [{ name: "feed:" + slug }], list_complete: true };
      },
      async get(k) {
        return values[k] ?? null;
      },
    },
  };
}
test("registered account/feed and exact AvitoId produce gallery without portrait inference", async () => {
  const f = await fixture();
  const result = await readOwnedFeedMedia(f.store, account, ["201"]);
  assert.equal(result.assets.length, 1);
  assert.equal(result.assets[0].adId, "201");
  assert.equal(result.assets[0].accountId, account);
  assert.equal(result.photoCoverage["201"].kind, "owned-feed-gallery");
  assert.equal(result.photoCoverage["201"].complete, false);
  assert.equal(result.avatarUrl, undefined);
  assert.equal((await readOwnedFeedMedia(f.store, account, ["202"])).assets.length, 0);
  assert.equal(await readOwnedFeedMedia(f.store, "bbbbbbbbbbbb", ["201"]), null);
});
test("signed transport cannot cross feed scope, alter signature or choose a function", async () => {
  const f = await fixture(),
    feed = f.values["feed:" + slug];
  assert(await safeOwnedFeedImage(f.url, feed));
  assert.equal(await safeOwnedFeedImage(f.url.replace("fixture-feed", "foreign-feed"), feed), null);
  assert.equal(
    await safeOwnedFeedImage(f.url.replace("d4eiu56ijlg0jn5o9rch", "other-function"), feed),
    null,
  );
  assert.equal(await safeOwnedFeedImage("https://evil.example/photo.jpg", feed), null);
  assert.equal(await safeOwnedFeedImage(f.url, { ...feed, secret: "wrong" }), null);
});
test("fetch revalidates current feed ownership and never follows arbitrary redirects", async () => {
  const f = await fixture();
  const asset = (await readOwnedFeedMedia(f.store, account, ["201"])).assets[0];
  let calls = 0;
  const image = await fetchOwnedFeedImage(f.store, account, asset, async (url, options) => {
    calls++;
    assert.equal(options.redirect, "manual");
    assert.deepEqual(Object.keys(options.headers), ["accept"]);
    return new Response(new Uint8Array([255, 216, 255]), {
      headers: { "content-type": "image/jpeg" },
    });
  });
  assert.equal(image.type, "image/jpeg");
  assert.equal(calls, 1);
  f.values["feed:" + slug].avitoAccountId = "bbbbbbbbbbbb";
  assert.equal(
    await fetchOwnedFeedImage(f.store, account, asset, async () => {
      calls++;
    }),
    null,
  );
  assert.equal(calls, 1);
  f.values["feed:" + slug].avitoAccountId = account;
  assert.equal(
    await fetchOwnedFeedImage(
      f.store,
      account,
      asset,
      async () =>
        new Response(null, { status: 302, headers: { location: "https://evil.example/a" } }),
    ),
    null,
  );
  assert.equal(
    await fetchOwnedFeedImage(
      f.store,
      account,
      { ...asset, accountId: "bbbbbbbbbbbb" },
      async () => {
        calls++;
      },
    ),
    null,
  );
  assert.equal(calls, 1);
});
test("official autoload image route can redirect only once to a vetted image CDN", async () => {
  const f = await fixture();
  const url = "https://avito.ru/autoload/1/image?imageSlug=folder/image.jpg";
  const asset = {
    accountId: account,
    feedSlug: slug,
    adId: "201",
    url,
    key: await feedImageKey(account, slug, "201", url),
  };
  let calls = 0;
  const image = await fetchOwnedFeedImage(f.store, account, asset, async () => {
    calls++;
    return calls === 1
      ? new Response(null, {
          status: 302,
          headers: { location: "https://50.img.avito.st/image/1/image.jpg" },
        })
      : new Response(new Uint8Array([255, 216, 255]), {
          headers: { "content-type": "image/jpeg" },
        });
  });
  assert(image);
  assert.equal(calls, 2);
  assert.equal(
    await fetchOwnedFeedImage(
      f.store,
      account,
      asset,
      async () =>
        new Response(new Uint8Array(2097153), { headers: { "content-type": "image/jpeg" } }),
    ),
    null,
  );
});
test("ambiguous enabled feeds, unsigned source and cross-account mapping fail closed", async () => {
  const f = await fixture();
  f.values["feed:other-feed"] = { ...f.values["feed:" + slug], slug: "other-feed" };
  f.store.list = async () => ({
    keys: [{ name: "feed:" + slug }, { name: "feed:other-feed" }],
    list_complete: true,
  });
  assert.equal(await readOwnedFeedMedia(f.store, account, ["201"]), null);
});
test("real staff-cookie route uses its resolved workspace for the gallery renderer", async () => {
  const { cabinetApi, digest } = await import("./cabinet-admin.mjs");
  const f = await fixture();
  const asset = (await readOwnedFeedMedia(f.store, account, ["201"])).assets[0];
  const raw = "1".repeat(64);
  const expected = await digest("staff-delegation:" + (await digest(raw)) + ":" + account);
  const env = {
    CABINET_LEGACY_ACCOUNTS: f.store,
    CABINET_TASKS_PROJECTS: {
      async list() {
        return { keys: [{ name: "project:fixture" }], list_complete: true };
      },
      async get(k) {
        return k === "at:team"
          ? { users: [{ id: "owner-staff", name: "Staff", active: true }] }
          : k === "at:owners"
            ? { fixture: { userId: "owner-staff" } }
            : { id: "fixture", name: "Fixture", avitoAccountId: account, inactive: false };
      },
    },
    CABINET_ADMIN: {
      getByName(name) {
        if (name === "directory")
          return {
            async connections() {
              return [];
            },
            async staff() {
              return { activeCabinetId: account, cabinetScope: "all" };
            },
          };
        assert.equal(name, "cabinet:" + account);
        return {
          isActive: () => true,
          ownedFeedImage(token, key) {
            assert.equal(token, expected);
            return key === asset.key ? asset : null;
          },
          messengerImage() {
            return null;
          },
        };
      },
    },
  };
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(new Uint8Array([255, 216, 255]), {
      headers: { "content-type": "image/jpeg" },
    });
  };
  try {
    const url = "https://preview.example/api/cabinet/media?key=" + asset.key;
    assert.equal((await cabinetApi(new Request(url), env)).status, 401);
    assert.equal(calls, 0);
    const response = await cabinetApi(
      new Request(url, { headers: { cookie: "cantor_staff_v2=" + raw } }),
      env,
    );
    assert.equal(response.status, 200);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});
