import { appPath } from "./paths";
import { refreshSandbox } from "../service/sandbox-state.ts";
import { lazy, Suspense, useEffect, useState } from "react";
import { PreviewAccess } from "../service/PreviewAccess";
import { ServiceLoading } from "../service/ServiceLoading";

import { PREVIEW_EVENT, setPreviewData, type PreviewSnapshot } from "../service/preview-data";
import type { SectionId } from "../service/sections";
import { CabinetError, cabinetRequest } from "./client";
import {
  notifyStaffSessionChanged,
  activateStaffCabinet,
  endStaffSession,
  followStaffSession,
  type StaffSession,
} from "./staff-switch";
import "./cabinet-admin.css";

const Shell = lazy(() => import("../service/Shell").then((m) => ({ default: m.Shell })));
type Identity = {
  role: "tester";
  workspaceId: string;
  employeeId: string;
  name: string;
  mustChangePassword: boolean;
};
type ViewProps = { section: SectionId; focus?: string; view?: "crm" | "ai" };
type Snapshot = PreviewSnapshot & {
  importStatus?: { status: "queued" | "running" | "partial" | "ready" | "failed" };
};

export function CabinetAccess({ entry = false, ...props }: ViewProps & { entry?: boolean }) {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [staff, setStaff] = useState<StaffSession | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (entry) return;
    return followStaffSession(() => window.location.reload());
  }, [entry]);
  useEffect(() => {
    const controller = new AbortController();
    if (new URLSearchParams(location.hash.slice(1)).has("access")) {
      history.replaceState(history.state, "", location.pathname + location.search);
    }
    const getStaff = entry
      ? Promise.resolve(null)
      : cabinetRequest<StaffSession>("/api/staff/session", undefined, controller.signal).catch(
          () => null,
        );
    const getCabinet = cabinetRequest<Identity>(
      "/api/cabinet/session",
      undefined,
      controller.signal,
    ).then(
      (identity) => ({ identity, error: "" }),
      (error: Error) => ({
        identity: null,
        error: error instanceof CabinetError && error.status === 401 ? "" : error.message,
      }),
    );
    Promise.all([getStaff, getCabinet]).then(([staff, { identity: session, error }]) => {
      if (controller.signal.aborted) return;
      if (staff && (!session || staff.activeCabinetId !== session.workspaceId)) {
        window.location.replace(appPath("/staff"));
        return;
      }
      setStaff(staff);
      if (session) setIdentity(session);
      setError(error);
      setChecking(false);
    });
    return () => controller.abort();
  }, [entry]);
  useEffect(() => {
    if (!identity || identity.mustChangePassword) return;
    if (entry) {
      location.replace(appPath("/"));
      return;
    }
    const controller = new AbortController();
    const read = () => {
      cabinetRequest<Snapshot>("/api/cabinet/bootstrap", undefined, controller.signal)
        .then(async (data) => {
          if (controller.signal.aborted) return;
          if ((staff || data.workspaceId) && data.workspaceId !== identity.workspaceId) {
            window.location.reload();
            return;
          }
          setPreviewData(data, "");
          if (data.sandbox) await refreshSandbox(identity.workspaceId, controller.signal);
          if (controller.signal.aborted) return;
          setSnapshot(data);
          setError("");
          window.dispatchEvent(new Event(PREVIEW_EVENT));
        })
        .catch((e) => {
          if (controller.signal.aborted) return;
          if (e instanceof CabinetError && [401, 403].includes(e.status)) {
            if (staff) {
              window.location.replace(appPath("/staff"));
              return;
            }
            setSnapshot(null);
            setIdentity(null);
          }
          setError(e.message);
        });
    };
    read();
    const refresh = setInterval(read, 15000);
    return () => {
      controller.abort();
      clearInterval(refresh);
    };
  }, [identity, entry, staff]);
  if (checking) return <ServiceLoading />;
  if (!identity && !entry && location.hostname === "cantor-service-preview.oxion-ezhkov.workers.dev")
    return <PreviewAccess {...props} />;
  if (identity && !identity.mustChangePassword) {
    if (snapshot)
      return (
        <Suspense fallback={<ServiceLoading />}>
          <Shell
            {...props}
            staffSwitcher={
              staff && staff.cabinets.length > 1
                ? {
                    cabinets: staff.cabinets,
                    activeCabinetId: identity.workspaceId,
                    onSwitch: activateStaffCabinet,
                  }
                : undefined
            }
            testSession={{
              loading: ["queued", "running"].includes(snapshot.importStatus?.status || ""),
              error,
              logout: () => {
                if (staff) {
                  endStaffSession().catch((e) => setError(e.message));
                  return;
                }
                cabinetRequest("/api/cabinet/logout", {})
                  .then(() => {
                    notifyStaffSessionChanged();
                    location.replace(appPath("/"));
                  })
                  .catch((e) => setError(e.message));
              },
            }}
          />
        </Suspense>
      );
    if (!error) return <ServiceLoading />;
    return (
      <main className="cabinet-auth">
        <h1>Кабинет Cantor</h1>
        <p role="alert">{error}</p>
      </main>
    );
  }
  return (
    <main className="cabinet-auth">
      <h1>Вход в кабинет Cantor</h1>
      {error && (
        <p role="alert" className="cabinet-error">
          {error}
        </p>
      )}
      <form
        className="cabinet-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          const form = new FormData(event.currentTarget);
          setBusy(true);
          setError("");
          try {
            const session = await cabinetRequest<{ staff?: boolean }>("/api/cabinet/login", {
              login: String(form.get("login")).trim(),
              password: form.get("password"),
            });
            notifyStaffSessionChanged();
            location.replace(appPath(session.staff ? "/staff" : "/"));
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        <label>
          Логин
          <input
            required
            name="login"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="ivanov-ivan"
          />
        </label>
        <label>
          Пароль
          <input required name="password" type="password" autoComplete="current-password" />
        </label>
        <button className="cabinet-button primary" disabled={busy}>
          {busy ? "Входим…" : "Войти"}
        </button>
      </form>
    </main>
  );
}
