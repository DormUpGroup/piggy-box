import { randomUUID } from "node:crypto";
import { getEnv, type SheetsEnv } from "../../config/env.js";
import { parseBudgetMessage, AiParseError } from "../../ai/deepseek.js";
import { transcribeAudio } from "../../ai/transcribe.js";
import { BudgetSheetService, type PreparedItem } from "../../sheets/budget-service.js";
import { GoogleSheetsClient } from "../../sheets/client.js";
import { GoogleTokenProvider, parseServiceAccountKey } from "../../sheets/google-auth.js";
import { PlanError } from "../../sheets/plan.js";
import {
  changesOf,
  getSheetBatch,
  lastActiveBatchId,
  markSheetBatchUndone,
  recordSheetWrites,
} from "../../domain/sheet-journal.js";
import type { BotContext } from "../middleware/auth.js";
import { escapeHtml } from "../ui/html.js";
import {
  budgetConfirmKeyboard,
  budgetUndoKeyboard,
  formatBudgetPreview,
  formatBudgetWritten,
  formatAccountBalances,
  formatMonthSummary,
  hasProblems,
} from "../ui/budget-screen.js";

const PENDING_TTL_MS = 30 * 60 * 1000;
const MAX_VOICE_SECONDS = 180;

type Pending = {
  telegramUserId: number;
  sourceText: string;
  items: PreparedItem[];
  createdAt: number;
};

/** Previews waiting for a tap. In memory, like the wizards: a restart drops them and the person resends. */
const pending = new Map<string, Pending>();

let service: { env: SheetsEnv; sheets: BudgetSheetService } | null = null;

export function isBudgetSheetEnabled(): boolean {
  return Boolean(getEnv().SHEETS);
}

function getService(): { env: SheetsEnv; sheets: BudgetSheetService } {
  if (service) return service;
  const env = getEnv();
  if (!env.SHEETS) throw new Error("Google Sheet budget is not configured");
  const tokens = new GoogleTokenProvider(parseServiceAccountKey(env.SHEETS.serviceAccountKey));
  const client = new GoogleSheetsClient(env.SHEETS.spreadsheetId, tokens);
  service = {
    env: env.SHEETS,
    sheets: new BudgetSheetService(client, {
      timeZone: env.DEFAULT_TIMEZONE,
      currency: env.DEFAULT_CURRENCY,
      accounts: env.SHEETS.accounts,
      defaultAccount: env.SHEETS.defaultAccount,
    }),
  };
  return service;
}

function prunePending(now: number): void {
  for (const [id, entry] of pending) {
    if (now - entry.createdAt > PENDING_TTL_MS) pending.delete(id);
  }
}

function userMessage(error: unknown): string {
  if (error instanceof PlanError || error instanceof AiParseError) return error.message;
  console.error("Budget sheet error:", error);
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("нет доступа к таблице")) return "Нет доступа к таблице. Расшарь её на email service account (Editor).";
  return "Не получилось. Попробуй ещё раз чуть позже.";
}

export async function handleBudgetText(ctx: BotContext, text: string, transcript?: string): Promise<void> {
  const { env, sheets } = getService();
  await ctx.replyWithChatAction("typing").catch(() => undefined);

  let prepared;
  try {
    prepared = await sheets.prepare(text, (message, context) => parseBudgetMessage(message, context, env.deepseek));
  } catch (error) {
    await ctx.reply(`⚠️ ${escapeHtml(userMessage(error))}`, { parse_mode: "HTML" });
    return;
  }

  if (prepared.items.length === 0) {
    const question = prepared.intent.clarification || "Не понял, что записать. Напиши сумму и на что, например: «кофе 3.50».";
    const prefix = transcript ? `🎙 <i>«${escapeHtml(transcript)}»</i>\n\n` : "";
    await ctx.reply(`${prefix}🤔 ${escapeHtml(question)}`, { parse_mode: "HTML" });
    return;
  }

  const now = Date.now();
  prunePending(now);
  const id = randomUUID().replace(/-/g, "").slice(0, 16);
  pending.set(id, { telegramUserId: ctx.telegramUserId, sourceText: text, items: prepared.items, createdAt: now });

  await ctx.reply(formatBudgetPreview(prepared.items, transcript), {
    parse_mode: "HTML",
    reply_markup: budgetConfirmKeyboard(id, !hasProblems(prepared.items)),
  });
}

export async function handleBudgetVoice(ctx: BotContext): Promise<void> {
  const env = getEnv();
  const voice = ctx.message?.voice ?? ctx.message?.audio;
  if (!voice) return;
  if (!env.SHEETS?.transcribe) {
    await ctx.reply("Голосовые не настроены: нужен GROQ_API_KEY. Пока напиши текстом.");
    return;
  }
  if ((voice.duration ?? 0) > MAX_VOICE_SECONDS) {
    await ctx.reply("Слишком длинное голосовое. До 3 минут, пожалуйста.");
    return;
  }

  await ctx.replyWithChatAction("typing").catch(() => undefined);
  let transcript: string;
  try {
    const file = await ctx.getFile();
    if (!file.file_path) throw new Error("Telegram returned no file_path");
    const response = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${file.file_path}`);
    if (!response.ok) throw new Error(`Telegram file download ${response.status}`);
    const audio = await response.arrayBuffer();
    transcript = await transcribeAudio(audio, "voice.ogg", env.SHEETS.transcribe);
  } catch (error) {
    console.error("Voice transcription failed:", error);
    await ctx.reply("Не смог распознать голосовое. Попробуй ещё раз или напиши текстом.");
    return;
  }
  if (!transcript) {
    await ctx.reply("В голосовом не нашёл слов. Попробуй ещё раз.");
    return;
  }
  await handleBudgetText(ctx, transcript, transcript);
}

export async function handleBudgetConfirm(ctx: BotContext, id: string): Promise<void> {
  const entry = pending.get(id);
  if (!entry || entry.telegramUserId !== ctx.telegramUserId || Date.now() - entry.createdAt > PENDING_TTL_MS) {
    pending.delete(id);
    await ctx.answerCallbackQuery({ text: "Устарело. Отправь сообщение заново." });
    return;
  }
  // Remove first so a double tap cannot write twice.
  pending.delete(id);
  await ctx.answerCallbackQuery({ text: "Записываю…" });

  const { env, sheets } = getService();
  try {
    const written = await sheets.commit(entry.items);
    const batchId = await recordSheetWrites({
      userId: ctx.dbUserId,
      spreadsheetId: env.spreadsheetId,
      sourceText: entry.sourceText,
      written,
    });
    await ctx.editMessageText(formatBudgetWritten(written), {
      parse_mode: "HTML",
      reply_markup: budgetUndoKeyboard(batchId),
    });
  } catch (error) {
    await ctx.editMessageText(`⚠️ ${escapeHtml(userMessage(error))}`, { parse_mode: "HTML" }).catch(async () => {
      await ctx.reply(`⚠️ ${escapeHtml(userMessage(error))}`, { parse_mode: "HTML" });
    });
  }
}

export async function handleBudgetCancel(ctx: BotContext, id: string): Promise<void> {
  pending.delete(id);
  await ctx.answerCallbackQuery({ text: "Отменено" });
  await ctx.editMessageText("✖️ Не записано.").catch(() => undefined);
}

/** Undoes a batch. Returns the text to show, or null when the batch does not exist. */
async function undoBatch(ctx: BotContext, batchId: string): Promise<{ ok: boolean; text: string }> {
  const rows = await getSheetBatch(ctx.dbUserId, batchId);
  if (rows.length === 0) return { ok: false, text: "Запись не найдена." };
  if (rows.every((row) => row.undoneAt)) return { ok: false, text: "Уже откатано." };

  const { sheets } = getService();
  try {
    // Newest first, so two items that touched the same cell unwind in order.
    for (const row of [...rows].reverse()) {
      if (row.undoneAt) continue;
      await sheets.undo(row.tab, changesOf(row));
    }
    await markSheetBatchUndone(ctx.dbUserId, batchId);
    const labels = rows.map((row) => `«${escapeHtml(row.label)}»`).join(", ");
    return { ok: true, text: `↩️ Откатано: ${labels}. Ячейки вернул как было.` };
  } catch (error) {
    return { ok: false, text: `⚠️ ${escapeHtml(userMessage(error))}` };
  }
}

export async function handleBudgetUndo(ctx: BotContext, batchId: string): Promise<void> {
  await ctx.answerCallbackQuery({ text: "Откатываю…" });
  const result = await undoBatch(ctx, batchId);
  if (result.ok) {
    await ctx.editMessageText(result.text, { parse_mode: "HTML" }).catch(() => undefined);
  } else {
    await ctx.reply(result.text, { parse_mode: "HTML" });
  }
}

export async function handleBudgetUndoLast(ctx: BotContext): Promise<void> {
  const batchId = await lastActiveBatchId(ctx.dbUserId);
  if (!batchId) {
    await ctx.reply("Нечего откатывать: бот ещё ничего не записал или всё уже откатано.");
    return;
  }
  const result = await undoBatch(ctx, batchId);
  await ctx.reply(result.text, { parse_mode: "HTML" });
}

export async function handleBudgetBalances(ctx: BotContext): Promise<void> {
  await ctx.replyWithChatAction("typing").catch(() => undefined);
  try {
    const { tab, balances } = await getService().sheets.accountBalances();
    await ctx.reply(formatAccountBalances(tab, balances, getEnv().DEFAULT_CURRENCY), { parse_mode: "HTML" });
  } catch (error) {
    await ctx.reply(`⚠️ ${escapeHtml(userMessage(error))}`, { parse_mode: "HTML" });
  }
}

export async function handleBudgetSummary(ctx: BotContext): Promise<void> {
  await ctx.replyWithChatAction("typing").catch(() => undefined);
  try {
    const { tab, summary } = await getService().sheets.monthSummary();
    await ctx.reply(formatMonthSummary(tab, summary, getEnv().DEFAULT_CURRENCY), { parse_mode: "HTML" });
  } catch (error) {
    await ctx.reply(`⚠️ ${escapeHtml(userMessage(error))}`, { parse_mode: "HTML" });
  }
}

/** Test hook. */
export function resetBudgetHandlerState(): void {
  pending.clear();
  service = null;
}
