import { createServer, type Server } from "node:http";
import { handleIngestHttp, type IngestHttpOptions } from "./ingest.js";

export function createHealthServer(port: number, ingest?: IngestHttpOptions): Server {
  const server = createServer((req, res) => {
    void (async () => {
      if (ingest && (await handleIngestHttp(req, res, ingest))) return;

      if (req.url === "/health" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            service: "piggy-box",
            phase: 1,
            timestamp: new Date().toISOString(),
          }),
        );
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    })().catch((error) => {
      console.error("HTTP error:", error);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "internal" }));
      }
    });
  });

  server.listen(port, () => {
    console.log(`HTTP health listening on :${port}`);
  });

  return server;
}
