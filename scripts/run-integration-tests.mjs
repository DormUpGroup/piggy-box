import { spawn } from "node:child_process";
import { config as loadDotenv } from "dotenv";

loadDotenv();

const testUrl = process.env.TEST_DATABASE_URL?.trim();

if (!testUrl) {
  const message =
    "NOT EXECUTED: PostgreSQL integration tests were not executed because TEST_DATABASE_URL is unavailable.";
  console.error(message);
  console.error("::notice title=PostgreSQL integration tests::" + message);
  process.exit(0);
}

const child = spawn(
  process.execPath,
  ["./node_modules/vitest/vitest.mjs", "run", "tests/integration"],
  { stdio: "inherit", env: process.env },
);

child.on("exit", (code) => {
  process.exit(code ?? 1);
});
