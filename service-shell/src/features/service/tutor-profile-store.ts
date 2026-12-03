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

function currentProfile() {
  const snapshot = getPreviewData();
  if (!snapshot) return sampleProfile;
  const cached = profiles.get(snapshot);
  if (cached) return cached;
  const profile = prefillTutorProfile(snapshot);
  profiles.set(snapshot, profile);
  return profile;
}

export function useTutorProfile() {
  return useSyncExternalStore(subscribe, currentProfile, currentProfile);
}

export function useTutorProfileEditor() {
  const saved = useTutorProfile();
  const [scope] = useState(() => getPreviewData() ?? sampleScope);

  function save(profile: TutorProfile) {
    const snapshot = getPreviewData();
    if (scope !== (snapshot ?? sampleScope)) return false;
    if (snapshot) profiles.set(snapshot, profile);
    else sampleProfile = profile;
    listeners.forEach((listener) => listener());
    return true;
  }
  return { saved, save };
}
