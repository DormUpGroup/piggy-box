import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { categorize, ruleCategory, type CategoryCache } from "../../src/analysis/classify.js";
import { analyze } from "../../src/analysis/analyze.js";
import { ruleInsights } from "../../src/analysis/insights.js";
import { parsePeriod } from "../../src/analysis/period.js";
import { buildReport } from "../../src/analysis/report.js";
import { userMessage } from "../../src/bot/handlers/budget.js";
import { formatAnalysis } from "../../src/bot/ui/analysis-screen.js";
import { formatAccountBalances, displayCardName } from "../../src/bot/ui/budget-screen.js";
import { cleanTileLabel, detectAccountBalances, type Grid } from "../../src/sheets/layout.js";
import { matchCard } from "../../src/sheets/cards.js";

const TODAY = "2026-12-04";
const brokenCache: CategoryCache = {
  async get() { throw new TypeError("Cannot read properties of undefined (reading 'findMany')"); },
  async save() { throw new Error("must not be reached"); },
};

describe("analysis keeps working when parts are down", () => {
  it("a broken cache does not stop categorization", async () => {
    const status = { cacheFailed: false, modelFailed: false, ruleGuessed: 0 };
    const result = await categorize(["Кофе"], brokenCache, async (keys) => keys.map(() => "Еда и кафе"), status);
    expect(result.get("кофе")).toBe("Еда и кафе");
    expect(status.cacheFailed).toBe(true);
  });

  it("a dead model falls back to keyword rules, then to Другое, and caches nothing", async () => {
    const saved: unknown[] = [];
    const cache: CategoryCache = { async get() { return new Map(); }, async save(e) { saved.push(e); } };
    const status = { cacheFailed: false, modelFailed: false, ruleGuessed: 0 };
    const result = await categorize(["Pizza Margherita", "Автобус", "Загадка"], cache, async () => { throw new Error("DeepSeek 500"); }, status);
    expect(result.get("pizza margherita")).toBe("Еда и кафе");
    expect(result.get("автобус")).toBe("Транспорт");
    expect(result.get("загадка")).toBe("Другое");
    expect(status).toMatchObject({ modelFailed: true, ruleGuessed: 2 });
    expect(saved).toHaveLength(0);
  });

  it("keyword rules", () => {
    expect(ruleCategory("conad")).toBe("Продукты");
    expect(ruleCategory("trenitalia")).toBe("Транспорт");
    expect(ruleCategory("netflix")).toBe("Подписки и связь");
    expect(ruleCategory("паскуччи")).toBe("Еда и кафе");
    expect(ruleCategory("xyz")).toBeNull();
  });

  it("the report is complete with a broken cache, a dead model and dead insights, and says what degraded", async () => {
    const entries = Array.from({ length: 6 }, (_, i) => ({ name: i < 4 ? "Пицца" : "Автобус", amount: 10, date: `2026-12-0${(i % 3) + 1}`, kind: "expense" as const }));
    const report = await buildReport({
      request: "", today: TODAY,
      source: { readSpending: async (y, m) => (m === 12 ? { tab: "Dec 2026", entries, planExpense: 0, planBills: 0 } : null) },
      cache: brokenCache,
      classify: async () => { throw new Error("DeepSeek 500"); },
      insights: async () => { throw new Error("DeepSeek 500"); },
    });
    expect(report.analysis.byCategory.map((c) => c.category)).toEqual(["Еда и кафе", "Транспорт"]);
    expect(report.insights.length).toBeGreaterThan(0);
    expect(report.notes.join(" ")).toMatch(/DeepSeek не ответил/);
    expect(report.notes.join(" ")).toMatch(/Кеш категорий недоступен/);
    expect(report.notes.join(" ")).toMatch(/простым правилам/);
    const text = formatAnalysis(report.analysis, report.insights, "EUR", report.missingTabs, report.notes);
    expect(text).toContain("ℹ️");
    expect(text).toContain("🍕 Еда, кафе €40.00");
    expect(text).toContain(" 67%");
  });

  it("rule insights only state numbers that are there, and nothing on little data", () => {
    const period = parsePeriod("", TODAY);
    const e = (n: string, a: number) => ({ name: n, amount: a, date: "2026-12-02", kind: "expense" as const });
    const many = analyze({ period, today: TODAY, entries: [e("a", 50), e("b", 10), e("c", 10), e("d", 10), e("f", 10)], categories: new Map([["a", "Еда и кафе"]]), planExpense: 60, planBills: 0 });
    const out = ruleInsights(many);
    expect(out.join(" ")).toContain("Еда и кафе: 56%");
    expect(out.join(" ")).toContain("План на траты превышен");
    expect(ruleInsights(analyze({ period, today: TODAY, entries: [e("a", 5)], categories: new Map(), planExpense: 0, planBills: 0 }))).toEqual([]);
  });
});

describe("userMessage explains the reason", () => {
  const quiet = (fn: () => string) => { const o = console.error; console.error = () => undefined; try { return fn(); } finally { console.error = o; } };
  it.each([
    [new TypeError("Cannot read properties of undefined (reading 'findMany')"), /npm run db:migrate/],
    [Object.assign(new Error("x"), { code: "P2021" }), /npm run db:migrate/],
    [Object.assign(new Error("x"), { code: "P1001" }), /База данных недоступна/],
    [new Error("DeepSeek 401: bad key"), /DEEPSEEK_API_KEY/],
    [new Error("DeepSeek 402: x"), /закончились деньги/],
    [new Error("DeepSeek 429: x"), /лимит/],
    [new Error("The operation was aborted due to timeout"), /не ответил вовремя/],
    [new Error("Google auth failed: 400"), /GOOGLE_SERVICE_ACCOUNT_KEY/],
    [new Error("что-то странное\nстек"), /Не получилось: что-то странное\. Подробности в консоли/],
  ])("%s", (error, pattern) => {
    expect(quiet(() => userMessage(error))).toMatch(pattern);
  });
});

describe("package scripts regenerate the Prisma client", () => {
  const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts as Record<string, string>;
  it("generates before dev, start and migrate", () => {
    expect(scripts.predev).toBe("prisma generate");
    expect(scripts.prestart).toBe("prisma generate");
    expect(scripts["db:migrate"]).toBe("prisma generate && prisma migrate deploy");
  });
});

describe("balances screen", () => {
  const spaced = (word: string) => word.split("").join(" ");
  const grid = (): Grid => {
    const g: Grid = Array.from({ length: 12 }, () => Array<null | string | number>(60).fill(null));
    g[2]![1] = "December";
    g[4]![1] = 46357; // date serial under the month title
    g[2]![10] = "INCOME"; g[2]![14] = "EXPENSES"; g[2]![18] = "BILLS";
    g[2]![30] = spaced("UNICREDIT"); g[4]![30] = 4615;
    g[2]![34] = spaced("CREDITAGR"); g[4]![34] = 2031.79;
    g[2]![38] = "REVOLUT"; g[4]![38] = 1114;
    g[2]![42] = "TOTAL"; g[4]![42] = 7760.79;
    return g;
  };

  it("joins letter-spaced labels and keeps word gaps", () => {
    expect(cleanTileLabel("U N I C R E D I T")).toBe("UNICREDIT");
    expect(cleanTileLabel("C R E D I T  A G R")).toBe("CREDIT AGR");
    expect(cleanTileLabel("Credit   Agr")).toBe("Credit Agr");
    expect(cleanTileLabel("Revolut")).toBe("Revolut");
  });

  it("ignores the month title and a date under it", () => {
    const names = detectAccountBalances(grid()).map((t) => t.name);
    expect(names).toEqual(["UNICREDIT", "CREDITAGR", "REVOLUT", "TOTAL"]);
  });

  it("a cleaned name still matches the card from the message", () => {
    const tiles = detectAccountBalances(grid());
    expect(matchCard("Unicredit", tiles)?.name).toBe("UNICREDIT");
    expect(matchCard("Credit Agr", tiles)?.name).toBe("CREDITAGR");
    expect(matchCard("Crédit Agricole", tiles)?.name).toBe("CREDITAGR");
  });

  it("shows nice names", () => {
    const known = ["Unicredit", "Credit Agr", "Revolut"];
    expect(displayCardName("UNICREDIT", known)).toBe("Unicredit");
    expect(displayCardName("CREDITAGR", known)).toBe("Credit Agr");
    expect(displayCardName("MONZO", known)).toBe("Monzo");
  });

  it("formats an aligned block with thousands separators, a bold total and the update time", () => {
    const text = formatAccountBalances("Dec 2026", detectAccountBalances(grid()), "EUR", {
      known: ["Unicredit", "Credit Agr", "Revolut"],
      updatedAt: new Date("2026-12-04T20:30:00Z"),
      timeZone: "Europe/Rome",
    });
    expect(text).toContain("<pre>");
    expect(text).toContain("💳 <b>Балансы · Dec 2026</b>\n━━━━━━━━━━━━━━\n<pre>Unicredit   €4,615.00");
    expect(text).toContain("Credit Agr  €2,031.79");
    expect(text).toContain("Revolut     €1,114.00");
    expect(text).toContain("💰 <b>Итого €7,760.79</b>");
    expect(text).toContain("Обновлено 04.12, 21:30");
    expect(text).not.toContain("December");
    expect(text).not.toContain("как есть");
    expect(text).not.toContain("⚠️");
  });

  it("warns when the cards do not add up to TOTAL", () => {
    const g = grid();
    g[4]![42] = 7000;
    const text = formatAccountBalances("Dec 2026", detectAccountBalances(g), "EUR");
    expect(text).toContain("⚠️ Сумма карт €7,760.79, в TOTAL €7,000.00. Разница -€760.79.");
  });
});

describe("spacing in balances", () => {
  it("separates the total and the update time from the table", () => {
    const g: Grid = Array.from({ length: 12 }, () => Array<null | string | number>(60).fill(null));
    g[2]![10] = "INCOME"; g[2]![14] = "EXPENSES"; g[2]![18] = "BILLS";
    g[2]![30] = "REVOLUT"; g[4]![30] = 5; g[2]![34] = "TOTAL"; g[4]![34] = 5;
    const text = formatAccountBalances("Dec 2026", detectAccountBalances(g), "EUR", { updatedAt: new Date("2026-12-04T20:30:00Z") });
    expect(text).toContain("</pre>\n\n💰 <b>Итого €5.00</b>\n\n<i>Обновлено");
  });
});
