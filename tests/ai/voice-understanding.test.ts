import { describe, expect, it } from "vitest";
import { buildSystemPrompt, budgetIntentSchema } from "../../src/ai/budget-intent.js";
import { parseBudgetMessage } from "../../src/ai/deepseek.js";
import { buildTranscribePrompt, transcribeAudio } from "../../src/ai/transcribe.js";
import { budgetConfirmKeyboard } from "../../src/bot/ui/budget-screen.js";
import { renameItem } from "../../src/bot/rename.js";
import type { PreparedItem } from "../../src/sheets/budget-service.js";

const ctx = { today: "2026-12-04", timeZone: "Europe/Rome", currency: "EUR", accounts: ["UNICREDIT", "REVOLUT"], existingNames: {} };

describe("DeepSeek prompt: unknown word with an amount is a record", () => {
  const prompt = buildSystemPrompt(ctx);
  it("tells the model to record, default to expense and keep the word as the name", () => {
    expect(prompt).toContain("If there is an amount, ALWAYS return an item, never a question");
    expect(prompt).toContain("With no other clue the block is expense");
    expect(prompt).toContain("Keep it as written");
    expect(prompt).toContain("Ask a question ONLY when there is no amount");
  });
  it("carries worked examples for both phrases with today's date", () => {
    expect(prompt).toContain('"Поскучи 10 евро."');
    expect(prompt).toContain('"5 евро паскуччи"');
    expect(prompt).toContain('"date":"2026-12-04"');
    expect(prompt).toContain('"currency":"EUR"');
  });
  it("the example answers satisfy the schema", () => {
    for (const name of ["Поскучи", "Паскуччи"]) {
      const parsed = budgetIntentSchema.parse({
        items: [{ block: "expense", name, amount: 10, currency: "EUR", date: "2026-12-04", column: "actual", account: null }],
        clarification: null,
      });
      expect(parsed.items[0]).toMatchObject({ block: "expense", name });
    }
  });
  it("sends the unknown-word phrase to the model unchanged", async () => {
    let body: any;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"items":[{"block":"expense","name":"Поскучи","amount":10,"currency":"EUR","date":"2026-12-04"}],"clarification":null}' } }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const result = await parseBudgetMessage("Поскучи 10 евро.", ctx, { apiKey: "k", baseUrl: "https://x", model: "m" }, fetchImpl);
    expect(body.messages[1]).toEqual({ role: "user", content: "Поскучи 10 евро." });
    expect(result.items[0]).toMatchObject({ name: "Поскучи", amount: 10 });
  });
});

describe("transcription hints", () => {
  it("builds a vocabulary line with cards first and no duplicates", () => {
    const prompt = buildTranscribePrompt(["UNICREDIT", "Revolut"], ["Pascucci", "revolut"]);
    expect(prompt.startsWith("Траты и доходы: UNICREDIT, Revolut, Pascucci")).toBe(true);
    expect(prompt.match(/revolut/gi)).toHaveLength(1);
    expect(prompt).toContain("Rent");
  });
  it("sends language and prompt, and omits language for auto", async () => {
    const sent: FormData[] = [];
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      sent.push(init.body as FormData);
      return new Response(JSON.stringify({ text: "Паскуччи 10 евро" }), { status: 200 });
    }) as unknown as typeof fetch;
    const base = { apiKey: "k", baseUrl: "https://x", model: "whisper-large-v3-turbo" };
    await transcribeAudio(new ArrayBuffer(1), "v.ogg", { ...base, language: "ru", prompt: "Траты: Pascucci." }, fetchImpl);
    await transcribeAudio(new ArrayBuffer(1), "v.ogg", { ...base, language: "auto" }, fetchImpl);
    expect(sent[0]!.get("language")).toBe("ru");
    expect(sent[0]!.get("prompt")).toBe("Траты: Pascucci.");
    expect(sent[1]!.get("language")).toBeNull();
    expect(sent[1]!.get("prompt")).toBeNull();
  });
});

describe("rename", () => {
  const items: PreparedItem[] = [
    { item: { block: "expense", name: "Поскучи", amount: 10, currency: "EUR", date: "2026-12-04", column: "actual" }, tab: "Dec 2026" },
    { item: { block: "expense", name: "Такси", amount: 5, currency: "EUR", date: "2026-12-04", column: "actual" }, tab: "Dec 2026" },
  ];
  it("replaces one name, trims and caps it, keeps the rest", () => {
    const renamed = renameItem(items, 0, "  Pascucci   ")!;
    expect(renamed[0]!.item.name).toBe("Pascucci");
    expect(renamed[1]).toBe(items[1]);
    expect(items[0]!.item.name).toBe("Поскучи");
    expect(renameItem(items, 0, "x".repeat(200))![0]!.item.name).toHaveLength(60);
  });
  it("rejects an empty name or a missing item", () => {
    expect(renameItem(items, 0, "   ")).toBeNull();
    expect(renameItem(items, 5, "A")).toBeNull();
  });
  it("keyboard: one rename button for one item, numbered buttons for several, no confirm on problems", () => {
    const one = budgetConfirmKeyboard("abc123", true, 1).inline_keyboard.flat().map((b) => b.text);
    expect(one).toEqual(["✅ Записать", "✖️ Отмена", "✏️ Изменить название"]);
    const many = budgetConfirmKeyboard("abc123", false, 3).inline_keyboard.flat().map((b) => b.text);
    expect(many).toEqual(["✖️ Отмена", "✏️ 1", "✏️ 2", "✏️ 3"]);
    const data = budgetConfirmKeyboard("abc123", true, 1).inline_keyboard.flat().map((b) => (b as { callback_data: string }).callback_data);
    expect(data).toContain("bud:ren:abc123:0");
  });
});
