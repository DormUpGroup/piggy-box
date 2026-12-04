import { callDeepSeekJson, type DeepSeekConfig } from "../ai/deepseek.js";
import type { Analysis } from "./analyze.js";
import { LOW_DATA_MIN_ROWS } from "./analyze.js";

export type InsightFn = (analysis: Analysis) => Promise<string[]>;

/** The numbers the model may talk about. Nothing else is sent. */
export function insightFacts(analysis: Analysis): Record<string, unknown> {
  return {
    period: analysis.period.label,
    days: analysis.daysElapsed,
    variableSpendingRows: analysis.expenseCount,
    variableSpending: analysis.variableTotal,
    billsFixed: analysis.billsTotal,
    totalSpending: analysis.total,
    dailyAverageVariable: analysis.dailyAvg,
    forecastVariableEndOfMonth: analysis.forecastVariable,
    planVariable: analysis.planExpense || null,
    prevMonthSameDays: analysis.prevToDate,
    categories: analysis.byCategory.slice(0, 6).map((c) => ({
      name: c.category,
      amount: c.amount,
      sharePercent: Math.round(c.share * 100),
      rows: c.count,
    })),
    largest: analysis.largest,
  };
}

export const INSIGHT_SYSTEM = `You write 2-3 short observations about someone's spending for a Telegram message.
You get a JSON of facts. Use ONLY numbers present in it. Do not invent causes, habits, trends or amounts. Do not give generic advice ("save more", "track expenses").
Each observation: Russian, one sentence, max 140 characters, concrete (a category with its share, a gap to the plan, a pace vs the previous month, one large item).
If the facts do not support an observation, write fewer. Zero is fine: return {"insights":[]}.
Return JSON {"insights":["...","..."]}.`;

export function deepSeekInsights(config: DeepSeekConfig, fetchImpl: typeof fetch = fetch): InsightFn {
  return async (analysis) => {
    if (analysis.expenseCount < LOW_DATA_MIN_ROWS) return [];
    const raw = (await callDeepSeekJson(INSIGHT_SYSTEM, JSON.stringify(insightFacts(analysis)), config, fetchImpl, 500)) as {
      insights?: unknown;
    };
    if (!Array.isArray(raw.insights)) return [];
    return raw.insights
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim().slice(0, 200))
      .filter(Boolean)
      .slice(0, 3);
  };
}
