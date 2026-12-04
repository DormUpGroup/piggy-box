import { budgetIntentSchema, buildSystemPrompt, type BudgetIntent, type ParseContext } from "./budget-intent.js";

export type DeepSeekConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
};

export class AiParseError extends Error {}

/** Extracts a JSON object even if the model wrapped it in a code fence. */
export function extractJson(content: string): unknown {
  const trimmed = content.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1]! : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) throw new AiParseError("Модель не вернула JSON");
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    throw new AiParseError("Модель вернула битый JSON");
  }
}

export function validateIntent(raw: unknown): BudgetIntent {
  const parsed = budgetIntentSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AiParseError(`Ответ модели не прошёл проверку: ${issue?.path.join(".")} ${issue?.message}`);
  }
  return parsed.data;
}

export async function parseBudgetMessage(
  text: string,
  ctx: ParseContext,
  config: DeepSeekConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<BudgetIntent> {
  const response = await fetchImpl(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      max_tokens: 800,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: buildSystemPrompt(ctx) },
        { role: "user", content: text.slice(0, 2000) },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new AiParseError(`DeepSeek ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new AiParseError("DeepSeek вернул пустой ответ");
  return validateIntent(extractJson(content));
}

/** One chat call that must return a JSON object. Used for classification and short insights. */
export async function callDeepSeekJson(
  system: string,
  user: string,
  config: DeepSeekConfig,
  fetchImpl: typeof fetch = fetch,
  maxTokens = 800,
): Promise<unknown> {
  const response = await fetchImpl(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new AiParseError(`DeepSeek ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new AiParseError("DeepSeek вернул пустой ответ");
  return extractJson(content);
}
