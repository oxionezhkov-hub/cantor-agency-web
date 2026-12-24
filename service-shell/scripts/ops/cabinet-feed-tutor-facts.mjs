import { joinOwnedFeedRows, parseOwnedFeedRows } from "./cabinet-owned-feed-rows.mjs";

function advertisedValues(rows, field) {
  const values = new Map();
  for (const row of rows) {
    const entries =
      typeof row[field] === "string" ? row[field].split("\n").map((value) => value.trim()) : [];
    for (const value of new Set(entries)) {
      if (
        typeof value !== "string" ||
        !value.trim() ||
        value.length > 120 ||
        /[\p{Cc}<>]/u.test(value)
      )
        continue;
      values.set(value, (values.get(value) ?? 0) + 1);
    }
  }
  return [...values]
    .sort(([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b, "ru"))
    .slice(0, 8)
    .map(([value, rows]) => ({ value, rows }));
}

export function projectLinkedFeedTutorFacts(xml, accountId, observedAt, ownedAdIds = [], mapping) {
  const parsed = parseOwnedFeedRows(xml);
  const joined = joinOwnedFeedRows(parsed, accountId, ownedAdIds, mapping);
  const subjects = advertisedValues(parsed.rows, "subjects");
  const formats = advertisedValues(parsed.rows, "formats");
  return {
    advertisedTutorFacts: parsed.rows.length
      ? { source: "linked-feed", observedAt, rows: parsed.rows.length, subjects, formats }
      : null,
    descriptions: parsed.rows.length
      ? joined.rows.flatMap(({ adId, description, proof }) =>
          description ? [{ id: adId, text: description, proof, observedAt }] : [],
        )
      : null,
  };
}
