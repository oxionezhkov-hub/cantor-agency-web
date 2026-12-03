import { useSyncExternalStore } from "react";
import { addQuestion, EMPTY_AI_SETUP, type AiQuestion, type AiSetup } from "./ai-setup-model.ts";
import { getPreviewData, PREVIEW_EVENT } from "./preview-data.ts";

const sampleScope = {};
const setups = new WeakMap<object, AiSetup>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener(PREVIEW_EVENT, listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener(PREVIEW_EVENT, listener);
  };
}

export function readAiSetup() {
  return setups.get(getPreviewData() ?? sampleScope) ?? EMPTY_AI_SETUP;
}

export function useAiSetup() {
  return useSyncExternalStore(subscribe, readAiSetup, () => EMPTY_AI_SETUP);
}

export function changeAiSetup(update: (current: AiSetup) => AiSetup) {
  setups.set(getPreviewData() ?? sampleScope, update(readAiSetup()));
  listeners.forEach((listener) => listener());
}

export function queueAiQuestion(question: string, source?: AiQuestion["source"]) {
  const entry: AiQuestion = { id: crypto.randomUUID(), question, answer: "", source };
  changeAiSetup((current) => ({ ...current, questions: addQuestion(current.questions, entry) }));
}
