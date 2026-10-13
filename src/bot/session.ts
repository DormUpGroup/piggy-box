import type { AccountType } from "@prisma/client";

export type WizardKind =
  | "create_account"
  | "add_expense"
  | "add_income"
  | "add_transfer"
  | "add_refund"
  | "reconcile"
  | "bind_source";

export type SessionData = {
  wizard?: {
    kind: WizardKind;
    step: string;
    data: Record<string, string>;
  };
};

const sessions = new Map<number, SessionData>();

export function getSession(telegramUserId: number): SessionData {
  let session = sessions.get(telegramUserId);
  if (!session) {
    session = {};
    sessions.set(telegramUserId, session);
  }
  return session;
}

export function clearWizard(telegramUserId: number): void {
  const session = getSession(telegramUserId);
  delete session.wizard;
}

export function startWizard(
  telegramUserId: number,
  kind: WizardKind,
  step: string,
  data: Record<string, string> = {},
): void {
  const session = getSession(telegramUserId);
  session.wizard = { kind, step, data };
}

export function parseAccountTypeCallback(data: string): AccountType | null {
  const match = /^atype:(BANK|CARD|CASH|WALLET|OTHER)$/.exec(data);
  return (match?.[1] as AccountType | undefined) ?? null;
}
