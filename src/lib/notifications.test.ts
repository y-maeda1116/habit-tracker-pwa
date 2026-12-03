import { describe, it, expect, vi } from "vitest";
import {
  shouldNotifyNow,
  msUntilNextNotify,
  notifyIfPending,
  currentPermission,
  enableNotifications,
  createNotifyScheduler,
  NOTIFY_CHECK_OFFSET_MS,
  type NotifyDeps,
} from "./notifications.js";

describe("shouldNotifyNow", () => {
  it("現在時刻が通知時刻以降なら true", () => {
    expect(shouldNotifyNow(new Date(2026, 5, 19, 21, 0), 21)).toBe(true);
    expect(shouldNotifyNow(new Date(2026, 5, 19, 22, 30), 21)).toBe(true);
  });
  it("通知時刻前なら false", () => {
    expect(shouldNotifyNow(new Date(2026, 5, 19, 20, 59), 21)).toBe(false);
  });
});

describe("msUntilNextNotify", () => {
  it("当日の通知時刻までのミリ秒を返す（時刻前）", () => {
    const now = new Date(2026, 5, 19, 20, 0, 0);
    const target = new Date(2026, 5, 19, 21, 0, 0);
    expect(msUntilNextNotify(now, 21)).toBe(target.getTime() - now.getTime());
  });
  it("時刻を過ぎていれば翌日の同時刻までのミリ秒（正）を返す", () => {
    const now = new Date(2026, 5, 19, 22, 0, 0);
    const next = new Date(2026, 5, 20, 21, 0, 0);
    expect(msUntilNextNotify(now, 21)).toBe(next.getTime() - now.getTime());
    expect(msUntilNextNotify(now, 21)).toBeGreaterThan(0);
  });
});

describe("notifyIfPending", () => {
  const baseDeps = {
    requestPermission: async () => "granted" as const,
    permission: () => "granted" as const,
    showNotification: () => undefined,
    hasPendingHabits: () => true,
    getLastNotifiedDate: () => null,
    setLastNotifiedDate: () => undefined,
  };
  it("時刻前なら通知しない", () => {
    let called = false;
    notifyIfPending(
      { ...baseDeps, showNotification: () => (called = true) },
      new Date(2026, 5, 19, 20, 0),
      21
    );
    expect(called).toBe(false);
  });
  it("時刻以降かつ未完了かつ許可済みなら通知する", () => {
    let called = false;
    notifyIfPending(
      { ...baseDeps, showNotification: () => (called = true) },
      new Date(2026, 5, 19, 22, 0),
      21
    );
    expect(called).toBe(true);
  });
  it("通知したらその日付を保存し、同じ日の 2 回目は通知しない", () => {
    let last: string | null = null;
    let count = 0;
    const deps = {
      ...baseDeps,
      showNotification: () => count++,
      getLastNotifiedDate: () => last,
      setLastNotifiedDate: (iso: string) => (last = iso),
    };
    expect(notifyIfPending(deps, new Date(2026, 5, 19, 22, 0), 21)).toBe(true);
    expect(last).toBe("2026-06-19");
    expect(notifyIfPending(deps, new Date(2026, 5, 19, 22, 30), 21)).toBe(false);
    expect(notifyIfPending(deps, new Date(2026, 5, 19, 23, 59), 21)).toBe(false);
    expect(count).toBe(1);
  });
  it("翌日になれば再び通知する", () => {
    let last: string | null = "2026-06-19";
    let count = 0;
    const deps = {
      ...baseDeps,
      showNotification: () => count++,
      getLastNotifiedDate: () => last,
      setLastNotifiedDate: (iso: string) => (last = iso),
    };
    expect(notifyIfPending(deps, new Date(2026, 5, 20, 21, 5), 21)).toBe(true);
    expect(last).toBe("2026-06-20");
    expect(count).toBe(1);
  });
  it("未完了が無い／権限が無い場合は通知済みとして記録しない", () => {
    let saved = false;
    const setLast = () => (saved = true);
    notifyIfPending(
      { ...baseDeps, hasPendingHabits: () => false, setLastNotifiedDate: setLast },
      new Date(2026, 5, 19, 22, 0),
      21
    );
    notifyIfPending(
      { ...baseDeps, permission: () => "denied", setLastNotifiedDate: setLast },
      new Date(2026, 5, 19, 22, 0),
      21
    );
    expect(saved).toBe(false);
  });
  it("通知が拒否されている場合は通知しない", () => {
    let called = false;
    notifyIfPending(
      { ...baseDeps, permission: () => "denied", showNotification: () => (called = true) },
      new Date(2026, 5, 19, 22, 0),
      21
    );
    expect(called).toBe(false);
  });
  it("通知非対応環境では通知しない", () => {
    let called = false;
    notifyIfPending(
      { ...baseDeps, permission: () => "unsupported", showNotification: () => (called = true) },
      new Date(2026, 5, 19, 22, 0),
      21
    );
    expect(called).toBe(false);
  });
});

describe("currentPermission", () => {
  it("Notification が無い環境では unsupported を返す", () => {
    expect(currentPermission()).toBe("unsupported");
  });
});

describe("enableNotifications", () => {
  it("Notification が無い環境では unsupported を返し権限要求を呼ばない", async () => {
    let requested = false;
    const result = await enableNotifications({
      requestPermission: async () => {
        requested = true;
        return "granted";
      },
      permission: () => "unsupported",
      showNotification: () => undefined,
      hasPendingHabits: () => false,
      getLastNotifiedDate: () => null,
      setLastNotifiedDate: () => undefined,
    });
    expect(result).toBe("unsupported");
    expect(requested).toBe(false);
  });
});

describe("createNotifyScheduler", () => {
  function setup(startAt: Date) {
    vi.useFakeTimers();
    vi.setSystemTime(startAt);
    let last: string | null = null;
    const shown: string[] = [];
    const deps: NotifyDeps = {
      requestPermission: async () => "granted",
      permission: () => "granted",
      showNotification: (title) => shown.push(title),
      hasPendingHabits: () => true,
      getLastNotifiedDate: () => last,
      setLastNotifiedDate: (iso) => (last = iso),
    };
    const scheduler = createNotifyScheduler(deps, {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
      now: () => new Date(),
    });
    return { scheduler, shown };
  }

  it("通知時刻の変更で旧時刻のタイマーを破棄し、新しい時刻で通知する", () => {
    const { scheduler, shown } = setup(new Date(2026, 5, 19, 10, 0, 0));
    scheduler.start(21);
    // 時刻を 12 時に変更 → 旧 21 時のタイマーは無効になる
    scheduler.start(12);
    vi.advanceTimersByTime(2 * 3600_000 + NOTIFY_CHECK_OFFSET_MS);
    expect(shown).toHaveLength(1);
    // 21 時を過ぎても同じ日は再通知しない
    vi.advanceTimersByTime(10 * 3600_000);
    expect(shown).toHaveLength(1);
    scheduler.stop();
    vi.useRealTimers();
  });

  it("通知時刻を過ぎた後に時刻を変更しても、タイマーが重複して複数回通知しない", () => {
    const { scheduler, shown } = setup(new Date(2026, 5, 19, 22, 0, 0));
    scheduler.start(21); // 起動時に即通知
    scheduler.start(21);
    scheduler.start(20);
    expect(shown).toHaveLength(1);
    vi.advanceTimersByTime(24 * 3600_000);
    // 翌日分の 1 回のみ
    expect(shown).toHaveLength(2);
    scheduler.stop();
    vi.useRealTimers();
  });

  it("stop 後は通知しない", () => {
    const { scheduler, shown } = setup(new Date(2026, 5, 19, 10, 0, 0));
    scheduler.start(21);
    scheduler.stop();
    vi.advanceTimersByTime(48 * 3600_000);
    expect(shown).toHaveLength(0);
    vi.useRealTimers();
  });
});
