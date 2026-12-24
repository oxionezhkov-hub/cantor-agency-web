const host = typeof location !== "undefined" && location.origin === "https://cantor.agency"
  ? "https://cantor-cabinets-live.oxion-ezhkov.workers.dev"
  : "";

export function cabinetUrl(path: string) {
  return path.startsWith("/api/") ? host + path : path;
}

export function cabinetFetch(path: string, options?: RequestInit) {
  if (!path.startsWith("/api/")) throw new Error("Invalid cabinet path");
  return fetch(cabinetUrl(path), { ...options, credentials: "include", redirect: "error" });
}
