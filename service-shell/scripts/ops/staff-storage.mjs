const lifetime = 12 * 60 * 60 * 1000;
export const STAFF_SCHEMA = `
  CREATE TABLE IF NOT EXISTS staff_grants (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, assignee TEXT UNIQUE,
    admin INTEGER NOT NULL, scope TEXT NOT NULL, access_hash TEXT NOT NULL UNIQUE,
    revoked_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS staff_sessions (
    hash TEXT PRIMARY KEY, staff_id TEXT NOT NULL, expiry INTEGER NOT NULL,
    active_cabinet TEXT
  );
  CREATE INDEX IF NOT EXISTS staff_sessions_grant ON staff_sessions(staff_id);
  CREATE TABLE IF NOT EXISTS staff_delegations (
    token TEXT PRIMARY KEY, staff_id TEXT NOT NULL, name TEXT NOT NULL, expiry INTEGER NOT NULL
  );
`;
export function staffView(row) {
  return (
    row && {
      id: row.id,
      name: row.name,
      trackerAssigneeId: row.assignee,
      admin: row.admin === 1,
      cabinetScope: row.scope,
      revokedAt: row.revoked_at,
    }
  );
}
export function staffCommand(store, command) {
  const { action, staffId, grant, hash, newId, workspaceId } = command;
  const { sql } = store;
  if (action === "list")
    return store
      .rows(
        "SELECT g.*,e.login FROM staff_grants g LEFT JOIN employees e ON e.id=g.id ORDER BY g.name,g.id",
      )
      .map((row) => ({ ...staffView(row), login: row.login }));
  if (action === "telegram") {
    if (!store.one("SELECT id FROM staff_grants WHERE id=? AND revoked_at IS NULL", staffId))
      return null;
    sql.exec("DELETE FROM staff_sessions WHERE expiry<=?", Date.now());
    sql.exec(
      "INSERT INTO staff_sessions VALUES (?,?,?,NULL)",
      command.sessionHash,
      staffId,
      Date.now() + lifetime,
    );
    return staffCommand(store, { action: "session", hash: command.sessionHash });
  }
  if (action === "exchange") {
    const row = store.one(
      "SELECT id FROM staff_grants WHERE access_hash=? AND revoked_at IS NULL",
      hash,
    );
    if (!row) return null;
    sql.exec("DELETE FROM staff_sessions WHERE expiry<=?", Date.now());
    sql.exec(
      "INSERT INTO staff_sessions VALUES (?,?,?,NULL)",
      command.sessionHash,
      row.id,
      Date.now() + lifetime,
    );
    return staffCommand(store, { action: "session", hash: command.sessionHash });
  }
  if (action === "logout") {
    sql.exec("DELETE FROM staff_sessions WHERE hash=?", hash);
    return { ok: true };
  }
  if (action === "session" || action === "switch") {
    const row = store.one(
      `SELECT g.*,s.expiry,s.active_cabinet FROM staff_sessions s
      JOIN staff_grants g ON g.id=s.staff_id WHERE s.hash=? AND s.expiry>? AND g.revoked_at IS NULL`,
      hash,
      Date.now(),
    );
    if (!row) return null;
    if (action === "switch") {
      sql.exec("UPDATE staff_sessions SET active_cabinet=? WHERE hash=?", workspaceId, hash);
      row.active_cabinet = workspaceId;
    }
    return { ...staffView(row), expiry: row.expiry, activeCabinetId: row.active_cabinet };
  }
  const current = staffId && store.one("SELECT * FROM staff_grants WHERE id=?", staffId);
  if (action !== "create" && !current) return { error: "staff_not_found", status: 404 };
  if (action === "create" || action === "update") {
    const id = current?.id ?? newId;
    if (
      grant.trackerAssigneeId &&
      store.one(
        "SELECT id FROM staff_grants WHERE assignee=? AND id!=?",
        grant.trackerAssigneeId,
        id,
      )
    )
      return { error: "staff_assignee_exists", status: 409 };
    if (current?.revoked_at) return { error: "staff_revoked", status: 409 };
    if (action === "create")
      sql.exec(
        "INSERT INTO staff_grants VALUES(?,?,?,?,?,?,NULL)",
        id,
        grant.name,
        grant.trackerAssigneeId,
        Number(grant.admin),
        grant.cabinetScope,
        hash,
      );
    else
      sql.exec(
        "UPDATE staff_grants SET name=?,assignee=?,admin=?,scope=? WHERE id=?",
        grant.name,
        grant.trackerAssigneeId,
        Number(grant.admin),
        grant.cabinetScope,
        id,
      );
    return { link: staffView(store.one("SELECT * FROM staff_grants WHERE id=?", id)) };
  }
  if (action === "reissue" || action === "revoke") {
    store.ctx.storage.transactionSync(() => {
      if (action === "reissue")
        sql.exec("UPDATE staff_grants SET access_hash=?,revoked_at=NULL WHERE id=?", hash, staffId);
      else sql.exec("UPDATE staff_grants SET revoked_at=? WHERE id=?", Date.now(), staffId);
      sql.exec("DELETE FROM staff_sessions WHERE staff_id=?", staffId);
      sql.exec("DELETE FROM employees WHERE id=?", staffId);
    });
    return { link: staffView(store.one("SELECT * FROM staff_grants WHERE id=?", staffId)) };
  }
  return { error: "invalid_staff_action", status: 400 };
}
