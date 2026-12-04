export type TranscribeConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
  /** ISO 639-1 code ("ru"). Empty or "auto" lets the model guess, which mishears short phrases. */
  language?: string;
  /** Vocabulary hint: names the person says often. Whisper reads it as the start of the transcript. */
  prompt?: string;
};

const BASE_HINTS = ["Income", "Expense", "Bills", "Savings", "Debt", "Rent", "Internet", "Utilities", "евро", "euro"];

/** Short vocabulary line for Whisper (it only reads the last ~224 tokens). Cards first. */
export function buildTranscribePrompt(accounts: string[], extra: string[] = []): string {
  const seen = new Set<string>();
  const words = [...accounts, ...extra, ...BASE_HINTS].filter((word) => {
    const key = word.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return `Траты и доходы: ${words.join(", ")}.`.slice(0, 600);
}

/**
 * Speech-to-text through an OpenAI-compatible endpoint. Default: Groq whisper-large-v3-turbo.
 * Telegram voice notes are OGG/Opus, which Groq accepts as .ogg.
 */
export async function transcribeAudio(
  audio: ArrayBuffer,
  filename: string,
  config: TranscribeConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([audio]), filename);
  form.append("model", config.model);
  form.append("response_format", "json");
  form.append("temperature", "0");
  const language = config.language?.trim().toLowerCase();
  if (language && language !== "auto") form.append("language", language);
  if (config.prompt) form.append("prompt", config.prompt);

  const response = await fetchImpl(`${config.baseUrl.replace(/\/$/, "")}/audio/transcriptions`, {
    method: "POST",
    headers: { authorization: `Bearer ${config.apiKey}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    throw new Error(`Transcription ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  const body = (await response.json()) as { text?: string };
  return (body.text ?? "").trim();
}
