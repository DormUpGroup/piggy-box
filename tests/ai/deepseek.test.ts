import { describe, expect, it } from "vitest";
import { buildSystemPrompt, budgetIntentSchema } from "../../src/ai/budget-intent.js";
import { AiParseError, extractJson, parseBudgetMessage, validateIntent } from "../../src/ai/deepseek.js";
import { transcribeAudio } from "../../src/ai/transcribe.js";

const ctx = { today: "2026-12-04", timeZone: "Europe/Rome", currency: "EUR", accounts: ["Revolut"], existingNames: { bill: ["Rent"] } };
const config = { apiKey: "sk-test", baseUrl: "https://api.deepseek.com/", model: "deepseek-chat" };

function fakeFetch(content: string, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("extractJson", () => {
  it("handles fenced and surrounded JSON", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Вот: {"a":1} готово')).toEqual({ a: 1 });
  });
  it("throws on garbage", () => {
    expect(() => extractJson("нет json")).toThrow(AiParseError);
    expect(() => extractJson("{oops}")).toThrow(AiParseError);
  });
});

describe("schema", () => {
  const base = { block: "expense", name: "Кофе", amount: 1000, currency: "eur", date: "2026-12-04" };
  it("keeps 1 000 as a thousand, upper-cases currency, defaults column", () => {
    const parsed = budgetIntentSchema.parse({ items: [base] });
    expect(parsed.items[0]).toMatchObject({ amount: 1000, currency: "EUR", column: "actual" });
  });
  it("rejects bad blocks, negative amounts, bad dates and 3-letter-word currencies of wrong length", () => {
    expect(() => validateIntent({ items: [{ ...base, block: "food" }] })).toThrow(AiParseError);
    expect(() => validateIntent({ items: [{ ...base, amount: -5 }] })).toThrow(AiParseError);
    expect(() => validateIntent({ items: [{ ...base, date: "вчера" }] })).toThrow(AiParseError);
    expect(() => validateIntent({ items: [{ ...base, currency: "euros" }] })).toThrow(AiParseError);
  });
  it("accepts a clarification with no items", () => {
    expect(validateIntent({ items: [], clarification: "Сколько?" }).clarification).toBe("Сколько?");
  });
});

describe("prompt", () => {
  it("contains today's date, accounts and existing rows", () => {
    const prompt = buildSystemPrompt(ctx);
    expect(prompt).toContain("2026-12-04");
    expect(prompt).toContain("Revolut");
    expect(prompt).toContain("- bill: Rent");
    expect(prompt).toContain("- income: (empty)");
  });
});

describe("parseBudgetMessage", () => {
  it("calls chat/completions with json mode and returns validated items", async () => {
    const { impl, calls } = fakeFetch(
      JSON.stringify({ items: [{ block: "expense", name: "Кофе", amount: 3.5, currency: "EUR", date: "2026-12-03" }], clarification: null }),
    );
    const result = await parseBudgetMessage("вчера кофе 3.50", ctx, config, impl);
    expect(result.items[0]).toMatchObject({ name: "Кофе", amount: 3.5, date: "2026-12-03", column: "actual" });
    expect(calls[0]!.url).toBe("https://api.deepseek.com/chat/completions");
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.temperature).toBe(0);
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
  });
  it("surfaces HTTP errors", async () => {
    const { impl } = fakeFetch("", 401);
    await expect(parseBudgetMessage("x", ctx, config, impl)).rejects.toThrow(/DeepSeek 401/);
  });
  it("rejects invalid model output", async () => {
    const { impl } = fakeFetch('{"items":[{"block":"expense","name":"A","amount":"много","currency":"EUR","date":"2026-12-04"}]}');
    await expect(parseBudgetMessage("x", ctx, config, impl)).rejects.toThrow(AiParseError);
  });
});

describe("transcribeAudio", () => {
  it("posts multipart audio and returns trimmed text", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const impl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ text: "  кофе три пятьдесят " }), { status: 200 });
    }) as unknown as typeof fetch;
    const text = await transcribeAudio(new ArrayBuffer(4), "voice.ogg", { apiKey: "k", baseUrl: "https://api.groq.com/openai/v1/", model: "whisper-large-v3-turbo" }, impl);
    expect(text).toBe("кофе три пятьдесят");
    expect(seen!.url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(seen!.init.body).toBeInstanceOf(FormData);
    expect((seen!.init.body as FormData).get("model")).toBe("whisper-large-v3-turbo");
  });
  it("throws on HTTP error", async () => {
    const impl = (async () => new Response("bad", { status: 429 })) as unknown as typeof fetch;
    await expect(transcribeAudio(new ArrayBuffer(1), "v.ogg", { apiKey: "k", baseUrl: "https://x", model: "m" }, impl)).rejects.toThrow(/429/);
  });
});
