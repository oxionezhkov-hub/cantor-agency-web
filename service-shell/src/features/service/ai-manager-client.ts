import { getPreviewData } from "./preview-data.ts";
import { cabinetRequest } from "../cabinet-admin/client";
import { useSyncExternalStore } from "react";
import { type AiQuestion, type DiagnosticWindow } from "./ai-setup-model.ts";
import { readDemoCrm } from "./demo-crm-store.ts";
import { freeWindows } from "./lead-workflow.ts";
import type { ReplyMode } from "./communication.ts";
export type AiSettings = {
  mode?: ReplyMode;
  diagnosticWindows?: DiagnosticWindow[];
  questions?: AiQuestion[];
  source?: "cabinet-profile" | "verified-history";
  selfCheck?: boolean;
  model: string;
  system: string;
  knowledge: string;
  scripts: string;
  slots: string;
};
export const modelOptions = [
  { value: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", label: "Llama 3.3 · 70B" },
];
type HistoricalAiSettings = Pick<AiSettings, "system" | "knowledge" | "scripts">;
const entries = new Map<
  string,
  { settings: AiSettings; historical?: Partial<HistoricalAiSettings> }
>();
const listeners = new Set<() => void>();
export function aiScope() {
  return getPreviewData()?.workspaceId ?? "preview";
}
export function readAiSettings() {
  return entries.get(aiScope())?.settings;
}
export function readHistoricalAiSettings() {
  return entries.get(aiScope())?.historical;
}
export function subscribeAiSettings(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useAiSettings() {
  return useSyncExternalStore(subscribeAiSettings, readAiSettings, () => undefined);
}
export async function loadAiSettings() {
  const scope = aiScope();
  const cached = entries.get(scope)?.settings;
  if (cached) return cached;
  const data =
    scope !== "preview"
      ? await cabinetRequest<{ settings: AiSettings; historical?: Partial<HistoricalAiSettings> }>(
          "/api/cabinet/ai-settings",
        )
      : await fetch("/api/demo/ai-manager", { cache: "no-store" }).then(async (r) => {
          const data = await r.json();
          if (!r.ok) throw Error(data.error || "Не удалось загрузить настройки");
          return data as { settings: AiSettings; historical?: Partial<HistoricalAiSettings> };
        });
  if (scope !== aiScope()) throw Error("Кабинет изменился.");
  const current = entries.get(scope);
  if (current) return current.settings;
  entries.set(scope, data);
  listeners.forEach((listener) => listener());
  return data.settings;
}
type SaveStatus = "pending" | "saved" | "error" | "";
const saves = new Map<
  string,
  {
    patch: Partial<AiSettings>;
    status: SaveStatus;
    timer?: ReturnType<typeof setTimeout>;
    running?: boolean;
  }
>();
export function useAiSaveStatus() {
  return useSyncExternalStore(
    subscribeAiSettings,
    () => saves.get(aiScope())?.status ?? "",
    () => "",
  );
}
function scheduleSave(scope: string) {
  const save = saves.get(scope);
  if (!save || save.running) return;
  clearTimeout(save.timer);
  save.timer = setTimeout(() => void flushSettings(scope), 450);
}
async function flushSettings(scope: string) {
  const save = saves.get(scope);
  if (!save || save.running || scope !== aiScope()) return;
  const patch = save.patch;
  save.patch = {};
  save.running = true;
  try {
    await cabinetRequest("/api/cabinet/ai-settings", { workspaceId: scope, patch });
    save.status = Object.keys(save.patch).length ? "pending" : "saved";
  } catch {
    save.patch = { ...patch, ...save.patch };
    save.status = "error";
  } finally {
    save.running = false;
    listeners.forEach((listener) => listener());
    if (save.status === "pending") scheduleSave(scope);
  }
}
export function retryAiSettings() {
  const scope = aiScope();
  const save = saves.get(scope);
  if (!save) return;
  save.status = "pending";
  listeners.forEach((listener) => listener());
  void flushSettings(scope);
}
export type AiExample = { id: string; question: string; original: string; answer: string };
const examplesByScope = new Map<string, AiExample[]>();
export function readAiExamples() {
  return examplesByScope.get(aiScope()) ?? [];
}

export function rememberAiExample(question: string, original: string, answer: string) {
  examplesByScope.set(
    aiScope(),
    [
      ...readAiExamples().filter((example) => example.question !== question),
      { id: crypto.randomUUID(), question, original, answer },
    ].slice(-8),
  );
}

export function removeAiExample(id: string) {
  examplesByScope.set(
    aiScope(),
    readAiExamples().filter((example) => example.id !== id),
  );
}

export async function generateAi(messages: { role: string; content: string }[], feedback: string) {
  if (getPreviewData()?.sandbox) throw Error("Внешняя генерация выключена в тестовом кабинете.");
  const s = await loadAiSettings();
  const examples: string[] = [];
  for (const { question, answer } of [...readAiExamples()].reverse()) {
    const example = JSON.stringify({ question, preferredAnswer: answer });
    if (examples.join("\n").length + example.length > 5200) break;
    examples.push(example);
  }
  const context = [...examples, feedback].filter(Boolean).join("\n").slice(0, 6000);
  const source = getPreviewData();
  if (source?.workspaceId) {
    const slots = freeWindows(readDemoCrm(), s.diagnosticWindows ?? [], Date.now()).map(
      ({ startsAt }) => startsAt,
    );
    const result = await cabinetRequest<{ text: string }>("/api/cabinet/ai-generate", {
      workspaceId: source.workspaceId,
      messages: messages.slice(-60),
      feedback: context,
      availableStarts: slots,
    });
    return result.text;
  }
  const r = await fetch("/api/demo/ai-manager", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ settings: s, messages: messages.slice(-60), feedback: context }),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Не удалось подготовить ответ");
  return data.text as string;
}

export function updateAiSettings(patch: Partial<AiSettings>) {
  const scope = aiScope();
  const current = entries.get(scope);
  if (!current) return;
  const settings = { ...current.settings, ...patch };
  entries.set(scope, { ...current, settings });
  if (scope !== "preview") {
    const save = saves.get(scope) ?? { patch: {}, status: "pending" };
    save.patch = { ...save.patch, ...patch };
    save.status = "pending";
    saves.set(scope, save);
    scheduleSave(scope);
  }
  listeners.forEach((listener) => listener());
}

export type AiBlock = { title: string; text: string; separator: string };
const headings =
  /^(?:Как пишет[^:\n]*|Правила[^:\n]*|С кем работает|Бесплатная диагностика|Форматы и стоимость|Контакты[^:\n]*):/i;

export function splitAiBlocks(text: string, firstTitle: string): AiBlock[] {
  const parts = text.split(/(\r?\n(?:[ \t]*\r?\n)*)/);
  const blocks: AiBlock[] = [{ title: firstTitle, text: parts[0], separator: "" }];
  for (let i = 1; i < parts.length; i += 2) {
    const [separator, line] = [parts[i], parts[i + 1]];
    const heading = line.match(headings)?.[0].slice(0, -1);
    if (heading || (separator.split("\n").length > 2 && line.trim())) {
      blocks.push({ title: heading || line.slice(0, 60), text: line, separator });
    } else {
      blocks.at(-1)!.text += separator + line;
    }
  }
  return blocks;
}
