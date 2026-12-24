import { appPath } from "./paths";
import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { ServiceLoading } from "../service/ServiceLoading";
import { cabinetRequest, CabinetError } from "./client";
import {
  activateStaffCabinet,
  endStaffSession,
  followStaffSession,
  type StaffSession,
} from "./staff-switch";
import "./cabinet-admin.css";
import "../service/staff-cabinet-switcher.css";

export function StaffAccess() {
  const [session, setSession] = useState<StaffSession | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => followStaffSession(() => window.location.reload()), []);
  useEffect(() => {
    const controller = new AbortController();
    const lookup = cabinetRequest<StaffSession>(
      "/api/staff/session",
      undefined,
      controller.signal,
    ).then(
      (session) => ({ session, error: "" }),
      (error: Error) => ({
        session: null,
        error: error instanceof CabinetError && error.status === 401 ? "" : error.message,
      }),
    );
    lookup.then(({ session, error }) => {
      if (controller.signal.aborted) return;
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
            <a className="cabinet-button" href={appPath("/admin")}>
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
        <a className="cabinet-button primary" href={appPath("/")}>
          Войти по логину и паролю
        </a>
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
