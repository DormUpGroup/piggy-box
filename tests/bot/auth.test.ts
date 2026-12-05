import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/config/env.js", () => ({
  getEnv: () => ({ ALLOWED_TELEGRAM_USER_IDS: [111n] }),
}));
vi.mock("../../src/domain/users.js", () => ({
  ensureUser: vi.fn(async () => ({ id: "db-user" })),
}));

const { authMiddleware } = await import("../../src/bot/middleware/auth.js");

type Fake = {
  from?: { id: number; is_bot: boolean; first_name: string };
  chat?: { type: string };
  message?: object;
  callbackQuery?: object;
  reply: ReturnType<typeof vi.fn>;
  answerCallbackQuery: ReturnType<typeof vi.fn>;
  dbUserId?: string;
};

function ctx(userId: number, chatType: string, kind: "message" | "callback" = "message"): Fake {
  return {
    from: { id: userId, is_bot: false, first_name: "X" },
    chat: { type: chatType },
    ...(kind === "message" ? { message: {} } : { callbackQuery: {} }),
    reply: vi.fn(async () => undefined),
    answerCallbackQuery: vi.fn(async () => undefined),
  };
}

describe("auth middleware", () => {
  const next = vi.fn(async () => undefined);
  beforeEach(() => next.mockClear());

  async function run(c: Fake) {
    await authMiddleware()(c as never, next);
  }

  it("lets the allowlisted user through in a private chat", async () => {
    const c = ctx(111, "private");
    await run(c);
    expect(next).toHaveBeenCalledOnce();
    expect(c.dbUserId).toBe("db-user");
  });

  it("blocks a stranger and runs no handler", async () => {
    const c = ctx(222, "private");
    await run(c);
    expect(next).not.toHaveBeenCalled();
    expect(c.reply).toHaveBeenCalledOnce();
  });

  it("blocks a stranger's button press without a message", async () => {
    const c = ctx(222, "private", "callback");
    await run(c);
    expect(next).not.toHaveBeenCalled();
    expect(c.reply).not.toHaveBeenCalled();
    expect(c.answerCallbackQuery).toHaveBeenCalledOnce();
  });

  it("ignores even the allowlisted user in a group, so balances never land there", async () => {
    const c = ctx(111, "supergroup");
    await run(c);
    expect(next).not.toHaveBeenCalled();
    expect(c.reply).not.toHaveBeenCalled();
  });
});
