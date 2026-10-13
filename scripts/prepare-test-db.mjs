import { spawnSync } from "node:child_process";
import fs from "node:fs";

const envPath = ".env";
const text = fs.readFileSync(envPath, "utf8");

function readVar(name) {
  const quoted = text.match(new RegExp(`^${name}="([^"]+)"`, "m"));
  if (quoted) return quoted[1];
  const plain = text.match(new RegExp(`^${name}=([^\\s#]+)`, "m"));
  return plain?.[1];
}

const direct = readVar("DIRECT_URL");
if (!direct) {
  console.error("DIRECT_URL is missing");
  process.exit(1);
}

const url = new URL(direct);
url.searchParams.delete("channel_binding");
url.searchParams.delete("pgbouncer");
url.searchParams.set("sslmode", "require");
url.searchParams.set("schema", "piggy_test");
const testUrl = url.toString();

const line = `TEST_DATABASE_URL="${testUrl}"`;
const next = /^TEST_DATABASE_URL=/m.test(text)
  ? text.replace(/^TEST_DATABASE_URL=.*$/m, line)
  : `${text.trimEnd()}\n\n${line}\n`;
fs.writeFileSync(envPath, next);

console.log(`isolated schema piggy_test on ${url.hostname}`);

const created = spawnSync(
  "npx prisma db execute --stdin --schema prisma/schema.prisma",
  { input: "CREATE SCHEMA IF NOT EXISTS piggy_test;\n", encoding: "utf8", shell: true },
);
if (created.status !== 0) {
  console.error(created.stdout);
  console.error(created.stderr);
  process.exit(created.status ?? 1);
}

const migrated = spawnSync("npx prisma migrate deploy", {
  encoding: "utf8",
  shell: true,
  env: { ...process.env, DATABASE_URL: testUrl, DIRECT_URL: testUrl },
});
process.stdout.write(migrated.stdout ?? "");
process.stderr.write(migrated.stderr ?? "");
if (migrated.status !== 0) process.exit(migrated.status ?? 1);

console.log("test schema migrated");
