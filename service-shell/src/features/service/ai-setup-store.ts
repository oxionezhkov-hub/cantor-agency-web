import { addQuestion, EMPTY_AI_SETUP, type AiQuestion, type AiSetup } from "./ai-setup-model.ts";
import { readAiSettings, updateAiSettings, useAiSettings } from "./ai-manager-client.ts";

function setup(settings: ReturnType<typeof readAiSettings>): AiSetup {
  if (!settings) return EMPTY_AI_SETUP;
  return {
    mode: settings.mode ?? "manual",
    windows: settings.diagnosticWindows ?? [],
    questions: settings.questions ?? [],
  };
}

export function useAiSetup() {
  return setup(useAiSettings());
}

export function changeAiSetup(update: (current: AiSetup) => AiSetup) {
  const previous = setup(readAiSettings());
  const next = update(previous);
  updateAiSettings({
    ...(next.mode !== previous.mode ? { mode: next.mode } : {}),
    ...(next.windows !== previous.windows ? { diagnosticWindows: next.windows } : {}),
    ...(next.questions !== previous.questions ? { questions: next.questions } : {}),
  });
}

export function queueAiQuestion(question: string, source?: AiQuestion["source"]) {
  const entry: AiQuestion = { id: crypto.randomUUID(), question, answer: "", source };
  changeAiSetup((current) => ({ ...current, questions: addQuestion(current.questions, entry) }));
}
