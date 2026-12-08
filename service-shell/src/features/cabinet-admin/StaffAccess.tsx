import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { ServiceLoading } from "../service/ServiceLoading";
import { cabinetRequest, CabinetError } from "./client";
import {
  activateStaffCabinet,
  endStaffSession,
  followStaffSession,
  notifyStaffSessionChanged,
  type StaffSession,
} from "./staff-switch";
import "./cabinet-admin.css";
import "../service/staff-cabinet-switcher.css";

const staffClaim = (() => {
  if (typeof window === "undefined" || location.pathname !== "/staff") return null;
  const token = new URLSearchParams(location.hash.slice(1)).get("access");
  if (token === null) return null;
  history.replaceState(history.state, "", location.pathname + location.search);
  return cabinetRequest<StaffSession>("/api/staff/exchange", { token }).then(
    (session) => {
      notifyStaffSessionChanged();
      return { session, error: "" };
    },
    (error: Error) => ({ session: null, error: error.message }),
  );
})();

export function StaffAccess() {
  const [session, setSession] = useState<StaffSession | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => followStaffSession(() => window.location.reload()), []);
  useEffect(() => {
    const controller = new AbortController();
    const lookup =
      staffClaim ??
      cabinetRequest<StaffSession>("/api/staff/session", undefined, controller.signal).then(
        (session) => ({ session, error: "" }),
        (error: Error) => ({
          session: null,
          error: error instanceof CabinetError && error.status === 401 ? "" : error.message,
        }),
      );
    lookup.then(({ session, error }) => {
      if (controller.signal.aborted) return;
      if (session?.activeCabinetId && staffClaim) {
        window.location.replace("/");
        return;
      }
      setSession(session);
      setError(error);
      setChecking(false);
    });
    return () => controller.abort();
  }, []);

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось выполнить действие.");
      setBusy("");
    }
  }

  if (checking) return <ServiceLoading />;
  return (
    <main className="cabinet-auth">
      <h1>{session ? "Выберите кабинет" : "Вход сотрудника"}</h1>
      {session ? (
        <>
          {!session.cabinets.length && <p>Вам пока не назначены кабинеты.</p>}
          <ul className="staff-cabinet-list">
            {session.cabinets.map(({ id, name, sandbox }) => (
              <li key={id}>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void run(id, () => activateStaffCabinet(id))}
                >
                  <span>{sandbox ? `${name} · тестовый` : name}</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          {session.admin && (
            <a className="cabinet-button" href="/admin">
              Открыть админку
            </a>
          )}
          <button
            className="cabinet-button"
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void run("logout", endStaffSession)}
          >
            Выйти
          </button>
        </>
      ) : (
        <p>Откройте именную ссылку сотрудника, которую выдал владелец.</p>
      )}
      {busy && <p role="status">Загрузка…</p>}
      {error && (
        <p className="cabinet-error" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
