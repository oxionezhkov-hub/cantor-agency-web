import { chromium, expect } from "playwright/test";
import assert from "node:assert/strict";

const base = process.argv[2] || "http://127.0.0.1:9174";
const first = { id: "111111111111", name: "Кабинет Альфа" };
const second = { id: "222222222222", name: "Кабинет Бета" };
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    let signedIn = false;
    let active = null;
    let denySwitch = true;
    let assigned = [first, second];
    const requests = [];
    const session = () => ({
      staffId: "staff-fixture",
      name: "Сотрудник",
      admin: false,
      cabinets: assigned,
      activeCabinetId: active?.id ?? null,
    });
    const deny = (route) => route.fulfill({ status: 401, json: { error: "unauthorized" } });
    await context.route("**/api/**", (route) =>
      route.fulfill({ status: 404, json: { error: "fixture_not_found" } }),
    );
    await context.route("**/api/staff/exchange", (route) => {
      assert.deepEqual(route.request().postDataJSON(), { token: "fixture-secret" });
      signedIn = true;
      return route.fulfill({ json: session() });
    });
    await context.route("**/api/staff/session", (route) =>
      signedIn ? route.fulfill({ json: session() }) : deny(route),
    );
    await context.route("**/api/staff/switch", (route) => {
      if (!signedIn) return deny(route);
      const { workspaceId } = route.request().postDataJSON();
      requests.push(workspaceId);
      const candidate = assigned.find(({ id }) => id === workspaceId);
      if (!candidate || (candidate === second && denySwitch)) {
        return route.fulfill({ status: 403, json: { error: "cabinet_scope_required" } });
      }
      active = candidate;
      return route.fulfill({ json: session() });
    });
    await context.route("**/api/cabinet/session", (route) =>
      signedIn && active
        ? route.fulfill({
            json: {
              role: "tester",
              workspaceId: active.id,
              name: "Сотрудник",
              mustChangePassword: false,
            },
          })
        : deny(route),
    );
    await context.route("**/api/cabinet/bootstrap", (route) =>
      signedIn && active
        ? route.fulfill({
            json: {
              workspaceId: active.id,
              tutor: active.name,
              subject: "Тестовый предмет",
              ads: [],
              daily: [],
              readAt: "2026-12-01T00:00:00Z",
              catalogAt: null,
              chatsAt: null,
              chats: [],
            },
          })
        : deny(route),
    );
    await context.route("**/api/staff/logout", (route) => {
      signedIn = false;
      active = null;
      return route.fulfill({ json: { ok: true } });
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/staff#access=fixture-secret");
    await expect(page.getByRole("heading", { name: "Выберите кабинет" })).toBeVisible();
    assert.equal(new URL(page.url()).hash, "");
    await expect(page.getByRole("button", { name: "Чужой кабинет" })).toHaveCount(0);
    await page.getByRole("button", { name: first.name }).click();
    await expect(page).toHaveURL(base + "/");
    await expect(
      page.getByRole("navigation", { name: "Разделы", includeHidden: true }),
    ).toBeAttached();

    const mirror = await context.newPage();
    await mirror.goto(base + "/?section=chats");
    await expect(mirror.locator(".workspace-profile")).toContainText(first.name);

    if (width === 390) await page.getByRole("button", { name: "Открыть меню" }).click();
    const card = page.getByRole("button", { name: "Переключить кабинет" });
    await expect(card).toContainText(first.name);
    await card.focus();
    await page.keyboard.press("Enter");
    const picker = page.getByRole("dialog", { name: "Выбор кабинета" });
    await expect(picker.locator("[aria-current=true]")).toContainText(first.name);
    await page.keyboard.press("Escape");
    await expect(card).toBeFocused();
    await card.click();
    await picker.getByRole("button", { name: second.name }).click();
    await expect(picker.getByRole("alert")).toBeVisible();
    await expect(card).toContainText(first.name);
    denySwitch = false;
    await picker.getByRole("button", { name: second.name }).click();
    await expect(mirror.locator(".workspace-profile")).toContainText(second.name);
    await expect(page.locator(".workspace-profile")).toContainText(second.name);
    await expect(page.locator("body")).not.toContainText(first.name);
    assigned = [second];
    await page.reload();
    await expect(page.locator(".workspace-profile")).toContainText(second.name);
    await expect(
      page.getByRole("button", { name: "Переключить кабинет", includeHidden: true }),
    ).toHaveCount(0);
    assert.deepEqual(requests, [first.id, second.id, second.id]);
    assert.deepEqual(errors, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await context.close();
    console.log(
      `${width}px: entry claim, authorized list, keyboard, refused switch and two-tab state reset`,
    );
  }
} finally {
  await browser.close();
}
