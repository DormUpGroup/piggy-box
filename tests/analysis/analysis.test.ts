import { describe, expect, it } from "vitest";
import { analyze, filterByPeriod } from "../../src/analysis/analyze.js";
import { BILLS_CATEGORY, categorize, deepSeekClassifier, nameKey, type CategoryCache } from "../../src/analysis/classify.js";
import { extractEntries, parseDateCell, splitNameDate, type SpendEntry } from "../../src/analysis/entries.js";
import { deepSeekInsights, insightFacts } from "../../src/analysis/insights.js";
import { addDays, parsePeriod } from "../../src/analysis/period.js";
import { buildReport } from "../../src/analysis/report.js";
import { analysisRequest } from "../../src/bot/handlers/budget.js";
import { formatAnalysis } from "../../src/bot/ui/analysis-screen.js";
import { detectLayout } from "../../src/sheets/layout.js";
import { buildMonthGrid } from "./../sheets/fixture.js";

const TODAY = "2026-12-04";

describe("parsePeriod", () => {
  it("defaults to the current month up to today", () => {
    const p = parsePeriod("", TODAY);
    expect(p).toMatchObject({ kind: "month", from: "2026-12-01", to: TODAY, isCurrentMonth: true, label: "декабрь 2026" });
  });
  it("understands a week, spanning two month tabs when needed", () => {
    const p = parsePeriod("за неделю", TODAY);
    expect(p).toMatchObject({ kind: "week", from: "2026-11-28", to: TODAY });
    expect(p.months).toEqual([{ year: 2026, month: 11 }, { year: 2026, month: 12 }]);
    expect(parsePeriod("week", "2026-12-20").months).toEqual([{ year: 2026, month: 12 }]);
  });
  it("understands month names in Russian and English, and a month after the current one means last year", () => {
    expect(parsePeriod("за ноябрь", TODAY)).toMatchObject({ from: "2026-11-01", to: "2026-11-30", isCurrentMonth: false });
    expect(parsePeriod("за ноябре", TODAY).from).toBe("2026-11-01");
    expect(parsePeriod("nov", TODAY).from).toBe("2026-11-01");
    expect(parsePeriod("за декабрь", TODAY).isCurrentMonth).toBe(true);
    expect(parsePeriod("за март", TODAY).from).toBe("2026-03-01");
    expect(parsePeriod("за май", "2026-02-10").from).toBe("2025-05-01");
  });
  it("understands last month across the new year", () => {
    expect(parsePeriod("прошлый месяц", "2027-01-05")).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
  });
  it("adds days across month ends", () => {
    expect(addDays("2026-12-04", -6)).toBe("2026-11-28");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
  });
});

describe("analysisRequest", () => {
  it("recognises analysis phrases and returns the period text", () => {
    expect(analysisRequest("анализ")).toBe("");
    expect(analysisRequest("Анализ за неделю")).toBe("за неделю");
    expect(analysisRequest("analysis: nov")).toBe("nov");
    expect(analysisRequest("анализирую кофе 3 евро")).toBeNull();
    expect(analysisRequest("кофе 3 евро")).toBeNull();
  });
});

describe("entries", () => {
  it("splits the date prefix off a name", () => {
    expect(splitNameDate("04.12 Кофе", 2026)).toEqual({ name: "Кофе", date: "2026-12-04" });
    expect(splitNameDate("Кофе", 2026)).toEqual({ name: "Кофе", date: null });
    expect(splitNameDate("31.02 Кофе", 2026)).toEqual({ name: "31.02 Кофе", date: null });
  });
  it("reads date cells: ISO, dd.mm.yyyy and Sheets serial numbers", () => {
    expect(parseDateCell("2026-12-03")).toBe("2026-12-03");
    expect(parseDateCell("03.12.2026")).toBe("2026-12-03");
    expect(parseDateCell(46359)).toBe("2026-12-03");
    expect(parseDateCell("вчера")).toBeNull();
  });
  it("reads expenses and bills from a month tab, skipping € leftovers and empty actuals", () => {
    const { values } = buildMonthGrid();
    values[23]![10] = "04.12 Кофе";
    values[23]![12] = 3.5;
    values[24]![10] = "03.12 Такси";
    values[24]![12] = "€12.00";
    values[25]![10] = "02.12 Пусто";
    values[25]![12] = "€";
    const entries = extractEntries(detectLayout(values), values, 2026);
    const expenses = entries.filter((e) => e.kind === "expense");
    expect(expenses).toEqual([
      { name: "Кофе", amount: 3.5, date: "2026-12-04", kind: "expense" },
      { name: "Такси", amount: 12, date: "2026-12-03", kind: "expense" },
    ]);
    expect(entries.filter((e) => e.kind === "bill").map((e) => [e.name, e.amount])).toEqual([["Rent", 650]]);
  });
});

const e = (name: string, amount: number, date: string | null, kind: SpendEntry["kind"] = "expense"): SpendEntry => ({ name, amount, date, kind });

describe("analyze", () => {
  const categories = new Map([
    [nameKey("Паскуччи"), "Еда и кафе"],
    [nameKey("Кофе"), "Еда и кафе"],
    [nameKey("Автобус"), "Транспорт"],
  ]);
  const entries = [
    e("Паскуччи", 20, "2026-12-01"),
    e("Кофе", 5, "2026-12-02"),
    e("Автобус", 5, "2026-12-03"),
    e("Rent", 650, null, "bill"),
    e("Ручная", 10, null),
  ];
  const period = parsePeriod("", TODAY);

  it("groups by category, shares are of everything spent, bills are their own category", () => {
    const a = analyze({ period, today: TODAY, entries, categories, planExpense: 0, planBills: 760 });
    expect(a.variableTotal).toBe(40);
    expect(a.billsTotal).toBe(650);
    expect(a.total).toBe(690);
    expect(a.byCategory[0]).toMatchObject({ category: BILLS_CATEGORY, amount: 650 });
    expect(a.byCategory.find((c) => c.category === "Еда и кафе")).toMatchObject({ amount: 25, count: 2 });
    expect(a.byCategory.find((c) => c.category === "Другое")).toMatchObject({ amount: 10 });
    expect(a.largest.map((l) => l.name)).toEqual(["Паскуччи", "Ручная", "Кофе"]);
  });
  it("daily average and forecast use variable spending and the days that passed", () => {
    const a = analyze({ period, today: TODAY, entries, categories, planExpense: 0, planBills: 0 });
    expect(a.daysElapsed).toBe(4);
    expect(a.dailyAvg).toBe(10);
    expect(a.forecastVariable).toBe(310);
    expect(a.undatedCount).toBe(1);
    expect([a.firstDate, a.lastDate]).toEqual(["2026-12-01", "2026-12-03"]);
  });
  it("flags low data and withholds the forecast under 3 rows", () => {
    const a = analyze({ period, today: TODAY, entries: [e("Кофе", 5, "2026-12-02"), e("Автобус", 5, "2026-12-03")], categories, planExpense: 0, planBills: 0 });
    expect(a.lowData).toBe(true);
    expect(a.forecastVariable).toBeNull();
  });
  it("compares with the previous month over the same days", () => {
    const prev = [e("Кофе", 30, "2026-11-02"), e("Кофе", 100, "2026-11-20")];
    const a = analyze({ period, today: TODAY, entries, categories, planExpense: 0, planBills: 0, prevEntries: prev });
    expect(a.prevToDate).toBe(30);
    expect(a.prevTotal).toBe(130);
  });
  it("a week counts dated expenses of those 7 days only", () => {
    const week = parsePeriod("неделя", TODAY);
    const filtered = filterByPeriod([...entries, e("Старое", 99, "2026-11-20")], week);
    expect(filtered.map((x) => x.name)).toEqual(["Паскуччи", "Кофе", "Автобус"]);
    const a = analyze({ period: week, today: TODAY, entries, categories, planExpense: 5, planBills: 5 });
    expect(a.daysElapsed).toBe(7);
    expect(a.billsTotal).toBe(0);
    expect(a.planExpense).toBe(0);
  });
});

function memoryCache(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const saved: Map<string, string>[] = [];
  const cache: CategoryCache = {
    async get(keys) {
      return new Map(keys.filter((k) => store.has(k)).map((k) => [k, store.get(k)!]));
    },
    async save(entries) {
      saved.push(entries);
      for (const [k, v] of entries) store.set(k, v);
    },
  };
  return { cache, saved };
}

describe("categorize", () => {
  it("asks the model only for labels it has not seen, and caches the answers", async () => {
    const { cache, saved } = memoryCache({ кофе: "Еда и кафе" });
    const asked: string[][] = [];
    const result = await categorize(["04.12 Кофе", "Паскуччи", "паскуччи"], cache, async (keys) => {
      asked.push(keys);
      return keys.map(() => "Еда и кафе");
    });
    expect(asked).toEqual([["паскуччи"]]);
    expect(result.get("паскуччи")).toBe("Еда и кафе");
    expect(saved).toHaveLength(1);
    await categorize(["Паскуччи"], cache, async () => { throw new Error("must not be called"); });
  });
  it("on model failure shows Другое and does not cache it", async () => {
    const { cache, saved } = memoryCache();
    const result = await categorize(["Загадка"], cache, async () => { throw new Error("down"); });
    expect(result.get("загадка")).toBe("Другое");
    expect(saved).toHaveLength(0);
  });
  it("the DeepSeek classifier returns known categories only and rejects a wrong length", async () => {
    const respond = (content: object) =>
      (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 })) as unknown as typeof fetch;
    const cfg = { apiKey: "k", baseUrl: "https://x", model: "m" };
    expect(await deepSeekClassifier(cfg, respond({ categories: ["Еда и кафе", "Космос"] }))(["a", "b"])).toEqual(["Еда и кафе", "Другое"]);
    expect(await deepSeekClassifier(cfg, respond({ categories: ["Еда и кафе"] }))(["a", "b"])).toEqual([null, null]);
  });
});

describe("insights", () => {
  const period = parsePeriod("", TODAY);
  it("sends only computed facts and skips the model on little data", async () => {
    const small = analyze({ period, today: TODAY, entries: [e("Кофе", 5, "2026-12-02")], categories: new Map(), planExpense: 0, planBills: 0 });
    let called = false;
    const fetchImpl = (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch;
    expect(await deepSeekInsights({ apiKey: "k", baseUrl: "https://x", model: "m" }, fetchImpl)(small)).toEqual([]);
    expect(called).toBe(false);
    expect(JSON.stringify(insightFacts(small).categories)).not.toContain("Кофе");
  });
  it("returns at most three trimmed observations", async () => {
    const many = analyze({
      period, today: TODAY,
      entries: Array.from({ length: 6 }, (_, i) => e(`Х${i}`, 10, "2026-12-02")),
      categories: new Map(), planExpense: 0, planBills: 0,
    });
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ insights: [" один ", "два", "три", "четыре", 5] }) } }] }), { status: 200 })) as unknown as typeof fetch;
    expect(await deepSeekInsights({ apiKey: "k", baseUrl: "https://x", model: "m" }, fetchImpl)(many)).toEqual(["один", "два", "три"]);
  });
});

describe("formatAnalysis", () => {
  const period = parsePeriod("", TODAY);
  const categories = new Map([[nameKey("Паскуччи"), "Еда и кафе"]]);

  it("compact header: range, days, up to which date, rows and last dated expense", () => {
    const a = analyze({ period, today: TODAY, entries: [e("Паскуччи", 5, "2026-12-03"), e("Rent", 650, null, "bill")], categories, planExpense: 0, planBills: 0 });
    const text = formatAnalysis(a, [], "EUR");
    expect(text).toContain("📅 1–4 дек 2026 · 4 дня · данные по сегодня (04.12)");
    expect(text).toContain("🧾 2 записи: 1 трата, 1 счёт · последняя трата 03.12");
    expect(text.split("\n").length).toBeGreaterThan(6);
  });
  it("one-line low-data warning, no observations block, forecast later", () => {
    const a = analyze({ period, today: TODAY, entries: [e("Паскуччи", 5, "2026-12-03")], categories, planExpense: 0, planBills: 0 });
    const text = formatAnalysis(a, [], "EUR");
    expect(text).toContain("⚠️ <b>Мало данных:</b> 1 из 5 расходов, доли и темп пока случайны.");
    expect(text).not.toContain("💡");
    expect(text).toContain("прогноз после 3 трат");
  });
  it("categories sit in a <pre> table with emoji, amount, bar and percent", () => {
    const a = analyze({ period, today: TODAY, entries: [e("Паскуччи", 30, "2026-12-03"), e("Rent", 70, null, "bill")], categories, planExpense: 0, planBills: 0 });
    const text = formatAnalysis(a, [], "EUR");
    const block = /<pre>([\s\S]*?)<\/pre>/.exec(text)![1]!;
    const rows = block.split("\n");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("🧾 Счета");
    expect(rows[0]).toContain("€70.00");
    expect(rows[0]).toContain("██████░░");
    expect(rows[0]).toContain(" 70%");
    expect(rows[1]).toContain("🍕 Еда, кафе");
    expect(rows[1]).toContain("██░░░░░░");
    // columns line up: both rows have the same text length
    expect([...rows[0]!].length).toBe([...rows[1]!].length);
  });
  it("blocks are separated by dividers and the observations get their own block", () => {
    const entries = Array.from({ length: 6 }, (_, i) => e("Паскуччи", 10, `2026-12-0${(i % 3) + 1}`));
    const a = analyze({ period, today: TODAY, entries, categories, planExpense: 200, planBills: 0, prevEntries: [e("Кофе", 30, "2026-11-02")] });
    const text = formatAnalysis(a, ["Еда и кафе — вся сумма"], "EUR");
    expect(text.match(/━━━━━━━━━━━━━━/g)!.length).toBeGreaterThanOrEqual(4);
    expect(text).toContain("🏆 <b>Крупнейшие траты</b>");
    expect(text).toContain("1. Паскуччи — €10.00 · 01.12");
    expect(text).toContain("⏱ <b>Темп</b>");
    expect(text).toContain("к концу месяца ~€465.00 (грубо)");
    expect(text).toContain("План на траты €200.00 · потрачено 30%");
    expect(text).toContain("Прошлый месяц за те же дни €30.00 → сейчас €60.00 (+100%)");
    expect(text).toContain("💡 <b>Наблюдения</b>\n• Еда и кафе — вся сумма");
  });
  it("similar names of one place are not merged and sorting by amount stays", () => {
    const a = analyze({ period, today: TODAY, entries: [e("Pascucci", 10, "2026-12-04"), e("Поскучи", 10, "2026-12-04"), e("Кофе", 3, "2026-12-04")], categories: new Map(), planExpense: 0, planBills: 0 });
    expect(a.largest.map((x) => x.name)).toEqual(["Pascucci", "Поскучи", "Кофе"]);
  });
  it("says so when there is nothing", () => {
    const a = analyze({ period, today: TODAY, entries: [], categories, planExpense: 0, planBills: 0 });
    expect(formatAnalysis(a, [], "EUR")).toContain("Анализировать нечего");
  });
  it("for a past month says the whole month was taken", () => {
    const a = analyze({ period: parsePeriod("за ноябрь", TODAY), today: TODAY, entries: [e("Паскуччи", 5, "2026-11-03")], categories, planExpense: 0, planBills: 0 });
    const text = formatAnalysis(a, [], "EUR");
    expect(text).toContain("📅 1–30 ноя 2026 · 30 дней · данные весь месяц, по 30.11");
  });
  it("a week across two months shows both", () => {
    const a = analyze({ period: parsePeriod("неделя", TODAY), today: TODAY, entries: [e("Кофе", 3, "2026-12-01")], categories: new Map(), planExpense: 0, planBills: 0 });
    expect(formatAnalysis(a, [], "EUR")).toContain("28 ноя – 4 дек 2026 · 7 дней");
  });
});

describe("buildReport", () => {
  it("reads the month and the previous one, classifies, and survives a failing insights call", async () => {
    const asked: [number, number][] = [];
    const source = {
      async readSpending(year: number, month: number) {
        asked.push([year, month]);
        return month === 12
          ? { tab: "Dec 2026", entries: [e("Кофе", 5, "2026-12-02")], planExpense: 0, planBills: 0 }
          : null;
      },
    };
    const { cache } = memoryCache();
    const report = await buildReport({
      request: "", today: TODAY, source, cache,
      classify: async (keys) => keys.map(() => "Еда и кафе"),
      insights: async () => { throw new Error("down"); },
    });
    expect(asked).toEqual([[2026, 12], [2026, 11]]);
    expect(report.insights).toEqual([]);
    expect(report.analysis.byCategory[0]).toMatchObject({ category: "Еда и кафе", amount: 5 });
  });
  it("reports a missing tab", async () => {
    const { cache } = memoryCache();
    const report = await buildReport({
      request: "за ноябрь", today: TODAY, source: { readSpending: async () => null }, cache,
      classify: async () => [], insights: async () => [],
    });
    expect(report.missingTabs).toEqual(["2026-11"]);
  });
});

describe("spacing", () => {
  const period = parsePeriod("", TODAY);
  it("leaves a blank line after the title, before the warning, and between list items", () => {
    const entries = [e("Паскуччи", 30, "2026-12-03"), e("Кофе", 20, "2026-12-02"), e("Автобус", 10, "2026-12-01")];
    const a = analyze({ period, today: TODAY, entries, categories: new Map(), planExpense: 0, planBills: 0 });
    const text = formatAnalysis(a, ["Первое", "Второе"], "EUR");
    expect(text).toMatch(/^🔍 <b>[^\n]+<\/b>\n\n<i>📅/);
    expect(text).toContain("</i>\n\n⚠️ <b>Мало данных:</b>");
    expect(text).toContain("1. Паскуччи — €30.00 · 03.12\n\n2. Кофе — €20.00 · 02.12\n\n3. Автобус");
    expect(text).toContain("• Первое\n\n• Второе");
  });
  it("is not much longer than before: under 40 lines for a full report", () => {
    const entries = Array.from({ length: 8 }, (_, i) => e(`Х${i}`, 10 + i, `2026-12-0${(i % 4) + 1}`));
    const a = analyze({ period, today: TODAY, entries, categories: new Map(), planExpense: 100, planBills: 0, prevEntries: [e("Кофе", 30, "2026-11-02")] });
    expect(formatAnalysis(a, ["Один", "Два", "Три"], "EUR").split("\n").length).toBeLessThan(40);
  });
});
