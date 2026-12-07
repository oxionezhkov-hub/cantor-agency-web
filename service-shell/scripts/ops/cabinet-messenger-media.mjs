// Images only from an existing official Messenger response; never another user's portrait.
const numeric = (v) => (/^\d{1,20}$/.test(String(v ?? "")) ? String(v) : null);
export function safeAvitoImage(value) {
  if (typeof value !== "string" || value.length > 2048) return null;
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    u.hash ||
    !(
      host === "www.avito.st" ||
      host === "static.avito.ru" ||
      /^(?:[0-9]{1,3}\.)?img\.avito\.st$/.test(host)
    )
  )
    return null;
  if (!/^\/(?:image|stub_avatars|avatars)\//.test(u.pathname)) return null;
  for (const [k, v] of u.searchParams)
    if (!["cqp", "s"].includes(k) || !/^[A-Za-z0-9_:~=-]{0,512}$/.test(v)) return null;
  return u.href;
}
export async function mediaChecksum(ownerId, kind, itemId, url) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify(["cantor-messenger-media-v1", ownerId, kind, itemId, url]),
    ),
  );
  return [...new Uint8Array(bytes)].map((v) => v.toString(16).padStart(2, "0")).join("");
}
export function canonicalAvitoProfile(value) {
  if (typeof value !== "string" || value.length > 500) return null;
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !["avito.ru", "www.avito.ru"].includes(u.hostname)
  )
    return null;
  const match = u.pathname.match(/^\/user\/([a-f0-9]{32})(?:\/profile)?\/?$/i);
  return match ? match[1].toLowerCase() : null;
}
export async function observedMessengerMedia(
  chat,
  ownerId,
  now = Date.now(),
  ownerProfileUrl = null,
) {
  ownerId = numeric(ownerId);
  if (!ownerId) return undefined;
  let avatar;
  let avatarRemoved = false;
  const ownProfile = canonicalAvitoProfile(ownerProfileUrl);
  for (const user of (Array.isArray(chat.users) ? chat.users : []).slice(0, 10)) {
    const profile = user.public_user_profile;
    if (!profile) continue;
    const userProfile = canonicalAvitoProfile(profile.url);
    const participantIds = [numeric(user.id), numeric(profile.user_id)];
    if (participantIds.some((value) => value && value !== ownerId)) continue;
    if (ownProfile && userProfile && userProfile !== ownProfile) continue;
    const byId =
      numeric(user.id) === ownerId &&
      (profile.user_id == null || numeric(profile.user_id) === ownerId);
    const byOfficialProfile = Boolean(ownProfile && userProfile === ownProfile);
    if (!byId && !byOfficialProfile) continue;
    if (profile.avatar === null) avatarRemoved = true;
    const images = profile.avatar?.images;
    const url = [
      images?.["256x256"],
      images?.["192x192"],
      images?.["128x128"],
      profile.avatar?.default,
    ]
      .map(safeAvitoImage)
      .find((value) => value && !new URL(value).pathname.startsWith("/stub_avatars/"));
    // A generated initial is not a teacher's portrait or a material for an advertisement.
    if (url && !new URL(url).pathname.startsWith("/stub_avatars/"))
      avatar = {
        url,
        key: await mediaChecksum(ownerId, "avatar", null, url),
        proof: byId ? "owner-id" : "official-self-profile-url",
      };
  }
  const context = chat.context?.type === "item" ? chat.context.value : null;
  const itemId = numeric(context?.id);
  const thumbUrl =
    context && numeric(context.user_id) === ownerId && itemId
      ? safeAvitoImage(context.images?.main?.["140x105"])
      : null;
  const thumbnail = thumbUrl
    ? {
        itemId,
        url: thumbUrl,
        key: await mediaChecksum(ownerId, "thumbnail", itemId, thumbUrl),
        reportedCount:
          Number.isSafeInteger(context.images?.count) && context.images.count >= 1
            ? context.images.count
            : null,
      }
    : undefined;
  return avatar || avatarRemoved || thumbnail
    ? {
        ownerId,
        observedAt: new Date(now).toISOString(),
        ...(avatar ? { avatar } : avatarRemoved ? { avatarRemoved: true } : {}),
        ...(thumbnail ? { thumbnail } : {}),
      }
    : undefined;
}
const valid = (asset) =>
  asset && /^[a-f0-9]{64}$/.test(asset.key || "") && safeAvitoImage(asset.url) === asset.url;

export function newestVerifiedAvatar(chats, ownerId, previous = null) {
  ownerId = numeric(ownerId);
  let latest = previous?.ownerId === ownerId ? previous : null;
  for (const { ownedMedia: media } of chats) {
    if (!ownerId || media?.ownerId !== ownerId || !Number.isFinite(Date.parse(media.observedAt)))
      continue;
    if (!valid(media.avatar) && media.avatarRemoved !== true) continue;
    if (latest && Date.parse(latest.observedAt) > Date.parse(media.observedAt)) continue;
    latest = {
      ownerId,
      observedAt: media.observedAt,
      ...(valid(media.avatar) ? { avatar: media.avatar } : { avatarRemoved: true }),
    };
  }
  return latest;
}
export function projectMessengerMedia(chats, ownedAdIds, ownerId, lastAvatar = null) {
  ownerId = numeric(ownerId);
  const known = new Set(ownedAdIds.map(String));
  const assets = new Map(),
    thumbs = {};
  const latest = newestVerifiedAvatar(chats, ownerId, lastAvatar);
  const avatar =
    latest?.avatar && valid(latest.avatar)
      ? {
          ...latest.avatar,
          ownerId,
          kind: "avatar",
          itemId: null,
          observedAt: latest.observedAt,
        }
      : null;
  if (avatar) assets.set(avatar.key, avatar);
  const sorted = chats
    .filter(({ ownedMedia }) => ownedMedia?.thumbnail)
    .sort((a, b) => Date.parse(b.ownedMedia.observedAt) - Date.parse(a.ownedMedia.observedAt));
  for (const chat of sorted) {
    const media = chat.ownedMedia;
    if (!ownerId || media.ownerId !== ownerId) continue;
    const thumb = media.thumbnail;
    if (
      valid(thumb) &&
      known.has(thumb.itemId) &&
      String(chat.itemId) === thumb.itemId &&
      !thumbs[thumb.itemId]
    ) {
      const asset = { ...thumb, ownerId, kind: "thumbnail", observedAt: media.observedAt };
      thumbs[thumb.itemId] = asset;
      assets.set(asset.key, asset);
    }
  }
  return { avatar, avatarRemoved: latest?.avatarRemoved === true, thumbs, assets };
}
export async function fetchOwnedAvitoImage(asset, fetcher = fetch) {
  const url = safeAvitoImage(asset?.url);
  if (
    !url ||
    asset.key !== (await mediaChecksum(asset.ownerId, asset.kind, asset.itemId ?? null, url))
  )
    return null;
  let response;
  try {
    response = await fetcher(url, {
      headers: { accept: "image/avif,image/webp,image/png,image/jpeg" },
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return null;
  }
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (
    !response.ok ||
    !["image/jpeg", "image/png", "image/webp", "image/avif"].includes(type) ||
    Number(response.headers.get("content-length")) > 2097152
  ) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  let total = 0;
  const parts = [];
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > 2097152) {
        await reader.cancel();
        return null;
      }
      parts.push(part.value);
    }
  } catch {
    return null;
  }
  if (!total) return null;
  const body = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    body.set(p, offset);
    offset += p.length;
  }
  return { body, type };
}
