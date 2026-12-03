import type { ReplyMode } from "./communication.ts";

export const AI_REVIEW_MARKER = "[[NEEDS_TUTOR]]";
export const DIAGNOSTIC_DURATION = 30 * 60_000;
export type DiagnosticWindow = { id: string; startsAt: string };
export type AiQuestion = {
  id: string;
  question: string;
  answer: string;
  source?: { leadId: string; messageId: string };
};

export type AiSetup = {
  mode: ReplyMode;
  windows: DiagnosticWindow[];
  questions: AiQuestion[];
};

export const EMPTY_AI_SETUP: AiSetup = { mode: "manual", windows: [], questions: [] };

export function diagnosticTime(date: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const instant = new Date(`${date}T${time}:00+03:00`);
  if (
    !Number.isFinite(instant.getTime()) ||
    moscowDateTime(instant.toISOString()) !== `${date}T${time}`
  )
    return null;
  return instant.toISOString();
}

export function moscowDateTime(startsAt: string) {
  return new Date(Date.parse(startsAt) + 3 * 60 * 60_000).toISOString().slice(0, 16);
}

export function saveDiagnosticWindow(
  windows: DiagnosticWindow[],
  window: DiagnosticWindow,
  now: number,
) {
  const startsAt = Date.parse(window.startsAt);
  if (!Number.isFinite(startsAt) || startsAt <= now)
    throw Error("Выберите дату и время в будущем.");
  if (
    windows.some(
      (other) =>
        other.id !== window.id &&
        Math.abs(Date.parse(other.startsAt) - startsAt) < DIAGNOSTIC_DURATION,
    )
  )
    throw Error("Это время пересекается с другим свободным окном.");
  return [...windows.filter((other) => other.id !== window.id), window].sort((a, b) =>
    a.startsAt.localeCompare(b.startsAt),
  );
}

export function addQuestion(questions: AiQuestion[], entry: AiQuestion) {
  const question = entry.question.trim();
  if (!question) return questions;
  const duplicate = questions.some((item) =>
    entry.source
      ? item.source?.leadId === entry.source.leadId &&
        item.source.messageId === entry.source.messageId
      : !item.source &&
        item.question.toLocaleLowerCase("ru-RU") === question.toLocaleLowerCase("ru-RU"),
  );
  return duplicate ? questions : [...questions, { ...entry, question }];
}

export function answerContext(questions: AiQuestion[]) {
  const context: string[] = [];
  let budget = 6000;
  for (const { question, answer } of questions.slice().reverse()) {
    if (!answer.trim()) continue;
    const entry = JSON.stringify({ question, approvedAnswer: answer });
    if (entry.length + 1 > budget) continue;
    context.push(entry);
    budget -= entry.length + 1;
  }
  return context.join("\n");
}
