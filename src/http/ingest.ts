import type { IncomingMessage, ServerResponse } from "node:http";
import {
  IngestRejectedError,
  IngestValidationError,
  ingestSourceEvent,
  tokensMatch,
  type IngestNotifier,
} from "../domain/ingestion.js";

export type IngestHttpOptions = {
  token: string | undefined;
  notify?: IngestNotifier;
  allowedTelegramUserIds?: bigint[];
};

export async function handleIngestHttp(
  req: IncomingMessage,
  res: ServerResponse,
  options: IngestHttpOptions,
): Promise<boolean> {
  const url = req.url ?? "";
  if (url !== "/v1/ingest/events") return false;

  if (req.method !== "POST") {
    send(res, 405, { error: "method_not_allowed" });
    return true;
  }

  if (!options.token) {
    send(res, 503, { error: "ingestion_not_configured" });
    return true;
  }

  const header = req.headers.authorization ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
  if (!provided || !tokensMatch(provided, options.token)) {
    send(res, 401, { error: "unauthorized" });
    return true;
  }

  let body: unknown;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    send(res, 400, { error: "invalid_json" });
    return true;
  }

  const telegramUserId = readTelegramId(body);
  if (
    options.allowedTelegramUserIds &&
    (telegramUserId === null || !options.allowedTelegramUserIds.includes(telegramUserId))
  ) {
    send(res, 403, { error: "forbidden" });
    return true;
  }

  try {
    const result = await ingestSourceEvent(body, { notify: options.notify });
    send(res, result.httpStatus, {
      status: result.status,
      eventId: result.eventId,
      transactionId: result.transactionId,
      balanceMinor: result.balanceMinor,
      reviewReason: result.reviewReason,
      replay: result.replay,
    });
  } catch (error) {
    if (error instanceof IngestValidationError) {
      send(res, 400, { error: "invalid_event", message: error.message });
      return true;
    }
    if (error instanceof IngestRejectedError) {
      send(res, 404, { error: "rejected", message: error.message });
      return true;
    }
    console.error("Ingest error:", error);
    send(res, 500, { error: "ingest_failed" });
  }

  return true;
}

function readTelegramId(body: unknown): bigint | null {
  if (!body || typeof body !== "object" || !("telegramUserId" in body)) return null;
  const value = (body as { telegramUserId?: unknown }).telegramUserId;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 65_536) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}
