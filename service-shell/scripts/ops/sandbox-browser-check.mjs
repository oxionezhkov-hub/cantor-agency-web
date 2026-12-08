import { chromium, expect } from "playwright/test";
import assert from "node:assert/strict";
const base = process.argv[2] || "http://127.0.0.1:9174";
const workspaceId = "111111111111";
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const areas = new Map();
const unexpected = [];
let injectConflict = true;

async function open(width) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  await ctx.route("**/api/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    if (r.request().method() !== "GET") unexpected.push(path);
    return r.fulfill({ status: 404, json: { error: "unexpected" } });
  });
  await ctx.route("**/api/cabinet/session", (r) =>
    r.fulfill({
      json: {
        role: "tester",
        workspaceId,
        employeeId: `staff-${width}`,
        name: "Проверка",
        mustChangePassword: false,
      },
    }),
  );
  await ctx.route("**/api/cabinet/bootstrap", (r) =>
    r.fulfill({
      json: {
        workspaceId,
        sandbox: true,
        tutor: "Учебный кабинет",
        subject: "",
        ads: [],
        chats: [],
        daily: [],
      },
    }),
  );
  await ctx.route("**/api/cabinet/sandbox-state**", (r) => {
    const req = r.request();
    const url = new URL(req.url());
    const body = req.method() === "POST" ? req.postDataJSON() : null;
    const area = body?.area ?? url.searchParams.get("area");
    assert.equal(body?.workspaceId ?? url.searchParams.get("workspaceId"), workspaceId);
    let current = areas.get(area) ?? { area, revision: 0, value: null };
    if (body && area === "preferences" && injectConflict) {
      injectConflict = false;
      current = { area, revision: 1, value: { marker: "Изменение второго сотрудника" } };
      areas.set(area, current);
      return r.fulfill({ status: 409, json: { error: "revision_conflict" } });
    }
    if (body) {
      assert.equal(body.revision, current.revision);
      current = { area, revision: current.revision + 1, value: body.value };
      areas.set(area, current);
    }
    return r.fulfill({ json: current });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { ctx, page, errors };
}
try {
  const desktop = await open(1440);
  const p = desktop.page;
  await p.goto(base + "/?section=chats");
  await expect(p.getByRole("button", { name: /Открыть обращение/ })).toHaveCount(0);
  await p.getByRole("button", { name: "Создать тестовый диалог" }).click();
  await p.getByLabel("Имя собеседника").fill("Тестовый ученик");
  await p.getByLabel("Первое сообщение").fill("Когда можно начать?");
  await p.getByRole("button", { name: "Создать", exact: true }).click();
  await expect(
    p
      .getByRole("region", { name: "Сообщения: Тестовый ученик" })
      .getByText("Когда можно начать?", { exact: true }),
  ).toBeVisible();
  await p.getByRole("textbox", { name: "Ответ Тестовый ученик" }).fill("Можно начать завтра.");
  await p.getByRole("button", { name: "Добавить ответ в тестовый диалог" }).click();
  await expect.poll(() => areas.get("crm")?.value?.messages?.length).toBe(2);

  await p.goto(base + "/?section=ads");
  await expect(p.locator(".aw-ad")).toHaveCount(0);
  await p.goto(base + "/?section=ads&focus=generate");
  const respond = async (label, text) => {
    await p.getByLabel(label, { exact: true }).fill(text);
    await p.getByRole("button", { name: "Ответить", exact: true }).click();
  };
  await respond("Предмет", "Тестовая физика");
  await respond("Ученики и задача", "Уроки для старшеклассников");
  await respond("Формат занятий", "Онлайн");
  await respond("Города объявления", "Казань");
  await respond("Цена занятия, ₽", "1500");
  await p.getByRole("button", { name: "Пропустить" }).click();
  await p.getByRole("button", { name: "Подготовить черновик" }).click();
  await p.getByRole("button", { name: "Согласовать и перейти к картинкам" }).click();
  await p.getByRole("button", { name: "Добавить без картинки" }).click();
  await expect.poll(() => areas.get("ads")?.value?.items?.length).toBe(1);

  await p.goto(base + "/?section=acc");
  await expect(p.getByText("Авито не подключён")).toBeVisible();
  await p.getByLabel("Имя", { exact: true }).fill("Сохранённый профиль");
  await p.getByRole("button", { name: "Сохранить профиль" }).click();
  await expect
    .poll(() => areas.get("preferences")?.value?.profile?.name)
    .toBe("Сохранённый профиль");
  assert.equal(areas.get("preferences").value.marker, "Изменение второго сотрудника");
  assert.deepEqual(desktop.errors, []);
  await desktop.ctx.close();

  const mobile = await open(390);
  const m = mobile.page;
  await m.goto(base + "/?section=chats");
  await m.getByRole("button", { name: "Открыть обращение: Тестовый ученик" }).click();
  await expect(
    m
      .getByRole("region", { name: "Сообщения: Тестовый ученик" })
      .getByText("Можно начать завтра.", { exact: true }),
  ).toBeVisible();
  await m.screenshot({ path: "/tmp/cantor-sandbox-dialog-mobile.png" });
  await m.goto(base + "/?section=ads");
  await m.getByRole("button", { name: /Тестовая физика/ }).click();
  await m.getByLabel("Заголовок", { exact: true }).fill("Редакция второго сотрудника");
  await m.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect
    .poll(() => areas.get("ads")?.value?.items?.[0]?.title)
    .toBe("Редакция второго сотрудника");
  await m.goto(base + "/?section=acc");
  await expect(m.getByLabel("Имя", { exact: true })).toHaveValue("Сохранённый профиль");
  await m.screenshot({ path: "/tmp/cantor-sandbox-settings-mobile.png" });
  assert.deepEqual(mobile.errors, []);
  assert.deepEqual(unexpected, []);
  await mobile.ctx.close();
  console.log(
    "Sandbox: empty first visit, dialogue, guided ad, cross-device edit, profile and concurrent change passed.",
  );
} finally {
  await browser.close();
}
