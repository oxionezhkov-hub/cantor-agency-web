import { defaults as protectedDobryninaDefaults } from "./ai-defaults.mjs";

const model = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const managedAiModels = [{ value: model, label: "Llama 3.3 · 70B" }];
const textFields = ["system", "knowledge", "scripts", "slots"];
const text = (value, limit) => typeof value === "string" && value.length <= limit;
const id = (value) => text(value, 180) && value.length > 0;
const timestamp = (value) =>
  text(value, 25) &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
export const verifiedHistoryWorkspace = "6c974a5d5326";

const startingScenarios = [
  {
    title: "Первое обращение",
    when: "Клиент интересуется занятиями и не назвал класс или цель.",
    text: "Здравствуйте! Подскажите, пожалуйста, какой класс и какая цель занятий?",
  },
  {
    title: "Время диагностики",
    when: "Клиент готов выбрать время встречи.",
    text: "Могу предложить время из свободных окон. Когда Вам удобнее?",
  },
];
export async function readVerifiedAiHistory(env, workspaceId) {
  if (
    typeof workspaceId !== "string" ||
    !/^[a-f0-9]{12}$/.test(workspaceId) ||
    env.CABINET_SOURCE_MODE === "synthetic"
  )
    return null;
  const isDobrynina = workspaceId === verifiedHistoryWorkspace;
  const source = (isDobrynina ? env.CABINET_DOBRYNINA_AI : null) ?? env.CABINET_LEGACY_ACCOUNTS;
  if (!source) return null;
  const stored = await source.get(`aisales:prompt:${workspaceId}`, "json");
  const valid = stored && typeof stored === "object" && !Array.isArray(stored);
  const record = isDobrynina
    ? { ...protectedDobryninaDefaults, ...(valid ? stored : {}) }
    : valid
      ? stored
      : null;
  if (!record) return null;
  const history = {};
  for (const key of ["system", "knowledge"]) {
    if (text(record[key], 16000) && record[key].trim()) history[key] = record[key];
  }
  if (
    Array.isArray(record.scripts) &&
    record.scripts.every(
      (item) => item && ["title", "when", "text"].every((key) => typeof item[key] === "string"),
    )
  ) {
    const scripts = JSON.stringify(
      record.scripts.map(({ title, when, text }) => ({ title, when, text })),
      null,
      2,
    );
    if (scripts.length <= 16000 && record.scripts.length > 0) history.scripts = scripts;
  }
  return Object.keys(history).length ? history : null;
}

export function initialCabinetAiSettings(profile, history = null) {
  const fields = [
    profile?.displayName ? `Имя профиля Авито: ${profile.displayName}` : "",
    profile?.profileUrl ? `Профиль Авито: ${profile.profileUrl}` : "",
  ].filter(Boolean);
  return {
    model,
    selfCheck: true,
    mode: "manual",
    system:
      "Подготовь черновик ответа ученику по данным этого кабинета. Не выдумывай цену, расписание, квалификацию или условия. Неизвестные сведения уточняй у преподавателя.",
    knowledge: fields.length ? fields.join("\n") : "",
    scripts: JSON.stringify(startingScenarios, null, 2),
    slots: "",
    diagnosticWindows: [],
    questions: [],
    ...history,
    source: history ? "verified-history" : "cabinet-profile",
  };
}

export function normalizeCabinetAiSettings(input, partial = false) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const normalized = {};
  const accept = (key, valid, required = false) => {
    if (!Object.hasOwn(input, key)) return partial || !required;
    if (!valid(input[key])) return false;
    normalized[key] = input[key];
    return true;
  };
  if (
    !accept("model", (value) => value === model, true) ||
    !accept("selfCheck", (value) => typeof value === "boolean", true) ||
    textFields.some((key) => !accept(key, (value) => text(value, 16000), true)) ||
    !accept("mode", (value) => ["manual", "ai_approval", "ai_auto"].includes(value))
  )
    return null;
  try {
    if (Object.hasOwn(normalized, "scripts") && !Array.isArray(JSON.parse(normalized.scripts)))
      return null;
  } catch {
    return null;
  }
  if (Object.hasOwn(input, "diagnosticWindows")) {
    const { diagnosticWindows } = input;
    if (
      !Array.isArray(diagnosticWindows) ||
      diagnosticWindows.length > 120 ||
      !diagnosticWindows.every((window) => window && id(window.id) && timestamp(window.startsAt)) ||
      new Set(diagnosticWindows.map(({ id }) => id)).size !== diagnosticWindows.length
    )
      return null;
    normalized.diagnosticWindows = diagnosticWindows.map(({ id, startsAt }) => ({ id, startsAt }));
  }
  if (Object.hasOwn(input, "questions")) {
    const { questions } = input;
    if (
      !Array.isArray(questions) ||
      questions.length > 40 ||
      !questions.every(
        (item) =>
          item &&
          id(item.id) &&
          text(item.question, 5000) &&
          item.question.trim() &&
          text(item.answer, 1500) &&
          (!item.source || (id(item.source.leadId) && id(item.source.messageId))),
      ) ||
      new Set(questions.map(({ id }) => id)).size !== questions.length
    )
      return null;
    normalized.questions = questions.map(({ id, question, answer, source }) => ({
      id,
      question,
      answer,
      ...(source ? { source: { leadId: source.leadId, messageId: source.messageId } } : {}),
    }));
  }
  return normalized;
}
