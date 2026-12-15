import { toISODate } from "./dates.js";

export type NotificationPermissionLike = "default" | "granted" | "denied" | "unsupported";

/** 現在の通知権限を取得する。Notification 自体が無い環境では "unsupported" を返す。 */
export function currentPermission(): NotificationPermissionLike {
  return typeof Notification !== "undefined" ? Notification.permission : "unsupported";
}

export function shouldNotifyNow(now: Date, notifyHour: number): boolean {
  return now.getHours() >= notifyHour;
}

export function msUntilNextNotify(now: Date, notifyHour: number): number {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  let delay = new Date(y, m, d, notifyHour, 0, 0, 0).getTime() - now.getTime();
  if (delay <= 0) {
    // 通知時刻を過ぎていれば翌日の同時刻まで待つ。
    // 今日の時刻をずらして作ると、夏時間の始まる日に存在しない時刻が次の時刻へ寄せられたまま翌日へ持ち越されるので、翌日の日付から作り直す
    delay = new Date(y, m, d + 1, notifyHour, 0, 0, 0).getTime() - now.getTime();
  }
  return delay;
}

export interface NotifyDeps {
  requestPermission: () => Promise<NotificationPermissionLike>;
  permission: () => NotificationPermissionLike;
  /** 通知の表示。Promise を返す場合は完了（成功）を待ってから通知日を保存する */
  showNotification: (title: string, body: string) => void | Promise<void>;
  hasPendingHabits: () => boolean;
  /** 最後に通知した日付（YYYY-MM-DD）。未通知なら null */
  getLastNotifiedDate: () => string | null;
  setLastNotifiedDate: (iso: string) => void;
}

export function enableNotifications(deps: NotifyDeps): Promise<NotificationPermissionLike> {
  if (!("Notification" in globalThis)) {
    return Promise.resolve("unsupported");
  }
  return deps.requestPermission();
}

/** 通知の送信中（二重送信防止）。deps 単位で管理する */
const inFlight = new WeakSet<NotifyDeps>();
/** 通知に成功した日付をメモリにも保持する。ストレージへの保存に失敗しても同一セッションでの再通知を防ぐ */
const notifiedInMemory = new WeakMap<NotifyDeps, string>();

/**
 * 条件を満たせば通知し、成功した場合だけ通知日を保存する。
 * 通知に失敗（reject）した場合は通知日を保存せず false を返す（次回のチェックで再試行できる）。
 */
export async function notifyIfPending(
  deps: NotifyDeps,
  now: Date,
  notifyHour: number
): Promise<boolean> {
  if (!shouldNotifyNow(now, notifyHour)) return false;
  const today = toISODate(now);
  // 同じ日に何度も通知しない（通知時刻後にアプリを開き直しても 1 日 1 回）
  if (notifiedInMemory.get(deps) === today || deps.getLastNotifiedDate() === today) return false;
  if (!deps.hasPendingHabits()) return false;
  if (deps.permission() !== "granted") return false;
  // 送信中の再呼び出し（起動直後のチェックと設定変更の重なりなど）で二重に通知しない
  if (inFlight.has(deps)) return false;
  inFlight.add(deps);
  try {
    await deps.showNotification("習慣トラッカー", "今日未完了の習慣があります");
  } catch {
    return false;
  } finally {
    inFlight.delete(deps);
  }
  notifiedInMemory.set(deps, today);
  try {
    deps.setLastNotifiedDate(today);
  } catch {
    // 保存に失敗しても通知は成功済み。メモリ上の通知日で同一セッションの再通知は防ぐ
  }
  return true;
}

/** 通知時刻の少し後に起動する。タイマーの早発火で時刻直前に起きても当日分を確実に通知するため。 */
export const NOTIFY_CHECK_OFFSET_MS = 60_000;

export interface TimerApi {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  now: () => Date;
}

export interface NotifyScheduler {
  /** 現在の通知時刻でチェックし直し、次回のタイマーを張り直す（既存タイマーは破棄） */
  start: (notifyHour: number) => void;
  stop: () => void;
}

export function createNotifyScheduler(deps: NotifyDeps, timers: TimerApi): NotifyScheduler {
  let timerId: unknown = undefined;
  let active = false;

  const schedule = (notifyHour: number): void => {
    const delay = msUntilNextNotify(timers.now(), notifyHour) + NOTIFY_CHECK_OFFSET_MS;
    timerId = timers.setTimeout(() => {
      void notifyIfPending(deps, timers.now(), notifyHour);
      if (active) schedule(notifyHour);
    }, delay);
  };

  const stop = (): void => {
    active = false;
    if (timerId !== undefined) timers.clearTimeout(timerId);
    timerId = undefined;
  };

  return {
    start: (notifyHour) => {
      stop();
      active = true;
      void notifyIfPending(deps, timers.now(), notifyHour);
      schedule(notifyHour);
    },
    stop,
  };
}
