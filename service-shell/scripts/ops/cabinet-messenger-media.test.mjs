import test from "node:test";
import assert from "node:assert/strict";
import {
  safeAvitoImage,
  observedMessengerMedia,
  newestVerifiedAvatar,
  projectMessengerMedia,
  fetchOwnedAvitoImage,
  mediaChecksum,
} from "./cabinet-messenger-media.mjs";
import { readPage } from "./cabinet-source.mjs";
const own = "101",
  ad = "201",
  photo = "https://50.img.avito.st/image/1/fixture.jpg",
  portrait = "https://www.avito.st/image/1/portrait.jpg",
  other = "https://www.avito.st/image/1/customer.jpg";
function chat() {
  return {
    id: "chat-one",
    context: {
      type: "item",
      value: {
        id: Number(ad),
        user_id: Number(own),
        images: { count: 8, main: { "140x105": photo } },
      },
    },
    users: [
      { id: 202, public_user_profile: { user_id: 202, avatar: { default: other } } },
      {
        id: Number(own),
        public_user_profile: { user_id: Number(own), avatar: { default: portrait } },
      },
    ],
  };
}
test("exact owner identity selects own portrait, never the first customer avatar", async () => {
  const raw = chat();
  const media = await observedMessengerMedia(raw, own, 0);
  assert.equal(media.avatar.url, portrait);
  assert.equal(media.thumbnail.itemId, ad);
  assert.equal(media.thumbnail.reportedCount, 8);
  assert.equal(media.observedAt, "1970-01-01T00:00:00.000Z");
  const result = projectMessengerMedia([{ itemId: ad, ownedMedia: media }], [ad], own);
  assert.equal(result.avatar.url, portrait);
  assert.equal(result.thumbs[ad].url, photo);
  assert.equal(Object.keys(result.thumbs).length, 1);
  assert.equal(
    projectMessengerMedia([{ itemId: ad, ownedMedia: media }], [], own).thumbs[ad],
    undefined,
  );
  assert.equal(
    projectMessengerMedia([{ itemId: ad, ownedMedia: media }], [ad], "303").assets.size,
    0,
  );
});
test("hashed, absent and contradictory user IDs never become a tutor portrait", async () => {
  for (const modify of [
    (c) => {
      c.users[1].id = "hashed-owner";
    },
    (c) => {
      delete c.users[1].id;
    },
    (c) => {
      c.users[1].public_user_profile.user_id = 404;
    },
    (c) => {
      c.users = c.users.slice(0, 1);
    },
    (c) => {
      c.users[1].public_user_profile.avatar.default =
        "https://www.avito.st/stub_avatars/A/avatar.png";
    },
  ]) {
    const raw = chat();
    modify(raw);
    assert.equal((await observedMessengerMedia(raw, own))?.avatar, undefined);
  }
});
test("thumbnail requires item context, exact owner AND owned catalog ID", async () => {
  for (const modify of [
    (c) => {
      c.context.type = "user";
    },
    (c) => {
      delete c.context.value.user_id;
    },
    (c) => {
      c.context.value.user_id = 202;
    },
    (c) => {
      c.context.value.id = "hash";
    },
    (c) => {
      c.context.value.images.main = { "640x480": photo };
    },
  ]) {
    const raw = chat();
    modify(raw);
    assert.equal((await observedMessengerMedia(raw, own))?.thumbnail, undefined);
  }
  const media = await observedMessengerMedia(chat(), own);
  assert.equal(
    projectMessengerMedia([{ itemId: "different", ownedMedia: media }], [ad], own).assets.size,
    1,
  );
  assert.equal(
    projectMessengerMedia([{ itemId: ad, ownedMedia: media }], [ad], "303").avatar,
    null,
  );
});
test("URL allowlist denies arbitrary hosts, API paths, credentials, ports, redirects and active types", async () => {
  for (const u of [
    "http://www.avito.st/image/a",
    "https://api.avito.ru/image/a",
    "https://www.avito.st.evil.example/image/a",
    "https://www.avito.st:8443/image/a",
    "https://user:pass@www.avito.st/image/a",
    "https://www.avito.st/api/a",
    "https://127.0.0.1/image/a",
    "https://www.avito.st/image/a?url=https://evil.example",
    "https://www.avito.st/image/a#x",
  ])
    assert.equal(safeAvitoImage(u), null);
  const media = await observedMessengerMedia(chat(), own);
  const asset = projectMessengerMedia([{ itemId: ad, ownedMedia: media }], [ad], own).assets.get(
    media.avatar.key,
  );
  let calls = 0;
  assert.equal(
    await fetchOwnedAvitoImage({ ...asset, ownerId: "303" }, () => {
      calls++;
    }),
    null,
  );
  assert.equal(calls, 0);
  for (const response of [
    new Response("", { status: 302, headers: { location: "https://evil.example" } }),
    new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }),
    new Response("", { headers: { "content-type": "image/jpeg", "content-length": "2097153" } }),
  ]) {
    assert.equal(
      await fetchOwnedAvitoImage(asset, async (u, init) => {
        assert.equal(init.redirect, "manual");
        assert.deepEqual(Object.keys(init.headers), ["accept"]);
        return response;
      }),
      null,
    );
  }
  assert.equal(await mediaChecksum(own, "avatar", null, portrait), media.avatar.key);
});
test("proxy bounds streamed content and accepts only a verified receipt asset", async () => {
  const media = await observedMessengerMedia(chat(), own);
  const asset = projectMessengerMedia([{ itemId: ad, ownedMedia: media }], [ad], own).assets.get(
    media.thumbnail.key,
  );
  const result = await fetchOwnedAvitoImage(
    asset,
    async () =>
      new Response(new Uint8Array([255, 216, 255]), { headers: { "content-type": "image/jpeg" } }),
  );
  assert.deepEqual([...result.body], [255, 216, 255]);
  assert.equal(
    await fetchOwnedAvitoImage(
      asset,
      async () =>
        new Response(new Uint8Array(2097153), { headers: { "content-type": "image/jpeg" } }),
    ),
    null,
  );
});
test("existing Messenger list call retains safe evidence without any additional API calls", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (u) => {
    calls++;
    assert.equal(u, "https://api.avito.ru/messenger/v2/accounts/101/chats?limit=25&offset=0");
    return Response.json({
      chats: [
        {
          ...chat(),
          created: 1700000000,
          last_message: { id: "m", created: 1700000000, type: "text", content: { text: "" } },
        },
      ],
    });
  };
  try {
    const result = await readPage(
      { CABINET_SOURCE_MODE: "avito" },
      { value: "fixture" },
      own,
      "chats",
      0,
    );
    assert.equal(calls, 1);
    assert.equal(result.items[0].ownedMedia.avatar.url, portrait);
  } finally {
    globalThis.fetch = original;
  }
});
test("authenticated media route resolves only its cabinet and never proxies a caller URL", async () => {
  const { cabinetApi } = await import("./cabinet-admin.mjs");
  const raw = await observedMessengerMedia(chat(), own);
  const asset = projectMessengerMedia([{ itemId: ad, ownedMedia: raw }], [ad], own).assets.get(
    raw.thumbnail.key,
  );
  const original = globalThis.fetch;
  let calls = 0,
    stubCalls = 0;
  const env = {
    CABINET_ADMIN: {
      getByName(name) {
        assert.equal(name, "cabinet:aaaaaaaaaaaa");
        return {
          ownedFeedImage() {
            return null;
          },
          messengerImage(_token, key) {
            stubCalls++;
            return key === asset.key ? asset : null;
          },
        };
      },
    },
  };
  const headers = { cookie: "cantor_test_session=aaaaaaaaaaaa." + "1".repeat(64) };
  globalThis.fetch = async () => {
    calls++;
    return new Response(new Uint8Array([255, 216, 255]), {
      headers: { "content-type": "image/jpeg" },
    });
  };
  try {
    const base = "https://preview.example/api/cabinet/media?key=";
    assert.equal((await cabinetApi(new Request(base + asset.key), env)).status, 401);
    assert.equal(calls, 0);
    assert.equal(
      (
        await cabinetApi(
          new Request(base + asset.key + "&url=https://evil.example", { headers }),
          env,
        )
      ).status,
      404,
    );
    assert.equal(stubCalls, 0);
    assert.equal(
      (await cabinetApi(new Request(base + "f".repeat(64), { headers }), env)).status,
      404,
    );
    assert.equal(calls, 0);
    const image = await cabinetApi(new Request(base + asset.key, { headers }), env);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/jpeg");
    assert.equal(image.headers.get("cache-control"), "private, no-store");
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});
test("canonical official self profile URL proves the owner when numeric IDs are absent or nonnumeric", async () => {
  const self = "https://www.avito.ru/user/0123456789abcdef0123456789abcdef/profile";
  const raw = chat();
  raw.users[1].id = "opaque";
  raw.users[1].public_user_profile.user_id = "opaque";
  raw.users[1].public_user_profile.url = "https://avito.ru/user/0123456789abcdef0123456789abcdef/";
  assert.equal((await observedMessengerMedia(raw, own, 0, self)).avatar.url, portrait);
  assert.equal(
    (await observedMessengerMedia(raw, own, 0, self)).avatar.proof,
    "official-self-profile-url",
  );
  assert.equal((await observedMessengerMedia(raw, own, 0, null)).avatar, undefined);
  raw.users[1].id = 999;
  assert.equal((await observedMessengerMedia(raw, own, 0, self)).avatar, undefined);
  raw.users[1].id = "opaque";
  raw.users[1].public_user_profile.url =
    "https://www.avito.ru/user/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/profile";
  assert.equal((await observedMessengerMedia(raw, own, 0, self)).avatar, undefined);
});
test("numeric owner ID does not override a contradictory self profile URL", async () => {
  const raw = chat();
  raw.users[1].public_user_profile.url =
    "https://www.avito.ru/user/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/profile";
  assert.equal(
    (
      await observedMessengerMedia(
        raw,
        own,
        0,
        "https://www.avito.ru/user/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/profile",
      )
    ).avatar,
    undefined,
  );
});

test("verified avatar survives omitted chat data, and explicit removal and replacement win", async () => {
  const valid = await observedMessengerMedia(chat(), own, Date.parse("2026-12-01"));
  const old = [{ itemId: ad, ownedMedia: valid }];
  const saved = newestVerifiedAvatar(old, own);
  assert.equal(projectMessengerMedia([], [ad], own, saved).avatar.url, valid.avatar.url);
  assert.equal(projectMessengerMedia([], [ad], "303", saved).avatar, null);

  const omitted = chat();
  delete omitted.users[1].public_user_profile.avatar;
  const missing = await observedMessengerMedia(omitted, own, Date.parse("2026-12-02"));
  assert.equal(
    projectMessengerMedia([{ ownedMedia: missing }], [ad], own, saved).avatar.key,
    valid.avatar.key,
  );

  omitted.users[1].public_user_profile.avatar = null;
  const removed = await observedMessengerMedia(omitted, own, Date.parse("2026-12-03"));
  const tombstone = newestVerifiedAvatar([{ ownedMedia: removed }], own, saved);
  assert.equal(projectMessengerMedia(old, [ad], own, tombstone).avatar, null);
  const updated = chat();
  updated.users[1].public_user_profile.avatar.default =
    "https://www.avito.st/image/1/replacement.jpg";
  const fresh = await observedMessengerMedia(updated, own, Date.parse("2026-12-04"));
  assert.notEqual(
    projectMessengerMedia([{ ownedMedia: fresh }], [ad], own, tombstone).avatar.key,
    valid.avatar.key,
  );
});

test("tracking URLs do not invalidate exact numeric ownership or override a conflicting official profile", async () => {
  const owned = "https://www.avito.ru/user/" + "a".repeat(32) + "/profile";
  const raw = chat();
  raw.users[1].public_user_profile.url = owned + "?src=messenger";
  assert((await observedMessengerMedia(raw, own, Date.now(), owned))?.avatar);
  raw.users[1].public_user_profile.url = "https://www.avito.ru/messages";
  assert((await observedMessengerMedia(raw, own, Date.now(), owned))?.avatar);
  raw.users[1].public_user_profile.url = "https://www.avito.ru/user/" + "b".repeat(32);
  assert.equal((await observedMessengerMedia(raw, own, Date.now(), owned))?.avatar, undefined);
});
