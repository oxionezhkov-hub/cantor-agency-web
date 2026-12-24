import { useEffect, useSyncExternalStore } from "react";
import { getPreviewData } from "./preview-data";

export const materialKinds = ["photo", "credential", "review"] as const;
export type MaterialKind = (typeof materialKinds)[number];
export const acceptedImages = "image/jpeg,image/png,image/webp";
export const acceptedCredentials = `${acceptedImages},application/pdf`;
const maxBytes = 8 * 1024 * 1024;
const endpoint = "/api/demo/tutor-materials";

type StoredMaterial = {
  id: string;
  kind: MaterialKind;
  name: string;
  type: string;
  createdAt: string;
};
export type TutorMaterial = StoredMaterial & { url: string; protectedPortrait?: boolean };

type MaterialsState = { materials: TutorMaterial[]; loading: boolean; error?: string };
const empty: MaterialsState = { materials: [], loading: false };
let local = empty;
let protectedWorkspace: MaterialsState = { ...empty, loading: true };
let pending: Promise<void> | undefined;
let loaded = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const storedUrl = (id: string) => `${endpoint}?id=${encodeURIComponent(id)}`;
const asStoredMaterial = (material: StoredMaterial) => ({
  ...material,
  url: storedUrl(material.id),
});

async function requestMaterials(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store" });
  if (response.status === 401) throw new Error("Войдите в кабинет снова.");
  if (response.status === 413) throw new Error("Файл должен быть не больше 8 МБ.");
  if (response.status === 415) throw new Error("Формат файла не поддерживается.");
  if (!response.ok) throw new Error("Хранилище материалов недоступно.");
  return response;
}

export function refreshTutorMaterials() {
  if (pending) return pending;
  protectedWorkspace = { ...protectedWorkspace, loading: true, error: undefined };
  notify();
  pending = requestMaterials(endpoint)
    .then(async (response) => {
      const { materials } = (await response.json()) as { materials: StoredMaterial[] };
      loaded = true;
      protectedWorkspace = { loading: false, materials: materials.map(asStoredMaterial) };
    })
    .catch((error: unknown) => {
      protectedWorkspace = {
        ...protectedWorkspace,
        loading: false,
        error: error instanceof Error ? error.message : "Не удалось загрузить материалы.",
      };
    })
    .finally(() => {
      pending = undefined;
      notify();
    });
  return pending;
}

export function useTutorMaterials() {
  const snapshot = getPreviewData();
  const isProtected = Boolean(snapshot);
  const state = useSyncExternalStore(
    subscribe,
    () => (snapshot?.workspaceId ? empty : isProtected ? protectedWorkspace : local),
    () => empty,
  );
  useEffect(() => {
    if (isProtected && !getPreviewData()?.workspaceId && !loaded) void refreshTutorMaterials();
  }, [isProtected]);
  const portrait: TutorMaterial[] = snapshot?.tutorAvatarUrl
    ? [
        {
          id: "confirmed-tutor-portrait",
          kind: "photo",
          name: "Фото профиля",
          type: "image/jpeg",
          createdAt: "",
          url: snapshot.tutorAvatarUrl,
          protectedPortrait: true,
        },
      ]
    : [];
  return { ...state, materials: [...portrait, ...state.materials], isProtected };
}

export function useTutorPhotoCandidates(): { id: string; url: string; label: string }[] {
  const { materials } = useTutorMaterials();
  return materials
    .filter((material) => material.kind === "photo")
    .map(({ id, url, name }) => ({ id, url, label: name }));
}

export async function uploadTutorMaterial(kind: MaterialKind, file: File, isProtected: boolean) {
  if (!file.size || file.size > maxBytes) throw new Error("Выберите файл размером до 8 МБ.");
  const formats = kind === "credential" ? acceptedCredentials : acceptedImages;
  if (!formats.split(",").includes(file.type)) throw new Error("Формат файла не поддерживается.");
  const name = file.name.trim();
  if (!name || name.length > 150)
    throw new Error("Имя файла должно содержать от 1 до 150 символов.");
  if (isProtected) {
    const response = await requestMaterials(endpoint, {
      method: "POST",
      headers: {
        "content-type": file.type,
        "x-material-kind": kind,
        "x-material-name": encodeURIComponent(name),
      },
      body: file,
    });
    const stored = asStoredMaterial((await response.json()) as StoredMaterial);
    protectedWorkspace = {
      ...protectedWorkspace,
      materials: [stored, ...protectedWorkspace.materials],
    };
  } else {
    const material = {
      id: crypto.randomUUID(),
      kind,
      name,
      type: file.type,
      createdAt: new Date().toISOString(),
      url: URL.createObjectURL(file),
    };
    local = { ...local, materials: [material, ...local.materials] };
  }
  notify();
}

export async function removeTutorMaterial(material: TutorMaterial, isProtected: boolean) {
  if (material.protectedPortrait) return;
  if (isProtected) {
    await requestMaterials(storedUrl(material.id), { method: "DELETE" });
    protectedWorkspace = {
      ...protectedWorkspace,
      materials: protectedWorkspace.materials.filter(({ id }) => id !== material.id),
    };
  } else {
    URL.revokeObjectURL(material.url);
    local = { ...local, materials: local.materials.filter(({ id }) => id !== material.id) };
  }
  notify();
}
