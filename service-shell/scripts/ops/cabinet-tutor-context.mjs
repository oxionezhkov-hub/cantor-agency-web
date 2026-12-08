import {
  hasUnsupportedProfileCharacters,
  TUTOR_PROFILE_FIELDS,
} from "../../src/features/service/tutor-profile-model.ts";

const verifiedLegacyCabinetId = "6c974a5d5326";
const savedLegacyProfileKey = "tutor-profile:6c974a5d5326:v1";

function normalizeText(value, limit) {
  return typeof value === "string" &&
    value.length <= limit &&
    !hasUnsupportedProfileCharacters(value)
    ? value.trim()
    : null;
}

export function cabinetProfilePatch(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const fields = {};
  for (const [key, input] of Object.entries(value)) {
    const field = TUTOR_PROFILE_FIELDS.find((entry) => entry.key === key);
    const text = field && normalizeText(input, field.limit);
    if (text == null) return null;
    fields[key] = text;
  }
  return Object.keys(fields).length ? fields : null;
}

export async function savedLegacyTutorProfile(env, workspaceId) {
  if (workspaceId !== verifiedLegacyCabinetId || env.CABINET_SOURCE_MODE === "synthetic")
    return null;
  const source = env.CABINET_DOBRYNINA_MEDIA;
  if (!source) return null;
  try {
    return cabinetProfilePatch(await source.get(savedLegacyProfileKey, "json"));
  } catch {
    return null;
  }
}

export function projectTutorProfile(legacy, saved) {
  const values = saved?.fields ?? {};
  const fields = {};
  const sources = {};
  for (const { key } of TUTOR_PROFILE_FIELDS) {
    fields[key] = values[key] ?? legacy?.[key] ?? "";
    sources[key] = Object.hasOwn(values, key) ? "manual" : legacy?.[key] ? "saved-profile" : null;
  }
  return { fields, sources, editable: true, updatedAt: saved?.updatedAt ?? null };
}

export function projectPublishedTutorAds(ads, observedAt) {
  const published = ads.filter((ad) => ad.status === "active");
  const distinct = new Set();
  const examples = [];
  for (const ad of published) {
    const title = normalizeText(ad.title, 250);
    const city = normalizeText(ad.city, 120) ?? "";
    if (!title) continue;
    const label = `${title}\0${city}`;
    if (distinct.has(label)) continue;
    distinct.add(label);
    if (examples.length < 4) examples.push({ title, city });
  }
  return {
    activeCount: published.length,
    examples,
    observedAt: observedAt ?? null,
  };
}

export function confirmedProfileContext(fields) {
  return TUTOR_PROFILE_FIELDS.filter(({ key }) => fields[key]).map(({ key, label }) => ({
    field: label,
    value: fields[key],
  }));
}
