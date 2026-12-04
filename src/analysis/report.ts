import { analyze, type Analysis } from "./analyze.js";
import { categorize, type CategorizeStatus, type CategoryCache, type Classifier } from "./classify.js";
import type { SpendEntry } from "./entries.js";
import { ruleInsights, type InsightFn } from "./insights.js";
import { parsePeriod, previousMonth, type Period } from "./period.js";

export interface SpendingSource {
  readSpending(
    year: number,
    month: number,
  ): Promise<{ tab: string; entries: SpendEntry[]; planExpense: number; planBills: number } | null>;
}

export type Report = { analysis: Analysis; insights: string[]; missingTabs: string[]; notes: string[] };

export async function buildReport(params: {
  request: string;
  today: string;
  source: SpendingSource;
  cache: CategoryCache;
  classify: Classifier;
  insights: InsightFn;
}): Promise<Report> {
  const period: Period = parsePeriod(params.request, params.today);

  const entries: SpendEntry[] = [];
  const missingTabs: string[] = [];
  let planExpense = 0;
  let planBills = 0;
  for (const { year, month } of period.months) {
    const data = await params.source.readSpending(year, month);
    if (!data) {
      missingTabs.push(`${year}-${String(month).padStart(2, "0")}`);
      continue;
    }
    entries.push(...data.entries);
    planExpense += data.planExpense;
    planBills += data.planBills;
  }

  let prevEntries: SpendEntry[] | null = null;
  if (period.kind === "month") {
    const prev = previousMonth(period.months[0]!.year, period.months[0]!.month);
    prevEntries = (await params.source.readSpending(prev.year, prev.month))?.entries ?? null;
  }

  const status: CategorizeStatus = { cacheFailed: false, modelFailed: false, ruleGuessed: 0 };
  const categories = await categorize(
    entries.filter((entry) => entry.kind === "expense").map((entry) => entry.name),
    params.cache,
    params.classify,
    status,
  );
  const analysis = analyze({ period, today: params.today, entries, categories, planExpense, planBills, prevEntries });

  const notes: string[] = [];
  if (status.modelFailed) {
    notes.push("DeepSeek не ответил: категории определены по словарю, непонятные названия попали в «Другое».");
  }
  if (status.cacheFailed) {
    notes.push("Кеш категорий недоступен (выполни `npm run db:migrate`), поэтому категории считались заново.");
  }

  let insights: string[] = [];
  try {
    insights = await params.insights(analysis);
  } catch (error) {
    console.error("Insights failed (using rules):", error);
    insights = ruleInsights(analysis);
    notes.push("Наблюдения посчитаны по простым правилам: DeepSeek сейчас недоступен.");
  }
  return { analysis, insights, missingTabs, notes };
}
