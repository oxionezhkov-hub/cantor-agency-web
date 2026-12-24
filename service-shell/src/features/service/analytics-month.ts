export function analyticsMonth(now: number) {
  const moscow = new Date(now + 3 * 3600000);
  const today = moscow.toISOString().slice(0, 10);
  const yesterday = new Date(moscow.getTime() - 86400000).toISOString().slice(0, 10);
  const from = today.slice(0, 8) + "01";
  // Avito reports completed days. On the first day keep the new month selected.
  return {
    from,
    to: yesterday < from ? today : yesterday,
    yesterday,
    year: moscow.getUTCFullYear(),
    month: moscow.getUTCMonth(),
  };
}
