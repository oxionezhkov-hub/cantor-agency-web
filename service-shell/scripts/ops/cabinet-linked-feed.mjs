import { projectLinkedFeedTutorFacts } from "./cabinet-feed-tutor-facts.mjs";
import { SourceError } from "./cabinet-source.mjs";

export async function readLinkedFeed(store, accountId, ownedAdIds, mapping) {
  if (!store) return null;
  const matches = [];
  let cursor;
  for (let page = 0; page < 4; page++) {
    const result = await store.list({ prefix: "feed:", limit: 50, cursor });
    for (let i = 0; i < result.keys.length; i += 8) {
      const rows = await Promise.all(
        result.keys
          .slice(i, i + 8)
          .map(({ name }) =>
            /^feed:[a-z0-9-]{4,60}$/.test(name) ? store.get(name, "json") : null,
          ),
      );
      matches.push(
        ...rows.filter(
          (feed) =>
            feed?.avitoAccountId === accountId &&
            /^[a-z0-9-]{4,60}$/.test(feed.slug || "") &&
            /^[A-Za-z0-9_-]{16,100}$/.test(feed.sheetId || ""),
        ),
      );
    }
    if (result.list_complete) break;
    if (!result.cursor || page === 3) throw new SourceError("feed_inventory_incomplete");
    cursor = result.cursor;
  }
  const enabled = matches.filter((feed) => feed.enabled === true);
  const choices = enabled.length ? enabled : matches;
  if (choices.length > 1) throw new SourceError("feed_connection_ambiguous");
  const feed = choices[0];
  if (!feed) return null;
  const saved = await store.get(`feedstat:${feed.slug}`, "json");
  const builtAt =
    typeof saved?.builtAt === "string" && Number.isFinite(Date.parse(saved.builtAt))
      ? saved.builtAt
      : null;
  let content = { advertisedTutorFacts: null, descriptions: null };
  if (feed.enabled === true && builtAt && ownedAdIds) {
    try {
      const xml = await store.get(`feedxml:${feed.slug}`);
      content = projectLinkedFeedTutorFacts(xml, accountId, builtAt, ownedAdIds, mapping);
    } catch {
      // Feed status remains usable when the optional document is inaccessible.
    }
  }
  return {
    sheetUrl: `https://docs.google.com/spreadsheets/d/${feed.sheetId}/edit`,
    tabs: Array.isArray(feed.tabs)
      ? feed.tabs
          .filter((tab) => typeof tab === "string")
          .slice(0, 10)
          .map((tab) => tab.slice(0, 120))
      : [],
    enabled: feed.enabled === true,
    xmlUrl: null,
    builtAt,
    ...content,
    adCount: Number.isSafeInteger(saved?.ads) && saved.ads >= 0 ? saved.ads : null,
    problems: Array.isArray(saved?.problems)
      ? saved.problems.slice(0, 30).map((problem) => ({
          row: Number.isSafeInteger(problem?.row) ? problem.row : undefined,
          msg: "Ошибка проверки строки",
        }))
      : [],
  };
}
