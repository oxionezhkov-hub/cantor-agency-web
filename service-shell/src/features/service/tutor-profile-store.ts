import { useState, useSyncExternalStore } from "react";
import { cabinetRequest } from "../cabinet-admin/client";
import { getPreviewData, PREVIEW_EVENT, type PreviewSnapshot } from "./preview-data.ts";
import { prefillTutorProfile, type TutorProfile } from "./tutor-profile-model.ts";

const listeners = new Set<() => void>();
const profiles = new WeakMap<object, TutorProfile>();
type ProfileResult = NonNullable<PreviewSnapshot["tutorProfile"]>;
const namedProfiles = new Map<string, ProfileResult>();
const sampleScope = {};
let sampleProfile = prefillTutorProfile(null);

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener(PREVIEW_EVENT, listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener(PREVIEW_EVENT, listener);
  };
}

export function readNamedTutorProfile() {
  const snapshot = getPreviewData();
  if (!snapshot?.workspaceId) return undefined;
  const local = namedProfiles.get(snapshot.workspaceId);
  const remote = snapshot.tutorProfile;
  return local && (local.updatedAt ?? 0) > (remote?.updatedAt ?? 0) ? local : remote;
}

export function readTutorProfile() {
  const snapshot = getPreviewData();
  if (!snapshot) return sampleProfile;
  const named = readNamedTutorProfile();
  if (named) return named.fields;
  const cached = profiles.get(snapshot);
  if (cached) return cached;
  const profile = snapshot.tutorProfile?.fields ?? prefillTutorProfile(snapshot);
  profiles.set(snapshot, profile);
  return profile;
}

export function useTutorProfile() {
  return useSyncExternalStore(subscribe, readTutorProfile, readTutorProfile);
}

export function useTutorProfileEditor() {
  const saved = useTutorProfile();
  const [scope] = useState(() => {
    const snapshot = getPreviewData();
    return snapshot?.workspaceId ?? snapshot ?? sampleScope;
  });

  async function save(profile: TutorProfile, fields: Partial<TutorProfile>) {
    const snapshot = getPreviewData();
    if (scope !== (snapshot?.workspaceId ?? snapshot ?? sampleScope)) return false;
    if (snapshot?.workspaceId) {
      const { profile } = await cabinetRequest<{ profile: ProfileResult }>(
        "/api/cabinet/tutor-profile",
        {
          workspaceId: snapshot.workspaceId,
          fields,
        },
      );
      if (getPreviewData()?.workspaceId !== scope) return false;
      namedProfiles.set(snapshot.workspaceId, profile);
    } else if (snapshot) {
      const result = await fetch("/api/demo/tutor-profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify(profile),
      });
      if (!result.ok) {
        throw new Error(
          result.status === 401
            ? "Сеанс завершён. Откройте кабинет снова."
            : "Не удалось сохранить профиль. Попробуйте ещё раз.",
        );
      }
      profiles.set(snapshot, await result.json());
    } else sampleProfile = profile;
    listeners.forEach((listener) => listener());
    return true;
  }
  return { saved, save };
}
