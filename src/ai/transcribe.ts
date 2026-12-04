export type TranscribeConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
};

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
