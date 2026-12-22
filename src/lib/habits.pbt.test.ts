import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { addDays, buildMonthGrid, toISODate } from "./dates.js";
import { getStreak } from "./habits.js";
import {
  msUntilNextNotify,
  notifyIfPending,
  createNotifyScheduler,
  NOTIFY_CHECK_OFFSET_MS,
  type NotifyDeps,
  type NotificationPermissionLike,
  type TimerApi,
} from "./notifications.js";

// 別途の検証で確かめた性質を、実装そのものに対するプロパティテストにしたもの。

const DAY_MS = 86_400_000;
// 夏時間の切り替え日は 1 日が 23 時間・25 時間になる（CI の UTC や日本では起きないが、利用者の端末では起きる）
const HOUR_MS = 3_600_000;
/** モデル: 次の通知時刻（今日の h 時。過ぎていれば、暦の上で翌日の h 時） */
function nextTargetModel(now: Date, h: number): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, 0, 0, 0);
  if (today.getTime() > now.getTime()) return today.getTime();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, h, 0, 0, 0).getTime();
}
const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number): number =>
  [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

// 月末・月初・うるう日・年またぎを多めに混ぜた日付
const dateArb: fc.Arbitrary<Date> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.date({
      min: new Date(1990, 0, 1),
      max: new Date(2100, 11, 31),
      noInvalidDate: true,
    }),
  },
  {
    weight: 3,
    arbitrary: fc
      .record({
        y: fc.constantFrom(1900, 1999, 2000, 2024, 2026, 2027, 2028, 2100),
        m: fc.integer({ min: 1, max: 12 }),
        pick: fc.constantFrom("first", "last", "feb29", "dec31", "jan1"),
        hh: fc.constantFrom(0, 12, 23),
        mi: fc.constantFrom(0, 59),
      })
      .map(({ y, m, pick, hh, mi }) => {
        if (pick === "first") return new Date(y, m - 1, 1, hh, mi);
        if (pick === "last") return new Date(y, m - 1, daysIn(y, m), hh, mi);
        if (pick === "feb29") return new Date(y, 1, isLeap(y) ? 29 : 28, hh, mi);
        if (pick === "dec31") return new Date(y, 11, 31, hh, mi);
        return new Date(y, 0, 1, hh, mi);
      }),
  }
);

describe("getStreak（連続日数）", () => {
  // 今日から i 日前（0 = 今日）が達成かどうかの配列を作り、records に載せる
  const doneArb = fc.oneof(
    fc.array(fc.boolean(), { minLength: 0, maxLength: 40 }),
    // 長い連続（月またぎ・年またぎ）、途中 1 日だけ抜け
    fc
      .record({ n: fc.integer({ min: 0, max: 80 }), gap: fc.integer({ min: 0, max: 80 }) })
      .map(({ n, gap }) => Array.from({ length: 81 }, (_, i) => i < n && i !== gap)),
    fc.constant(Array.from({ length: 40 }, () => true)),
    fc.constant([] as boolean[])
  );
  const dayArb = dateArb.map((d) => toISODate(d));

  const build = (today: string, done: boolean[]) => {
    const days: Record<string, boolean> = {};
    done.forEach((v, i) => {
      days[addDays(today, -i)] = v;
    });
    return { h: days };
  };

  // 素朴なモデル: 今日から数えて最初の未達成まで
  const model = (done: boolean[]): number => {
    let k = 0;
    while (k < done.length && done[k]) k++;
    return k;
  };

  it("モデルと一致する（差分テスト）", () => {
    fc.assert(
      fc.property(dayArb, doneArb, (today, done) => {
        expect(getStreak(build(today, done), "h", today)).toBe(model(done));
      }),
      { numRuns: 500 }
    );
  });

  it("連続日数 k なら今日から k 日は全部達成、k+1 日目は未達成", () => {
    fc.assert(
      fc.property(dayArb, doneArb, (today, done) => {
        const records = build(today, done);
        const k = getStreak(records, "h", today);
        for (let i = 0; i < k; i++) expect(records.h[addDays(today, -i)]).toBe(true);
        expect(records.h[addDays(today, -k)] === true).toBe(false);
      }),
      { numRuns: 500 }
    );
  });

  it("今日が未達成なら 0", () => {
    fc.assert(
      fc.property(dayArb, doneArb, (today, done) => {
        const d = [false, ...done.slice(1)];
        expect(getStreak(build(today, d), "h", today)).toBe(0);
      }),
      { numRuns: 200 }
    );
  });
});

describe("buildMonthGrid（月のグリッド）", () => {
  const ymArb = fc.oneof(
    fc.record({
      year: fc.integer({ min: 1900, max: 2100 }),
      month: fc.integer({ min: 1, max: 12 }),
    }),
    // うるう年の 2 月、平年の 2 月、1 日が土曜の 31 日の月など
    fc.record({
      year: fc.constantFrom(1900, 2000, 2023, 2024, 2025, 2026, 2028, 2100),
      month: fc.constantFrom(1, 2, 3, 12),
    })
  );

  it("42 マスで、日付は連続し、重複しない", () => {
    fc.assert(
      fc.property(ymArb, ({ year, month }) => {
        const g = buildMonthGrid(year, month);
        expect(g).toHaveLength(42);
        expect(new Set(g.map((c) => c.iso)).size).toBe(42);
        for (let i = 1; i < 42; i++) expect(g[i].iso).toBe(addDays(g[i - 1].iso, 1));
      }),
      { numRuns: 500 }
    );
  });

  it("その月の全日を含み、inMonth はその月の日だけ", () => {
    fc.assert(
      fc.property(ymArb, ({ year, month }) => {
        const g = buildMonthGrid(year, month);
        const n = daysIn(year, month);
        const mm = String(month).padStart(2, "0");
        const expected = Array.from(
          { length: n },
          (_, i) => `${year}-${mm}-${String(i + 1).padStart(2, "0")}`
        );
        expect(g.filter((c) => c.inMonth).map((c) => c.iso)).toEqual(expected);
        // 月内の日付は inMonth のものだけ
        expect(g.filter((c) => c.iso.startsWith(`${year}-${mm}-`)).length).toBe(n);
      }),
      { numRuns: 500 }
    );
  });

  it("日曜始まりで、1 日は 1 行目に入る（マス番号 = 曜日 + 日 - 1）", () => {
    fc.assert(
      fc.property(ymArb, ({ year, month }) => {
        const g = buildMonthGrid(year, month);
        const s = new Date(year, month - 1, 1).getDay();
        expect(new Date(year, month - 1, 1 - s).getDay()).toBe(0);
        const first = g.findIndex((c) => c.inMonth);
        expect(first).toBe(s);
        expect(g[first].iso).toBe(toISODate(new Date(year, month - 1, 1)));
        expect(g[s + daysIn(year, month) - 1].inMonth).toBe(true);
        expect(g[s + daysIn(year, month) - 1].iso).toBe(
          toISODate(new Date(year, month - 1, daysIn(year, month)))
        );
      }),
      { numRuns: 500 }
    );
  });
});

describe("msUntilNextNotify（次の通知までの待ち時間）", () => {
  const hourArb = fc.integer({ min: 0, max: 23 });
  // 通知時刻ちょうど・直前・直後・日の終わり・日の始まりを混ぜる
  const nowArb = fc.oneof(
    dateArb,
    fc
      .record({
        d: dateArb,
        h: hourArb,
        off: fc.constantFrom(-1, 0, 1, 999, 59_999, 60_000, 60_001),
      })
      .map(
        ({ d, h, off }) =>
          new Date(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime() + off)
      ),
    fc
      .record({ d: dateArb, ms: fc.constantFrom(0, 1, 86_399_999) })
      .map(
        ({ d, ms }) => new Date(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() + ms)
      )
  );

  it("0 より大きく 1 日以下", () => {
    fc.assert(
      fc.property(nowArb, hourArb, (now, h) => {
        const d = msUntilNextNotify(now, h);
        expect(d).toBeGreaterThan(0);
        expect(d).toBeLessThanOrEqual(DAY_MS + HOUR_MS);
        expect(d).toBe(nextTargetModel(now, h) - now.getTime());
      }),
      { numRuns: 1000 }
    );
  });

  it("待った後の時刻はちょうど通知時刻（h 時 0 分 0 秒）", () => {
    fc.assert(
      fc.property(nowArb, hourArb, (now, h) => {
        const t = new Date(now.getTime() + msUntilNextNotify(now, h));
        expect([t.getMinutes(), t.getSeconds(), t.getMilliseconds()]).toEqual([0, 0, 0]);
        // h 時が存在しない日（夏時間の始まりの日）は、Date が次の時刻に寄せる。それ以外は h 時ちょうど
        const exists = new Date(t.getFullYear(), t.getMonth(), t.getDate(), h).getHours() === h;
        if (exists) expect(t.getHours()).toBe(h);
      }),
      { numRuns: 1000 }
    );
  });

  it("通知時刻の前後 1 秒以内（ミリ秒刻み）でも、範囲と着地時刻が正しい", () => {
    fc.assert(
      fc.property(dateArb, hourArb, fc.integer({ min: -2000, max: 2000 }), (d, h, off) => {
        const now = new Date(
          new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, 0, 0, 0).getTime() + off
        );
        const delay = msUntilNextNotify(now, h);
        expect(delay).toBeGreaterThan(0);
        expect(delay).toBeLessThanOrEqual(DAY_MS + HOUR_MS);
        // 通知時刻を過ぎていなければ当日、過ぎていれば（ちょうども含む）翌日
        expect(delay).toBe(nextTargetModel(now, h) - now.getTime());
      }),
      { numRuns: 500 }
    );
  });

  it("通知時刻ちょうどなら、次は 1 日後", () => {
    fc.assert(
      fc.property(dateArb, hourArb, (d, h) => {
        const now = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, 0, 0, 0);
        const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, h, 0, 0, 0);
        // 暦の上で翌日の同じ時刻（ふつうは 24 時間後、夏時間の切り替え日は 23・25 時間後）
        expect(msUntilNextNotify(now, h)).toBe(tomorrow.getTime() - now.getTime());
      }),
      { numRuns: 300 }
    );
  });

  it("通知時刻の 60 秒後に起きたら、次のタイマーはちょうど 1 日後（短い間隔で起き続けない）", () => {
    fc.assert(
      fc.property(dateArb, hourArb, fc.constantFrom(0, 30_000, 59_999, 60_000), (d, h, early) => {
        // 起きた時刻 = 通知時刻 + 60 秒 - early（早発火を含む）
        const target = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, 0, 0, 0).getTime();
        const wake = new Date(target + NOTIFY_CHECK_OFFSET_MS - early);
        const next = msUntilNextNotify(wake, h) + NOTIFY_CHECK_OFFSET_MS;
        // 次に起きる時刻は翌日の通知時刻 + 60 秒（夏時間の無い環境では 1 日後）
        const nextTarget = new Date(
          d.getFullYear(),
          d.getMonth(),
          d.getDate() + 1,
          h,
          0,
          0,
          0
        ).getTime();
        expect(wake.getTime() + next).toBe(nextTarget + NOTIFY_CHECK_OFFSET_MS);
        if (early === 0) expect(next).toBe(nextTarget - target);
        expect(next).toBeGreaterThan(DAY_MS - HOUR_MS - NOTIFY_CHECK_OFFSET_MS - 1);
      }),
      { numRuns: 300 }
    );
  });

  it("スケジューラは起きるたびに約 1 日後へ張り直す", () => {
    fc.assert(
      fc.property(nowArb, hourArb, (start, h) => {
        let now = start;
        const delays: number[] = [];
        let pending: (() => void) | undefined;
        const timers: TimerApi = {
          setTimeout: (fn, ms) => {
            pending = fn;
            delays.push(ms);
            return 1;
          },
          clearTimeout: () => undefined,
          now: () => now,
        };
        const deps: NotifyDeps = {
          requestPermission: async () => "granted",
          permission: () => "denied",
          showNotification: () => undefined,
          hasPendingHabits: () => false,
          getLastNotifiedDate: () => null,
          setLastNotifiedDate: () => undefined,
        };
        createNotifyScheduler(deps, timers).start(h);
        for (let i = 0; i < 3; i++) {
          now = new Date(now.getTime() + delays[delays.length - 1]);
          pending?.();
        }
        // 2 回目以降（通知時刻 + 60 秒に起きた後）は約 1 日（夏時間の切り替え日は ±1 時間）
        expect(delays).toHaveLength(4);
        for (const ms of delays.slice(2)) {
          expect(ms).toBeGreaterThanOrEqual(DAY_MS - HOUR_MS);
          expect(ms).toBeLessThanOrEqual(DAY_MS + HOUR_MS);
        }
      }),
      { numRuns: 200 }
    );
  });
});

describe("notifyIfPending（アプリを開き直した場合）", () => {
  it("保存済みの通知日が今日なら、新しい deps（メモリに何も無い）でも通知しない", async () => {
    await fc.assert(
      fc.asyncProperty(dateArb, fc.integer({ min: 0, max: 23 }), async (d, h) => {
        const now = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59);
        let shown = 0;
        const deps: NotifyDeps = {
          requestPermission: async () => "granted",
          permission: () => "granted",
          showNotification: () => {
            shown++;
          },
          hasPendingHabits: () => true,
          getLastNotifiedDate: () => toISODate(now),
          setLastNotifiedDate: () => undefined,
        };
        expect(await notifyIfPending(deps, now, h)).toBe(false);
        expect(shown).toBe(0);
      }),
      { numRuns: 100 }
    );
  });
});

describe("notifyIfPending（1 日 1 回）", () => {
  type Model = { last: string | null };
  // モデル: 時刻条件 → 同日済み → 未完了・権限 → 表示の成否
  const modelNotify = (
    m: Model,
    today: string,
    afterHour: boolean,
    pending: boolean,
    perm: NotificationPermissionLike,
    shown: boolean
  ): boolean => {
    if (!afterHour) return false;
    if (m.last === today) return false;
    if (!pending || perm !== "granted") return false;
    if (!shown) return false;
    m.last = today;
    return true;
  };

  const permArb = fc.constantFrom<NotificationPermissionLike>(
    "default",
    "granted",
    "granted",
    "denied",
    "unsupported"
  );
  const stepArb = fc.record({
    // 通知時刻 21 時に対し、直前 20:59 と ちょうど 21:00、日付の変わり目も混ぜる
    time: fc.constantFrom([20, 59], [21, 0], [23, 59], [0, 0], [12, 0]),
    dayOffset: fc.constantFrom(0, 0, 0, 1),
    pending: fc.boolean(),
    perm: permArb,
    shown: fc.boolean(),
  });

  it("モデルと一致する（成功した日は再通知せず、失敗した日は通知日を変えない）", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(stepArb, { minLength: 1, maxLength: 8 }),
        fc.constantFrom("2026-02-28", "2024-02-29", "2026-12-31", "2026-06-19"),
        async (steps, base) => {
          const stored = { v: null as string | null };
          let cur = { pending: true, perm: "granted" as NotificationPermissionLike, shown: true };
          let shownCount = 0;
          const deps: NotifyDeps = {
            requestPermission: async () => "granted",
            permission: () => cur.perm,
            showNotification: async () => {
              if (!cur.shown) throw new Error("fail");
              shownCount++;
            },
            hasPendingHabits: () => cur.pending,
            getLastNotifiedDate: () => stored.v,
            setLastNotifiedDate: (iso) => {
              stored.v = iso;
            },
          };
          const m: Model = { last: null };
          const [by, bm, bd] = base.split("-").map(Number);
          const day = (off: number) => new Date(by, bm - 1, bd + off);
          const notifiedDays = new Map<string, number>();
          // 日付は単調に進める（時刻は戻ってもよい: 同日内の再起動を表す）
          let dayBase = 0;
          for (const s of steps) {
            dayBase += s.dayOffset;
            const now = day(dayBase);
            now.setHours(s.time[0], s.time[1], 0, 0);
            cur = { pending: s.pending, perm: s.perm, shown: s.shown };
            const today = toISODate(now);
            const expected = modelNotify(
              m,
              today,
              now.getHours() >= 21,
              s.pending,
              s.perm,
              s.shown
            );
            const actual = await notifyIfPending(deps, now, 21);
            expect(actual).toBe(expected);
            expect(stored.v).toBe(m.last);
            if (actual) notifiedDays.set(today, (notifiedDays.get(today) ?? 0) + 1);
          }
          for (const c of notifiedDays.values()) expect(c).toBe(1);
          expect(shownCount).toBe([...notifiedDays.values()].reduce((a, b) => a + b, 0));
        }
      ),
      { numRuns: 300 }
    );
  });
});
