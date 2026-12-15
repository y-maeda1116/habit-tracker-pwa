import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { msUntilNextNotify } from "./notifications";

// CI は UTC で動くので、このファイルだけ夏時間のあるロンドンに切り替える（Node は実行中の TZ の変更を反映する）
describe("msUntilNextNotify と夏時間", () => {
  const original = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "Europe/London";
  });
  afterAll(() => {
    process.env.TZ = original;
  });

  it("切り替えが効いている（2024-03-31 は 23 時間）", () => {
    expect(new Date(2024, 2, 31, 12).getTimezoneOffset()).toBe(-60);
    expect(new Date(2024, 3, 1).getTime() - new Date(2024, 2, 31).getTime()).toBe(23 * 3_600_000);
  });

  it("今日の通知時刻が存在しない日でも、翌日はちょうど通知時刻に起きる", () => {
    for (let day = 1; day <= 366; day++) {
      for (const h of [0, 1, 2, 3]) {
        // 通知時刻を過ぎた 23:30 から、次の通知までの待ち時間を求める
        const now = new Date(2024, 0, day, 23, 30, 0, 0);
        const t = new Date(now.getTime() + msUntilNextNotify(now, h));
        const want = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, h, 0, 0, 0);
        expect(t.getTime()).toBe(want.getTime());
      }
      // 通知時刻ちょうどに起きたとき（今日の h 時が存在しない日は、寄せられた時刻）
      for (const h of [1, 2]) {
        const now = new Date(2024, 0, day, h, 0, 0, 0);
        const t = new Date(now.getTime() + msUntilNextNotify(now, h));
        const want = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, h, 0, 0, 0);
        expect(t.getTime()).toBe(want.getTime());
      }
    }
  });
});
