import { parseOwnedFeedRows, joinOwnedFeedRows } from "./cabinet-owned-feed-rows.mjs";
import { safeAvitoImage } from "./cabinet-messenger-media.mjs";
const proxy = "https://functions.yandexcloud.net/d4eiu56ijlg0jn5o9rch";
const validAccount = (v) => typeof v === "string" && /^[a-f0-9]{12}$/.test(v);
const validSlug = (v) => typeof v === "string" && /^[a-z0-9-]{4,60}$/.test(v);
export async function feedImageKey(accountId, feedSlug, adId, url) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(
          JSON.stringify(["cantor-owned-feed-image-v1", accountId, feedSlug, adId, url]),
        ),
      ),
    ),
  ]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
async function signature(secret, value) {
  if (typeof secret !== "string" || !secret || secret.length > 512) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)),
  );
  return [...bytes.slice(0, 10)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export async function safeOwnedFeedImage(raw, feed) {
  if (typeof raw !== "string" || raw.length > 2048 || !validSlug(feed?.slug)) return null;
  const cdn = safeAvitoImage(raw);
  if (cdn) return cdn;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash) return null;
  if (
    ["avito.ru", "www.avito.ru"].includes(u.hostname) &&
    u.pathname === "/autoload/1/image" &&
    u.searchParams.size === 1 &&
    u.searchParams.has("imageSlug")
  ) {
    const slug = u.searchParams.get("imageSlug");
    return /^[A-Za-z0-9_./-]{1,1024}$/.test(slug) && !/(^|\/)\.\.?(\/|$)/.test(slug)
      ? u.href
      : null;
  }
  if (u.origin + u.pathname !== proxy || u.searchParams.size !== 1 || !u.searchParams.has("p"))
    return null;
  const path = u.searchParams.get("p");
  const match = path.match(
    /^\/feed\/([a-z0-9-]{4,60})\/img\/([a-f0-9]{20})\/([A-Za-z0-9_-]{1,1500})\.(jpg|jpeg|png|webp|heic)$/,
  );
  if (!match || match[1] !== feed.slug || match[2] !== (await signature(feed.secret, match[3])))
    return null;
  return u.href;
}
async function linkedFeed(store, accountId) {
  if (!store || !validAccount(accountId)) return null;
  const matches = [];
  let cursor;
  for (let page = 0; page < 4; page++) {
    const listing = await store.list({ prefix: "feed:", limit: 50, cursor });
    for (let i = 0; i < listing.keys.length; i += 4) {
      const rows = await Promise.all(
        listing.keys
          .slice(i, i + 4)
          .map(({ name }) =>
            /^feed:[a-z0-9-]{4,60}$/.test(name) ? store.get(name, "json") : null,
          ),
      );
      for (const row of rows)
        if (row?.avitoAccountId === accountId && row.enabled === true && validSlug(row.slug))
          matches.push(row);
    }
    if (listing.list_complete) return matches.length === 1 ? matches[0] : null;
    if (!listing.cursor) return null;
    cursor = listing.cursor;
  }
  return null;
}
export async function readOwnedFeedMedia(store, accountId, ownedAdIds, mapping) {
  const feed = await linkedFeed(store, accountId);
  if (!feed) return null;
  const xml = await store.get("feedxml:" + feed.slug);
  if (typeof xml !== "string") return null;
  const parsed = parseOwnedFeedRows(xml),
    joined = joinOwnedFeedRows(parsed, accountId, ownedAdIds, mapping);
  const assets = [],
    adPhotos = {},
    photoCoverage = {};
  let rejected = 0,
    capped = false;
  for (const row of joined.rows.slice(0, 100)) {
    const urls = [];
    for (const value of row.imageUrls) {
      if (assets.length >= 200) {
        capped = true;
        break;
      }
      const url = await safeOwnedFeedImage(value, feed);
      if (!url) {
        rejected++;
        continue;
      }
      const key = await feedImageKey(accountId, feed.slug, row.adId, url);
      assets.push({
        accountId,
        feedSlug: feed.slug,
        adId: row.adId,
        url,
        key,
        kind: "owned-feed-gallery",
        proof: row.proof,
      });
      urls.push("/api/cabinet/media?key=" + key);
    }
    if (urls.length) {
      adPhotos[row.adId] = urls;
      photoCoverage[row.adId] = {
        kind: "owned-feed-gallery",
        complete: false,
        reportedCount: row.reportedImageCount,
        acceptedCount: urls.length,
        proof: row.proof,
      };
    }
  }
  return {
    assets,
    adPhotos,
    photoCoverage,
    coverage: {
      source: "linked-owned-feed",
      matchedAds: Object.keys(adPhotos).length,
      acceptedImages: assets.length,
      rejectedImages: rejected,
      limitReached: capped || joined.rows.length > 100,
      galleryComplete: false,
      ...joined.coverage,
    },
  };
}
export async function fetchOwnedFeedImage(store, accountId, asset, fetcher = fetch) {
  if (
    !asset ||
    asset.accountId !== accountId ||
    !validAccount(accountId) ||
    !validSlug(asset.feedSlug) ||
    asset.key !== (await feedImageKey(accountId, asset.feedSlug, asset.adId, asset.url))
  )
    return null;
  const feed = await store?.get("feed:" + asset.feedSlug, "json");
  if (feed?.avitoAccountId !== accountId || feed.enabled !== true) return null;
  let url = await safeOwnedFeedImage(asset.url, feed);
  if (!url) return null;
  let response;
  const signal = AbortSignal.timeout(8000);
  try {
    for (let hop = 0; hop < 2; hop++) {
      response = await fetcher(url, {
        headers: { accept: "image/avif,image/webp,image/png,image/jpeg" },
        redirect: "manual",
        signal,
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        url = safeAvitoImage(location);
        if (!url || hop === 1) return null;
        continue;
      }
      break;
    }
  } catch {
    return null;
  }
  const type = response?.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (
    !response?.ok ||
    !["image/jpeg", "image/png", "image/webp", "image/avif"].includes(type) ||
    Number(response.headers.get("content-length")) > 2097152
  ) {
    await response?.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const parts = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 2097152) {
        await reader.cancel();
        return null;
      }
      parts.push(part.value);
    }
  } catch {
    return null;
  }
  if (!size) return null;
  const body = new Uint8Array(size);
  let offset = 0;
  for (const p of parts) {
    body.set(p, offset);
    offset += p.length;
  }
  return { body, type };
}
