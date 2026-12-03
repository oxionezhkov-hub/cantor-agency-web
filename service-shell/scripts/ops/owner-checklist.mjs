export const template = [
  ["access", "Доступ", "Проверить вход сотрудника и смену временного пароля"],
  ["import", "Доступ", "Проверить прогресс импорта и данные Авито"],
  ["ads", "Проверка сервиса", "Открыть объявления и сверить статусы"],
  ["dialogs", "Проверка сервиса", "Открыть диалог и проверить черновик ИИ"],
  ["sheet", "Проверка сервиса", "Сверить данные Google Таблицы и автозагрузки"],
  ["mailings", "Проверка сервиса", "Проверить сценарий рассылок и предпросмотр"],
  ["comments", "Проверка сервиса", "Оставить комментарий и найти его в админке"],
].map(([id, group, title]) => ({ id, group, title, note: "", done: false }));

export function checklistCommand(input) {
  const title = typeof input.title === "string" ? input.title.trim() : null;
  const note = typeof input.note === "string" ? input.note.trim() : null;
  if (input.action === "add") {
    return title && title.length <= 160 ? { action: "add", title } : null;
  }
  if (
    input.action !== "update" ||
    typeof input.id !== "string" ||
    !/^[a-z0-9-]{1,48}$/.test(input.id)
  )
    return null;
  const update = {};
  if (typeof input.done === "boolean") update.done = input.done;
  if (title && title.length <= 160) update.title = title;
  if (note !== null && note.length <= 500) update.note = note;
  if (["done", "title", "note"].some((key) => key in input && !(key in update))) return null;
  return Object.keys(update).length ? { action: "update", id: input.id, update } : null;
}
