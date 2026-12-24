import { readDobrynina } from "./dobrynina-source.mjs";
const dobrynina = "6c974a5d5326";
const imageUrl = (key) => `/api/cabinet/media?key=${key}`;

export async function historicalDobryninaMedia(env, accountId, knownAds, digest) {
  if (accountId !== dobrynina || !env.CABINET_DOBRYNINA_MEDIA) return null;
  const snapshot = await readDobrynina({ DEMO_DATA: env.CABINET_DOBRYNINA_MEDIA });
  const key = (url) => (typeof url === "string" && /^https:\/\//.test(url) ? digest(url) : null);
  const known = new Set(knownAds);
  const adPhotos = {};
  const descriptions = [];
  const keys = new Set();
  const avatarKey = await key(snapshot.tutorAvatarUrl);
  if (avatarKey) keys.add(avatarKey);
  for (const ad of snapshot.ads || []) {
    const id = String(ad.id);
    if (!known.has(id)) continue;
    if (typeof ad.description === "string" && ad.description.trim())
      descriptions.push({ id, text: ad.description.slice(0, 10_000) });
    if (!Array.isArray(ad.photos)) continue;
    const photos = (await Promise.all(ad.photos.slice(0, 10).map(key))).filter(Boolean);
    if (!photos.length) continue;
    photos.forEach((hash) => keys.add(hash));
    adPhotos[String(ad.id)] = photos.map(imageUrl);
  }
  return {
    avatarUrl: avatarKey ? imageUrl(avatarKey) : undefined,
    adPhotos,
    descriptions,
    keys: [...keys],
    observedAt: typeof snapshot.readAt === "string" ? snapshot.readAt : undefined,
  };
}
