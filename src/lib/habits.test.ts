import { describe, it, expect } from "vitest";
import { addHabit, deleteHabit, toggleRecord, isDone, getStreak, pendingHabits } from "./habits.js";

describe("addHabit", () => {
  it("新しい習慣を末尾に追加する", () => {
    const habits = addHabit([], "腹筋10回", () => "id1");
    expect(habits).toHaveLength(1);
    expect(habits[0].title).toBe("腹筋10回");
  });

  it("空文字のタイトルは追加しない", () => {
    expect(addHabit([], "  ", () => "id1")).toHaveLength(0);
  });
});

describe("deleteHabit", () => {
  it("習慣と対応する記録を削除する", () => {
    const habits = [{ id: "1", title: "a", createdAt: "x" }];
    const records = { "1": { "2026-06-19": true } };
    const result = deleteHabit(habits, records, "1");
    expect(result.habits).toEqual([]);
    expect(result.records).toEqual({});
  });
});

describe("toggleRecord", () => {
  it("未達成→達成、達成→未達成を切替える", () => {
    expect(toggleRecord({}, "1", "2026-06-19")).toEqual({ "1": { "2026-06-19": true } });
    expect(toggleRecord({ "1": { "2026-06-19": true } }, "1", "2026-06-19")).toEqual({
      "1": { "2026-06-19": false },
    });
  });
});

describe("isDone / getStreak", () => {
  const records = { "1": { "2026-06-18": true, "2026-06-19": true } };
  it("isDone: 指定日が true か", () => {
    expect(isDone(records, "1", "2026-06-19")).toBe(true);
    expect(isDone(records, "1", "2026-06-17")).toBe(false);
  });
  it("getStreak: 今日から連続した達成日数", () => {
    expect(getStreak(records, "1", "2026-06-19")).toBe(2);
  });
});

describe("pendingHabits", () => {
  const h1 = { id: "1", title: "a", createdAt: "x" };
  const h2 = { id: "2", title: "b", createdAt: "x" };

  it("記録が空でも、追加しただけの習慣は未完了として返す", () => {
    expect(pendingHabits([h1, h2], {}, "2026-06-19")).toEqual([h1, h2]);
  });

  it("当日完了済みの習慣は除外し、records にキーが無い習慣は含める", () => {
    const records = { "1": { "2026-06-19": true } };
    expect(pendingHabits([h1, h2], records, "2026-06-19")).toEqual([h2]);
  });

  it("チェックを外した習慣（false）は未完了として返す", () => {
    const records = { "1": { "2026-06-19": false } };
    expect(pendingHabits([h1], records, "2026-06-19")).toEqual([h1]);
  });

  it("別の日の完了は当日の判定に影響しない", () => {
    const records = { "1": { "2026-06-18": true } };
    expect(pendingHabits([h1], records, "2026-06-19")).toEqual([h1]);
  });

  it("習慣が無ければ空配列", () => {
    expect(pendingHabits([], { "9": { "2026-06-19": false } }, "2026-06-19")).toEqual([]);
  });

  it("全習慣が完了済みなら空配列", () => {
    const records = { "1": { "2026-06-19": true }, "2": { "2026-06-19": true } };
    expect(pendingHabits([h1, h2], records, "2026-06-19")).toEqual([]);
  });
});
