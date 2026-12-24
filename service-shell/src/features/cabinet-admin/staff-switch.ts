import { appPath } from "./paths";
import { cabinetRequest } from "./client";

export type StaffCabinet = { id: string; name: string; sandbox?: boolean };
export type StaffSession = {
  staffId: string;
  name: string;
  admin: boolean;
  cabinets: StaffCabinet[];
  activeCabinetId: string | null;
};

const channelName = "cantor-staff-workspace";
let sessionChannel: BroadcastChannel | undefined;

function getSessionChannel() {
  if (typeof BroadcastChannel !== "undefined") {
    sessionChannel ??= new BroadcastChannel(channelName);
  }
  return sessionChannel;
}

export function notifyStaffSessionChanged() {
  getSessionChannel()?.postMessage("session-changed");
}

export function followStaffSession(reload: () => void) {
  const channel = getSessionChannel();
  const onChange = (event: MessageEvent) => {
    if (event.data === "session-changed") reload();
  };
  channel?.addEventListener("message", onChange);
  function restore(event: PageTransitionEvent) {
    if (event.persisted) reload();
  }
  function freeze(event: PageTransitionEvent) {
    if (event.persisted) document.documentElement.style.visibility = "hidden";
  }
  window.addEventListener("pageshow", restore);
  window.addEventListener("pagehide", freeze);
  return () => {
    window.removeEventListener("pageshow", restore);
    window.removeEventListener("pagehide", freeze);
    channel?.removeEventListener("message", onChange);
  };
}

export async function activateStaffCabinet(workspaceId: string) {
  await cabinetRequest<StaffSession>("/api/staff/switch", { workspaceId });
  notifyStaffSessionChanged();
  window.location.replace(appPath("/"));
}

export async function endStaffSession() {
  await cabinetRequest("/api/staff/logout", {});
  notifyStaffSessionChanged();
  window.location.replace(appPath("/"));
}
