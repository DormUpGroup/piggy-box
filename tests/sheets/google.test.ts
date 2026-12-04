import { generateKeyPairSync, createVerify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GoogleSheetsClient } from "../../src/sheets/client.js";
import { buildJwtAssertion, GoogleTokenProvider, parseServiceAccountKey } from "../../src/sheets/google-auth.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const keyJson = JSON.stringify({ client_email: "bot@proj.iam.gserviceaccount.com", private_key: privateKey });

describe("service account key", () => {
  it("parses raw JSON and base64 JSON", () => {
    expect(parseServiceAccountKey(keyJson).client_email).toBe("bot@proj.iam.gserviceaccount.com");
    expect(parseServiceAccountKey(Buffer.from(keyJson).toString("base64")).private_key).toContain("BEGIN PRIVATE KEY");
  });
  it("rejects incomplete keys", () => {
    expect(() => parseServiceAccountKey("{}")).toThrow(/client_email/);
    expect(() => parseServiceAccountKey("###")).toThrow(/valid JSON/);
  });
});

describe("JWT", () => {
  it("is RS256 signed with the right claims", () => {
    const jwt = buildJwtAssertion(parseServiceAccountKey(keyJson), 1_000);
    const [h, c, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(h!, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    expect(JSON.parse(Buffer.from(c!, "base64url").toString())).toMatchObject({
      iss: "bot@proj.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/spreadsheets",
      iat: 1_000,
      exp: 4_600,
    });
    const verify = createVerify("RSA-SHA256");
    verify.update(`${h}.${c}`);
    expect(verify.verify(publicKey, Buffer.from(s!, "base64url"))).toBe(true);
  });
});

describe("token provider", () => {
  it("caches the token until near expiry", async () => {
    let calls = 0;
    let clock = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ access_token: `t${calls}`, expires_in: 3600 }), { status: 200 });
    }) as unknown as typeof fetch;
    const provider = new GoogleTokenProvider(parseServiceAccountKey(keyJson), fetchImpl, () => clock);
    expect(await provider.getToken()).toBe("t1");
    clock = 1_000_000;
    expect(await provider.getToken()).toBe("t1");
    clock = 3_600_000;
    expect(await provider.getToken()).toBe("t2");
  });
});

describe("GoogleSheetsClient", () => {
  it("builds batchUpdate with USER_ENTERED and quoted tab names", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const client = new GoogleSheetsClient("sheet-id", { getToken: async () => "tok" }, fetchImpl);
    await client.writeCells("Dec 2026", [{ a1: "M24", value: 3.5 }]);
    expect(seen!.url).toBe("https://sheets.googleapis.com/v4/spreadsheets/sheet-id/values:batchUpdate");
    expect(JSON.parse(String(seen!.init.body))).toEqual({
      valueInputOption: "USER_ENTERED",
      data: [{ range: "'Dec 2026'!M24", values: [[3.5]] }],
    });
  });
  it("explains a 403", async () => {
    const fetchImpl = (async () => new Response("denied", { status: 403 })) as unknown as typeof fetch;
    const client = new GoogleSheetsClient("id", { getToken: async () => "t" }, fetchImpl);
    await expect(client.listTabs()).rejects.toThrow(/нет доступа к таблице/);
  });
});

describe("readMerges", () => {
  it("returns the merged ranges of the named tab", async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          sheets: [
            { properties: { title: "Jan 2027" }, merges: [{ startRowIndex: 1, endRowIndex: 2, startColumnIndex: 1, endColumnIndex: 3 }] },
            { properties: { title: "Dec 2026" }, merges: [{ startRowIndex: 22, endRowIndex: 23, startColumnIndex: 13, endColumnIndex: 15 }, { endRowIndex: 1, endColumnIndex: 2 }] },
          ],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const client = new GoogleSheetsClient("sid", { getToken: async () => "t" }, fetchImpl);
    expect(await client.readMerges("Dec 2026")).toEqual([
      { startRow: 22, endRow: 23, startCol: 13, endCol: 15 },
      { startRow: 0, endRow: 1, startCol: 0, endCol: 2 },
    ]);
    expect(await client.readMerges("Nope")).toEqual([]);
  });
});
