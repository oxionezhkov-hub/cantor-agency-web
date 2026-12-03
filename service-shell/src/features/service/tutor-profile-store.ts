import { useState, useSyncExternalStore } from "react";
import { getPreviewData } from "./preview-data.ts";
import { prefillTutorProfile, type TutorProfile } from "./tutor-profile-model.ts";

const listeners = new Set<() => void>();
const profiles = new WeakMap<object, TutorProfile>();
const sampleScope = {};
let sampleProfile = prefillTutorProfile(null);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readTutorProfile() {
  const snapshot = getPreviewData();
  if (!snapshot) return sampleProfile;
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
  const [scope] = useState(() => getPreviewData() ?? sampleScope);

  async function save(profile: TutorProfile) {
    const snapshot = getPreviewData();
    if (scope !== (snapshot ?? sampleScope) || snapshot?.workspaceId) return false;
    if (snapshot) {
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
