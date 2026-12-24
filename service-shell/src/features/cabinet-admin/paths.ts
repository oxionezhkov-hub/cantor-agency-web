export function appPath(path: string) {
  const mounted = location.hostname === "cantor.agency" || /^\/app(?:\/|$)/.test(location.pathname);
  return mounted ? "/app" + (path === "/" ? "" : path) : path;
}
