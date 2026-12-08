import { useSyncExternalStore } from "react";
import { CabinetError, cabinetRequest } from "../cabinet-admin/client.ts";
import { getPreviewData } from "./preview-data.ts";

export const sandboxAreas = ["ads", "crm", "preferences"] as const;
type Area = (typeof sandboxAreas)[number];
type Payload = { area: Area; revision: number; value: unknown };
type Reducer = (value: unknown) => unknown;
type Entry = {
  revision: number;
  value: unknown;
  optimistic: unknown;
  pending: Reducer[];
  loading?: Promise<void>;
  writing?: boolean;
  status: string;
};

const stores = new Map<string, Map<Area, Entry>>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const notify = () => listeners.forEach((listener) => listener());
const scope = () => {
  const snapshot = getPreviewData();
  return snapshot?.sandbox ? snapshot.workspaceId : undefined;
};
function entry(workspaceId: string, area: Area) {
  let areas = stores.get(workspaceId);
  if (!areas) stores.set(workspaceId, (areas = new Map()));
  let state = areas.get(area);
  if (!state)
    areas.set(
      area,
      (state = {
        revision: -1,
        value: null,
        optimistic: null,
        pending: [],
        status: "",
      }),
    );
  return state;
}
async function read(workspaceId: string, area: Area, current: Entry, signal?: AbortSignal) {
  const data = await cabinetRequest<Payload>(
    `/api/cabinet/sandbox-state?area=${area}&workspaceId=${encodeURIComponent(workspaceId)}`,
    undefined,
    signal,
  );
  if (scope() !== workspaceId || signal?.aborted) return;
  if (data.area !== area || !Number.isSafeInteger(data.revision) || data.revision < 0)
    throw Error("Получен некорректный ответ тестового кабинета.");
  if (data.revision >= current.revision) {
    current.revision = data.revision;
    current.value = data.value;
    if (!current.pending.length) current.optimistic = data.value;
    notify();
  }
}
export async function refreshSandbox(workspaceId: string, signal?: AbortSignal) {
  await Promise.all(
    sandboxAreas.map((area) => {
      const current = entry(workspaceId, area);
      if (current.writing || current.pending.length) return;
      if (!current.loading) {
        current.loading = read(workspaceId, area, current, signal).finally(() => {
          current.loading = undefined;
        });
      }
      return current.loading;
    }),
  );
}
export function readSandbox<T>(area: Area) {
  const workspaceId = scope();
  return workspaceId ? (entry(workspaceId, area).optimistic as T | null) : null;
}
export function useSandboxValue<T>(area: Area) {
  return useSyncExternalStore(
    subscribe,
    () => readSandbox<T>(area),
    () => null,
  );
}
function getStatus(area: Area) {
  const workspaceId = scope();
  return workspaceId ? entry(workspaceId, area).status : "";
}
export function useSandboxStatus(area: Area) {
  return useSyncExternalStore(
    subscribe,
    () => getStatus(area),
    () => "",
  );
}

async function flush(workspaceId: string, area: Area, current: Entry) {
  if (current.writing || current.revision < 0 || !current.pending.length || scope() !== workspaceId)
    return;
  current.writing = true;
  current.status = "Сохраняем изменения…";
  notify();
  let failed = false;
  try {
    let attempts = 0;
    while (current.pending.length && scope() === workspaceId) {
      const operations = [...current.pending];
      const value = operations.reduce((state, apply) => apply(state), current.value);
      try {
        const saved = await cabinetRequest<Payload>("/api/cabinet/sandbox-state", {
          workspaceId,
          area,
          revision: current.revision,
          value,
        });
        if (scope() !== workspaceId) return;
        current.revision = saved.revision;
        current.value = saved.value;
        current.pending.splice(0, operations.length);
        attempts = 0;
      } catch (error) {
        if (!(error instanceof CabinetError) || error.status !== 409 || attempts >= 2) throw error;
        attempts++;
        await read(workspaceId, area, current);
        if (JSON.stringify(value) === JSON.stringify(current.value)) {
          current.pending.splice(0, operations.length);
          attempts = 0;
        }
      }
    }
  } catch {
    failed = true;
    current.status = "Изменения пока не сохранены. Повторите сохранение.";
  } finally {
    current.writing = false;
    if (!failed) {
      current.optimistic = current.value;
      current.status = "";
    }
    notify();
  }
}
export function retrySandbox(area: Area) {
  const workspaceId = scope();
  if (workspaceId) {
    const current = entry(workspaceId, area);
    void flush(workspaceId, area, current);
  }
}
export function updateSandbox<T>(area: Area, change: (value: T | null) => T): T {
  const workspaceId = scope();
  if (!workspaceId) throw Error("Тестовый кабинет недоступен.");
  const current = entry(workspaceId, area);
  if (current.revision < 0) throw Error("Дождитесь загрузки тестового кабинета.");
  const apply: Reducer = (value) => change(value as T | null);
  const next = apply(current.optimistic) as T;
  if (new TextEncoder().encode(JSON.stringify(next)).byteLength > 510 * 1024)
    throw Error("Размер тестовых данных превышен. Уменьшите объём фото или текста.");
  current.pending.push(apply);
  current.optimistic = next;
  notify();
  void flush(workspaceId, area, current);
  return next;
}
