import { refreshSandbox } from "../service/sandbox-state.ts";
import { lazy, Suspense, useEffect, useState } from "react";
import { ServiceLoading } from "../service/ServiceLoading";
import { PreviewAccess } from "../service/PreviewAccess";
import { PREVIEW_EVENT, setPreviewData, type PreviewSnapshot } from "../service/preview-data";
import type { SectionId } from "../service/sections";
import { CabinetError, cabinetRequest } from "./client";
import {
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

const claim = (() => {
  if (typeof window === "undefined" || location.pathname !== "/cabinet") return null;
  const token = new URLSearchParams(location.hash.slice(1)).get("access");
  if (token === null) return null;
  const workspaceId = new URLSearchParams(location.search).get("workspace");
  history.replaceState(history.state, "", location.pathname + location.search);
  return cabinetRequest<Identity>("/api/cabinet/exchange", { workspaceId, token }).then(
    (identity) => ({ identity, error: "" }),
    (error: Error) => ({ identity: null, error: error.message }),
  );
})();
export function CabinetAccess({ entry = false, ...props }: ViewProps & { entry?: boolean }) {
  const invite = new URLSearchParams(location.search).get("workspace") || "";
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [staff, setStaff] = useState<StaffSession | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [sessionEnded, setSessionEnded] = useState(false);
  useEffect(() => {
    if (entry) return;
    return followStaffSession(() => window.location.reload());
  }, [entry]);
  useEffect(() => {
    const controller = new AbortController();
    if (entry && claim) {
      claim.then(({ identity, error }) => {
        if (controller.signal.aborted) return;
        setIdentity(identity);
        setError(error);
        setChecking(false);
      });
      return () => controller.abort();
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
        window.location.replace("/staff");
        return;
      }
      setStaff(staff);
      if (session && (!invite || session.workspaceId === invite)) setIdentity(session);
      setError(error);
      setChecking(false);
    });
    return () => controller.abort();
  }, [invite, entry]);
  useEffect(() => {
    if (!identity || identity.mustChangePassword) return;
    if (entry) {
      location.replace("/");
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
              window.location.replace("/staff");
              return;
            }
            setSnapshot(null);
            setIdentity(null);
            setSessionEnded(true);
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
  if (!identity && !entry && !sessionEnded) return <PreviewAccess {...props} />;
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
                    location.replace(`/cabinet?workspace=${identity.workspaceId}`);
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
      <p>Откройте именную ссылку, которую вам выдал владелец кабинета.</p>
    </main>
  );
}
