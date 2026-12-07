const PREFIX = "project:";
const validAccountId = (id) => typeof id === "string" && /^[a-f0-9]{12}$/.test(id);

const assignees = (team) =>
  (Array.isArray(team?.users) ? team.users : [])
    .filter(
      (user) =>
        user &&
        user.active !== false &&
        typeof user.name === "string" &&
        user.name.trim() &&
        (typeof user.id === "string" || Number.isSafeInteger(user.id)),
    )
    .map((user) => ({ id: String(user.id), name: user.name.trim().slice(0, 120) }))
    .filter(({ id }) => id.length > 0 && id.length <= 120);
export async function trackerAssignees(env) {
  return assignees(await env.CABINET_TASKS_PROJECTS?.get("at:team", "json"));
}
export async function trackerProjects(env) {
  const store = env.CABINET_TASKS_PROJECTS;
  if (!store) return [];
  const [owners, managers] = await Promise.all([
    store.get("at:owners", "json"),
    trackerAssignees(env),
  ]);
  const managerById = new Map(managers.map(({ id, name }) => [id, name]));
  const projects = [];
  let cursor;
  for (let page = 0; page < 3; page++) {
    const listing = await store.list({ prefix: PREFIX, limit: 50, cursor });
    for (let i = 0; i < listing.keys.length; i += 8) {
      const records = await Promise.all(
        listing.keys.slice(i, i + 8).map(async ({ name }) => {
          if (!name.startsWith(PREFIX)) return null;
          const project = await store.get(name, "json");
          if (
            !project ||
            project.id !== name.slice(PREFIX.length) ||
            typeof project.name !== "string" ||
            !project.name.trim()
          )
            return null;
          return {
            projectId: project.id,
            inactive: Boolean(project.inactive),
            name: project.name.trim().slice(0, 120),
            manager: managerById.get(String(owners?.[project.id]?.userId)) || null,
            managerId: managerById.has(String(owners?.[project.id]?.userId))
              ? String(owners[project.id].userId)
              : null,
            accountId: validAccountId(project.avitoAccountId) ? project.avitoAccountId : null,
          };
        }),
      );
      projects.push(...records.filter(Boolean));
    }
    if (listing.list_complete) return projects;
    cursor = listing.cursor;
    if (!cursor) break;
  }
  throw new Error("tracker_inventory_incomplete");
}

export async function activeTrackerProjects(env) {
  return (await trackerProjects(env)).filter(({ inactive }) => !inactive);
}
