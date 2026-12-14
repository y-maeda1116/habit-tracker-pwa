import { test, expect, type Page } from "@playwright/test";

const at = (iso: string) => new Date(`${iso}T09:00:00+09:00`);

async function open(page: Page, iso: string) {
  await page.clock.setFixedTime(at(iso));
  await page.goto("./");
}

async function addHabit(page: Page, title: string) {
  await page.getByPlaceholder("新しい習慣（例: 腹筋10回）").fill(title);
  await page.getByRole("button", { name: "追加" }).click();
  await expect(card(page, title)).toBeVisible();
}

const card = (page: Page, title: string) =>
  page.locator(".habit-card").filter({ has: page.locator(".habit-title-row span", { hasText: title }) });

const tab = (page: Page, name: "今日" | "月間" | "設定") =>
  page.locator("nav.tabs button", { hasText: name });

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.clear());
});

test("習慣を追加・削除できる。空白だけの名前は追加されない", async ({ page }) => {
  await open(page, "2026-12-16");
  await expect(page.locator("h1")).toHaveText("2026年12月16日水曜日");
  await addHabit(page, "腹筋10回");
  await addHabit(page, "読書");
  await expect(page.locator(".habit-card")).toHaveCount(2);

  await page.getByPlaceholder("新しい習慣（例: 腹筋10回）").fill("   ");
  await page.getByRole("button", { name: "追加" }).click();
  await expect(page.locator(".habit-card")).toHaveCount(2);

  await card(page, "腹筋10回").locator(".icon-btn").click();
  await expect(page.locator(".habit-card")).toHaveCount(1);
  await page.reload();
  await expect(page.locator(".habit-card")).toHaveCount(1);
  await expect(card(page, "読書")).toBeVisible();
});

test("チェックで今日の達成がつき、連続日数と直近 7 日のドットが日をまたいで変わる", async ({ page }) => {
  await open(page, "2026-12-14");
  await addHabit(page, "腹筋10回");
  const c = () => card(page, "腹筋10回");

  await expect(c().locator(".streak")).toHaveText("🔥0日");
  await c().getByRole("button", { name: "達成する" }).click();
  await expect(c().locator(".check-btn")).toHaveClass(/is-done/);
  await expect(c().locator(".streak")).toHaveText("🔥1日");
  await expect(c().locator(".dot.is-done")).toHaveCount(1);
  // ドットは古い順。いちばん右が今日
  await expect(c().locator(".dot").last()).toHaveClass(/is-done/);

  // 取り消しもできる
  await c().getByRole("button", { name: "達成を取り消す" }).click();
  await expect(c().locator(".streak")).toHaveText("🔥0日");
  await c().getByRole("button", { name: "達成する" }).click();

  // 翌日: まだチェックしていないので今日は未達成。昨日のドットは残る
  await open(page, "2026-12-15");
  await expect(c().locator(".check-btn")).not.toHaveClass(/is-done/);
  await expect(c().locator(".dot.is-done")).toHaveCount(1);
  await expect(c().locator(".dot").nth(5)).toHaveClass(/is-done/);
  await c().getByRole("button", { name: "達成する" }).click();
  await expect(c().locator(".streak")).toHaveText("🔥2日");

  // 1 日あけると連続はとぎれる
  await open(page, "2026-12-17");
  await c().getByRole("button", { name: "達成する" }).click();
  await expect(c().locator(".streak")).toHaveText("🔥1日");
  await expect(c().locator(".dot.is-done")).toHaveCount(3);

  // 8 日後には、最初の日はドットから外れる
  await open(page, "2026-12-21");
  await expect(c().locator(".dot.is-done")).toHaveCount(2);
});

test("月間カレンダーに達成した日が出て、月を行き来できる", async ({ page }) => {
  await open(page, "2026-12-31");
  await addHabit(page, "読書");
  await card(page, "読書").getByRole("button", { name: "達成する" }).click();
  await open(page, "2027-01-01");
  await card(page, "読書").getByRole("button", { name: "達成する" }).click();

  await tab(page, "月間").click();
  await expect(page.getByText("2027年 1月")).toBeVisible();
  // 1 月のマスで達成は 1 日だけ。前の月の 12/31 は月の外として出る
  await expect(page.locator(".cal-cell.is-done:not(.is-out)")).toHaveCount(1);
  await expect(page.locator(".cal-cell.is-done.is-out")).toHaveCount(1);

  await page.getByRole("button", { name: "◀" }).click();
  await expect(page.getByText("2026年 12月")).toBeVisible();
  await expect(page.locator(".cal-cell.is-done:not(.is-out)")).toHaveCount(1);
  await expect(page.locator(".cal-cell.is-done:not(.is-out)")).toHaveText("31");

  await page.getByRole("button", { name: "▶" }).click();
  await page.getByRole("button", { name: "▶" }).click();
  await expect(page.getByText("2027年 2月")).toBeVisible();
  await expect(page.locator(".cal-cell.is-done:not(.is-out)")).toHaveCount(0);
});

test("月間カレンダーで習慣を切り替えると、その習慣の記録が出る", async ({ page }) => {
  await open(page, "2026-12-16");
  await addHabit(page, "腹筋10回");
  await addHabit(page, "読書");
  await card(page, "読書").getByRole("button", { name: "達成する" }).click();

  await tab(page, "月間").click();
  await page.locator(".screen-month select").selectOption({ label: "腹筋10回" });
  await expect(page.locator(".cal-cell.is-done")).toHaveCount(0);
  await page.locator(".screen-month select").selectOption({ label: "読書" });
  await expect(page.locator(".cal-cell.is-done")).toHaveCount(1);
});

test("月間カレンダーで選んでいた習慣を消すと、残った習慣の記録が出る", async ({ page }) => {
  await open(page, "2026-12-16");
  await addHabit(page, "腹筋10回");
  await addHabit(page, "読書");
  await card(page, "読書").getByRole("button", { name: "達成する" }).click();
  // 起動し直すと、月間カレンダーは先頭の「腹筋10回」を選んだ状態になる
  await page.reload();
  await card(page, "腹筋10回").locator(".icon-btn").click();

  await tab(page, "月間").click();
  await expect(page.locator(".screen-month select")).toHaveValue(
    await page.evaluate(() => JSON.parse(localStorage.getItem("habit-tracker:habits")!)[0].id),
  );
  await expect(page.locator(".cal-cell.is-done")).toHaveCount(1);
});

test("テーマの切り替えが効き、再読み込みしても残る", async ({ page }) => {
  await open(page, "2026-12-16");
  await tab(page, "設定").click();
  await page.locator(".screen-settings select").selectOption("light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await tab(page, "設定").click();
  await page.locator(".screen-settings select").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("通知時刻は 0〜23 だけ保存される", async ({ page }) => {
  await open(page, "2026-12-16");
  await tab(page, "設定").click();
  const hour = page.locator('.screen-settings input[type="number"]');
  await hour.fill("7");
  await hour.dispatchEvent("change");
  await hour.fill("24");
  await hour.dispatchEvent("change");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("habit-tracker:settings")!));
  expect(saved.notifyHour).toBe(7);
  // 通知の許可の状態はブラウザによって違うので、表示があることだけ見る
  await expect(page.getByText(/^通知: /)).toBeVisible();
});

test("オフラインでも再読み込みして使える（Service Worker）", async ({ page, context }) => {
  await open(page, "2026-12-16");
  await addHabit(page, "腹筋10回");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // Service Worker がページを制御するまで待つ
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(card(page, "腹筋10回")).toBeVisible();
  await card(page, "腹筋10回").getByRole("button", { name: "達成する" }).click();
  await expect(card(page, "腹筋10回").locator(".streak")).toHaveText("🔥1日");
  await context.setOffline(false);
});
