// Bounded XML reader for the existing account-linked feed. No entities, network or guessed joins.
export const FEED_XML_BYTES = 4 * 1024 * 1024;
const fields = new Set([
  "Id",
  "id",
  "AvitoId",
  "Title",
  "Description",
  "SubjectOrSpecialty",
  "Format",
  "TeacherEducation",
  "Teacher",
  "WorkExperience",
  "Place",
  "ServiceType",
  "ServiceSubtype",
  "Price",
]);
const decode = (value) =>
  value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (full, key) => {
    const fixed = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
    if (fixed[key]) return fixed[key];
    const n =
      key[1]?.toLowerCase() === "x" ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
    return Number.isSafeInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff)
      ? String.fromCodePoint(n)
      : "";
  });
function attributes(source) {
  const result = {};
  let remaining = source.trim();
  while (remaining) {
    const match = remaining.match(/^([A-Za-z_][\w:.-]*)\s*=\s*("[^"]*"|'[^']*')\s*/);
    if (!match || Object.hasOwn(result, match[1])) return null;
    result[match[1]] = decode(match[2].slice(1, -1));
    remaining = remaining.slice(match[0].length);
  }
  return result;
}
export function parseOwnedFeedRows(xml) {
  const bad = (reason) => ({ rows: [], coverage: { complete: false, reason } });
  if (
    typeof xml !== "string" ||
    xml.length > FEED_XML_BYTES ||
    new TextEncoder().encode(xml).length > FEED_XML_BYTES
  )
    return bad("feed_xml_budget");
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return bad("feed_xml_declaration");
  const token =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?xml\s[^?]*\?>|<\s*(\/?)([A-Za-z_][\w:.-]*)(\s[^<>]*?)?(\/?)\s*>|([^<]+)/gy;
  const rows = [],
    stack = [];
  let current = null,
    position = 0,
    count = 0,
    limited = false,
    roots = 0;
  const append = (value) => {
    if (!current || stack.length < 3) return;
    const field = stack[2];
    if (!fields.has(field)) return;
    const limit = field === "Description" ? 20000 : 2000;
    const old = current.values[field] || "";
    if (old.length + value.length > limit) {
      current.truncated = true;
      limited = true;
    }
    current.values[field] = (old + value).slice(0, limit);
  };
  while (position < xml.length) {
    token.lastIndex = position;
    const match = token.exec(xml);
    if (!match || match.index !== position) return bad("feed_xml_malformed");
    position = token.lastIndex;
    if (++count > 200000) return bad("feed_xml_token_budget");
    if (match[1] !== undefined) {
      append(match[1]);
      continue;
    }
    if (match[6] !== undefined) {
      if (!stack.length && match[6].trim()) return bad("feed_xml_outside_root");
      append(decode(match[6]));
      continue;
    }
    if (match[0].startsWith("<!--") || match[0].startsWith("<?xml")) continue;
    const closing = Boolean(match[2]),
      name = match[3],
      selfClosing = Boolean(match[5]);
    if (closing) {
      if (selfClosing || stack.at(-1) !== name) return bad("feed_xml_unbalanced");
      if (name === "Ad" && stack.length === 2) {
        const v = current.values;
        const feedId = (v.Id || v.id || "").trim();
        const rawAvito = (v.AvitoId || "").trim();
        rows.push({
          feedId: feedId.length <= 150 && !/[\x00-\x1f]/.test(feedId) ? feedId : null,
          avitoId: /^[1-9]\d{0,19}$/.test(rawAvito) ? rawAvito : null,
          title: (v.Title || "").trim() || null,
          description: (v.Description || "").trim() || null,
          subjects: (v.SubjectOrSpecialty || "").trim() || null,
          formats: (v.Format || "").trim() || null,
          education: (v.TeacherEducation || "").trim() || null,
          imageUrls: current.images,
          reportedImageCount: current.imageCount,
          truncated: current.truncated,
        });
        current = null;
        if (rows.length > 1000) return bad("feed_xml_row_budget");
      }
      stack.pop();
      if (current && stack.length >= 3 && ["Option", "p", "br"].includes(name)) append("\n");
      continue;
    }
    const attrs = attributes(match[4] || "");
    if (!attrs) return bad("feed_xml_attributes");
    if (!stack.length && (name !== "Ads" || ++roots > 1)) return bad("feed_xml_root");
    if (name === "Ad") {
      if (stack.length !== 1 || stack[0] !== "Ads" || current) return bad("feed_xml_nested_ad");
      current = { values: {}, images: [], imageCount: 0, truncated: false, seen: new Set() };
    }
    if (current && stack.length === 2 && fields.has(name)) {
      if (
        current.seen.has(name) ||
        (["Id", "id"].includes(name) && (current.seen.has("Id") || current.seen.has("id")))
      )
        return bad("feed_xml_duplicate_field");
      current.seen.add(name);
    }
    if (current && name === "Image" && stack.length === 3 && stack[2] === "Images") {
      current.imageCount++;
      const url = attrs.url;
      if (
        typeof url === "string" &&
        url.length <= 4096 &&
        !/[\x00-\x1f]/.test(url) &&
        !current.images.includes(url)
      ) {
        if (current.images.length < 10) current.images.push(url);
        else {
          current.truncated = true;
          limited = true;
        }
      }
    }
    if (!selfClosing) {
      stack.push(name);
      if (stack.length > 32) return bad("feed_xml_depth");
    } else if (current && name === "br") append("\n");
  }
  if (stack.length || current) return bad("feed_xml_unclosed");
  return {
    rows,
    coverage: {
      complete: !limited,
      rows: rows.length,
      imagesCapped: limited,
      reason: limited ? "feed_field_budget" : null,
    },
  };
}
export function joinOwnedFeedRows(parsed, accountId, ownedAdIds, mapping) {
  const known = new Set(ownedAdIds.map(String));
  const accepted = [],
    issues = [];
  const counts = new Map();
  const feedCounts = new Map();
  for (const row of parsed.rows || []) {
    if (row.feedId) feedCounts.set(row.feedId, (feedCounts.get(row.feedId) || 0) + 1);
  }
  const report =
    mapping?.accountId === accountId &&
    mapping.source === "official-autoload-report" &&
    Number.isFinite(Date.parse(mapping.observedAt)) &&
    mapping.byFeedId &&
    typeof mapping.byFeedId === "object"
      ? mapping.byFeedId
      : null;
  for (const row of parsed.rows || []) {
    if (row.feedId && feedCounts.get(row.feedId) > 1) {
      issues.push("duplicate_feed_id");
      continue;
    }
    const mapped =
      report && row.feedId && Object.hasOwn(report, row.feedId) ? String(report[row.feedId]) : null;
    if (mapped && !/^[1-9]\d{0,19}$/.test(mapped)) {
      issues.push("invalid_report_id");
      continue;
    }
    if (row.avitoId && mapped && row.avitoId !== mapped) {
      issues.push("mapping_conflict");
      continue;
    }
    const adId = row.avitoId || mapped;
    if (!adId || !known.has(adId)) continue;
    counts.set(adId, (counts.get(adId) || 0) + 1);
    accepted.push({
      ...row,
      adId,
      proof: row.avitoId ? "explicit-feed-avito-id" : "official-autoload-report",
    });
  }
  return {
    rows: accepted.filter((row) => counts.get(row.adId) === 1),
    coverage: {
      ...parsed.coverage,
      matched: accepted.filter((row) => counts.get(row.adId) === 1).length,
      ambiguousAds: [...counts.values()].filter((n) => n > 1).length,
      issues: [...new Set(issues)],
      galleryComplete: false,
    },
  };
}
