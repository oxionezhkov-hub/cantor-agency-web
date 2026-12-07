import { chromium, expect } from "playwright/test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { initialCabinetAiSettings, managedAiModels } from "./cabinet-ai-settings.mjs";

const base = process.argv[2] || "http://127.0.0.1:9172";
const output = process.argv[3] || "/tmp/cantor-ai-parity";
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  for (const fixture of [
    {
      width: 1440,
      workspaceId: "111111111111",
      name: "Преподаватель Альфа",
      subject: "Геометрия",
      foreign: "Преподаватель Бета",
    },
    {
      width: 390,
      workspaceId: "222222222222",
      name: "Преподаватель Бета",
      subject: "",
      foreign: "Преподаватель Альфа",
    },
  ]) {
    const { width, workspaceId, name, subject, foreign } = fixture;
    const topic = subject ? "Геометрия подтверждена" : "Биология";
    let processedProfile = {
      editable: true,
      fields: { subject, formats: "Онлайн", geography: "", terms: "", cases: "" },
      updatedAt: 0,
    };
    const profile = {
      displayName: name,
      profileUrl: `https://example.test/profiles/${workspaceId}`,
    };
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    let persisted = initialCabinetAiSettings(profile, {
      knowledge: `Основа текущего кабинета · ${name}\nС кем работает: 5–11 классы`,
      scripts: JSON.stringify([
        { title: "Диагностика", when: "Выбирают дату", text: "Подскажите, какое время удобно?" },
      ]),
    });
    const patches = [];
    const generations = [];
    await ctx.route("**/api/**", (route) =>
      route.fulfill({ status: 404, json: { error: "unexpected_route" } }),
    );
    await ctx.route("**/api/cabinet/session", (route) =>
      route.fulfill({
        json: {
          role: "tester",
          workspaceId,
          employeeId: "reviewer",
          name: "Проверяющий",
          mustChangePassword: false,
        },
      }),
    );
    await ctx.route("**/api/cabinet/bootstrap", (route) =>
      route.fulfill({
        json: {
          workspaceId,
          tutor: profile.displayName,
          subject,
          tutorProfile: processedProfile,
          readAt: "2026-12-01T00:00:00Z",
          profileFacts: {
            confirmed: profile,
            suggestions: [],
            catalog: {
              activeCount: 1,
              examples: [{ title: `Материал ${name}`, city: "Омск" }],
              observedAt: "2026-12-01T00:00:00Z",
            },
          },
          feed: {
            sheetUrl: "https://example.test/own-sheet",
            enabled: true,
            tabs: ["Тест"],
            xmlUrl: null,
            builtAt: "2026-12-01T00:00:00Z",
            adCount: 1,
            problems: [],
            advertisedTutorFacts: {
              source: "linked-feed",
              observedAt: "2026-12-01T00:00:00Z",
              rows: 1,
              subjects: [{ value: subject ? "Предмет из рекламы Альфа" : "Биология", rows: 1 }],
              formats: [{ value: "Онлайн", rows: 1 }],
            },
          },
          catalogAt: 1,
          chatsAt: 1,
          ads: [],
          daily: [],
          chats: [
            {
              id: "chat-1",
              name: "Синтетический собеседник",
              lastAt: 1796058000000,
              lastText: "Как записаться?",
              lastAuthor: "client",
              lastMessageId: "m1",
            },
          ],
        },
      }),
    );
    await ctx.route("**/api/cabinet/tutor-profile", (route) => {
      const { workspaceId: requested, fields } = route.request().postDataJSON();
      assert.equal(requested, workspaceId);
      assert.deepEqual(fields, { subject: topic });
      processedProfile = {
        ...processedProfile,
        fields: { ...processedProfile.fields, ...fields },
        updatedAt: 1,
      };
      return route.fulfill({ json: { profile: processedProfile } });
    });
    let rejectNextSave = false;
    await ctx.route("**/api/cabinet/ai-settings", (route) => {
      if (route.request().method() === "POST") {
        const { patch, workspaceId: requested } = route.request().postDataJSON();
        assert.equal(requested, workspaceId);
        if (rejectNextSave) {
          rejectNextSave = false;
          return route.fulfill({ status: 503, json: { error: "test_save_failure" } });
        }
        patches.push(patch);
        persisted = { ...persisted, ...patch };
      }
      return route.fulfill({ json: { settings: persisted, models: managedAiModels } });
    });
    await ctx.route("**/api/cabinet/ai-generate", (route) => {
      const generation = route.request().postDataJSON();
      assert.equal(generation.workspaceId, workspaceId);
      generations.push(generation);
      return route.fulfill({ json: { text: "Тестовый черновик ответа." } });
    });
    const writes = [];
    const page = await ctx.newPage();
    page.on("request", (request) => {
      if (request.method() === "POST") writes.push(new URL(request.url()).pathname);
    });
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(base + "/?section=chats&view=ai", { waitUntil: "networkidle" });
    const manager = page.getByRole("region", { name: "ИИ-менеджер" });
    const tabs = manager.getByRole("tablist").getByRole("tab");
    await expect(tabs.first()).toHaveText("Настройки");
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
    await expect(manager.getByRole("combobox", { name: "Модель ответа" })).toBeEnabled();
    await expect(manager.getByRole("radio", { name: /Ручной/ })).toBeChecked();
    await expect(manager.getByRole("button", { name: "Сохранить настройки" })).toHaveCount(0);
    await expect(manager.getByRole("button", { name: "Календарь диагностик" })).toHaveCount(0);
    await page.screenshot({ path: `${output}/${width}-settings.png` });
    await manager.getByRole("radio", { name: /^Согласование/ }).check();
    await expect.poll(() => persisted.mode).toBe("ai_approval");
    rejectNextSave = true;
    await manager.getByRole("radio", { name: /Автоматический/ }).check();
    await expect(manager.getByRole("alert")).toHaveText("Изменения пока не сохранены.");
    await manager.getByRole("button", { name: "Повторить" }).click();
    await expect.poll(() => persisted.mode).toBe("ai_auto");
    const selfCheck = manager.getByRole("switch", { name: "Проверять ответ перед согласованием" });
    await selfCheck.click();
    await expect.poll(() => persisted.selfCheck).toBe(false);
    await manager.getByRole("tab", { name: "База знаний" }).click();
    await expect(manager.getByText(profile.displayName, { exact: true })).toBeVisible();
    await manager.getByRole("button", { name: "О преподавателе" }).click();
    await expect(manager.getByRole("textbox", { name: "О преподавателе" })).toHaveValue(
      `Основа текущего кабинета · ${name}`,
    );
    await manager
      .getByRole("textbox", { name: "О преподавателе" })
      .fill("Уточнённая основа кабинета");
    await expect.poll(() => persisted.knowledge).toContain("Уточнённая основа кабинета");
    await page.screenshot({ path: `${output}/${width}-knowledge.png` });
    await manager.getByRole("tab", { name: "Сценарии" }).click();
    await manager.getByRole("button", { name: /Диагностика Выбирают дату/ }).click();
    await expect(manager.getByRole("textbox", { name: "Ответ сценария 1" })).toHaveValue(
      "Подскажите, какое время удобно?",
    );
    await manager
      .getByRole("textbox", { name: "Ответ сценария 1" })
      .fill("Давайте согласуем время.");
    await expect.poll(() => persisted.scripts).toContain("Давайте согласуем время.");
    await page.screenshot({ path: `${output}/${width}-scenarios.png` });
    await manager.getByRole("tab", { name: "Календарь" }).click();
    await manager.getByRole("textbox", { name: "Дата свободного окна" }).fill("24.12.2030");
    await manager.getByRole("button", { name: "Добавить окно" }).click();
    await expect.poll(() => persisted.diagnosticWindows.length).toBe(1);
    await manager.getByRole("button", { name: /Изменить окно/ }).click();
    await manager.getByRole("textbox", { name: "Дата свободного окна" }).fill("25.12.2030");
    await manager.getByRole("button", { name: "Сохранить окно" }).click();
    await expect
      .poll(() => persisted.diagnosticWindows[0]?.startsAt)
      .toBe("2030-12-25T07:00:00.000Z");
    await page.screenshot({ path: `${output}/${width}-calendar.png` });
    await manager.getByRole("tab", { name: "Тестовый чат" }).click();
    await expect(manager.getByRole("combobox", { name: "Модель ответа" })).toHaveCount(0);
    await expect(manager.getByText(/Симуляция автоматического ответа/)).toBeVisible();
    await manager.getByRole("textbox", { name: "Напишите как клиент" }).fill("Как записаться?");
    await manager.getByRole("button", { name: "Отправить тестовое сообщение" }).click();
    await expect(manager.getByText("Тестовый черновик ответа.")).toBeVisible();
    assert.deepEqual(generations.at(-1).availableStarts, ["2030-12-25T07:00:00.000Z"]);
    await page.reload({ waitUntil: "networkidle" });
    await expect(manager.getByRole("radio", { name: /Автоматический/ })).toBeChecked();
    await expect(selfCheck).toHaveAttribute("aria-checked", "false");
    await manager.getByRole("tab", { name: "Календарь" }).click();
    await expect(manager.getByText(/25 декабря.*Свободно/)).toBeVisible();
    if (subject) {
      await page.goto(base + "/?section=acc&focus=tutor");
      const subjectField = page.getByRole("textbox", { name: /Предмет и цели занятий/ });
      await expect(subjectField).toHaveValue(subject);
      await subjectField.fill(topic);
      await page.getByRole("button", { name: "Сохранить профиль" }).click();
      await expect(page.getByText("Профиль сохранён.")).toBeVisible();
      await page.reload();
      await expect(subjectField).toHaveValue(topic);
      await expect(page.getByRole("textbox", { name: /Форматы занятий/ })).toHaveValue("Онлайн");
      await page.goto(base + "/?section=chats&view=ai");
      await manager.getByRole("tab", { name: "База знаний" }).click();
      await manager.getByText(/Сведения о занятиях/).click();
      await expect(manager.getByText(topic, { exact: true })).toBeVisible();
      await expect(manager.getByRole("textbox", { name: "О преподавателе" })).toHaveCount(0);
    }
    await page.goto(base + "/?section=ads&focus=generate", { waitUntil: "networkidle" });
    const brief = page.getByRole("log", { name: "Бриф объявления" });
    await expect(brief).toBeVisible();
    await expect(page.getByText(foreign, { exact: true })).toHaveCount(0);
    await brief.getByText("Примеры действующих объявлений этого кабинета").click();
    await expect(brief.getByText(`Материал ${name} · Омск`)).toBeVisible();
    await expect(brief.getByText(`Материал ${foreign}`, { exact: false })).toHaveCount(0);
    const respond = async (label, value) => {
      await page.getByLabel(label, { exact: true }).fill(value);
      await page.getByRole("button", { name: "Ответить", exact: true }).click();
    };
    if (subject) await expect(brief.getByText(topic, { exact: true })).toBeVisible();
    else {
      await expect(page.getByLabel("Предмет", { exact: true })).toHaveValue("");
      await page.getByText("Варианты из связанной автозагрузки", { exact: true }).click();
      await page.getByRole("button", { name: topic, exact: true }).click();
      await expect(page.getByLabel("Предмет", { exact: true })).toHaveValue(topic);
      await page.getByRole("button", { name: "Ответить", exact: true }).click();
    }
    await respond("Ученики и задача", "Подготовка школьников к экзаменам");
    await respond("Города объявления", width === 1440 ? "Казань" : "Омск");
    await respond("Цена занятия, ₽", width === 1440 ? "1500" : "2100");
    await page.getByRole("button", { name: "Пропустить", exact: true }).click();
    await page.getByRole("button", { name: "Подготовить черновик", exact: true }).click();
    await expect(page.getByLabel("Заголовок", { exact: true })).toHaveValue(`Репетитор — ${topic}`);
    await expect(
      page.getByRole("button", { name: "Согласовать и перейти к картинкам" }),
    ).toBeEnabled();
    await page.screenshot({ path: `${output}/${width}-guided-ad.png` });
    assert.ok(
      writes.every((path) =>
        [
          "/api/cabinet/ai-settings",
          "/api/cabinet/ai-generate",
          "/api/cabinet/tutor-profile",
        ].includes(path),
      ),
    );
    assert.deepEqual(pageErrors, []);
    assert.ok(patches.length >= 6);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    console.log(
      `${width}px: scoped knowledge/scenarios, calendar, autosave retry/reload, simulated generation passed`,
    );
    await ctx.close();
  }
} finally {
  await browser.close();
}
