import { InlineKeyboard, Keyboard } from "grammy";

export const MAIN_MENU = {
  BALANCE: "💰 Баланс",
  REPORT: "📊 Аналитика",
  ACCOUNTS: "💳 Счета",
  ADD: "➕ Добавить",
  RECONCILE: "🎯 Сверка",
  SETTINGS: "⚙️ Настройки",
} as const;

export function mainMenuKeyboard(): Keyboard {
  return new Keyboard()
    .text(MAIN_MENU.BALANCE)
    .text(MAIN_MENU.REPORT)
    .row()
    .text(MAIN_MENU.ACCOUNTS)
    .text(MAIN_MENU.ADD)
    .row()
    .text(MAIN_MENU.RECONCILE)
    .text(MAIN_MENU.SETTINGS)
    .resized()
    .persistent();
}

export function balanceActionsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("📊 Расходы", "nav:report")
    .text("💳 Счета", "nav:accounts")
    .row()
    .text("➕ Операция", "nav:add")
    .text("🔄 Обновить", "bal:refresh");
}

export function accountsActionsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("➕ Создать счёт", "account:create")
    .text("💰 Баланс", "nav:balance")
    .row()
    .text("🔄 Обновить", "account:refresh");
}

export function confirmPostKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Записать", "add:confirm").text("Отмена", "cancel");
}

export function addTypeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Расход", "add:expense")
    .text("Доход", "add:income")
    .row()
    .text("Перевод", "add:transfer")
    .text("Возврат", "add:refund")
    .row()
    .text("Отмена", "cancel");
}

export function accountTypeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("🏦 Банк", "atype:BANK")
    .text("💳 Карта", "atype:CARD")
    .row()
    .text("💵 Наличные", "atype:CASH")
    .text("👛 Кошелёк", "atype:WALLET")
    .row()
    .text("Другое", "atype:OTHER")
    .row()
    .text("Отмена", "cancel");
}

export function reportPeriodKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Сегодня", "report:today")
    .text("Неделя", "report:week")
    .text("Месяц", "report:month")
    .row()
    .text("Операции", "nav:tx");
}

export function transactionsKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("📊 Расходы", "nav:report").text("➕ Операция", "nav:add");
}

export function reconcileConfirmKeyboard(reconciliationId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text("Создать корректировку", `recon:confirm:${reconciliationId}`)
    .row()
    .text("Оставить расхождение", `recon:dismiss:${reconciliationId}`);
}

export function fundingAccountKeyboard(
  accounts: Array<{ id: string; name: string }>,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const account of accounts) {
    kb.text(clip(account.name), `fund:${account.id}`).row();
  }
  kb.text("Отдельный баланс", "fund:skip").row();
  kb.text("Отмена", "cancel");
  return kb;
}

export function refundTargetKeyboard(
  transactions: Array<{ id: string; label: string }>,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const transaction of transactions) {
    kb.text(clip(transaction.label), `refund_tx:${transaction.id}`).row();
  }
  kb.text("Отмена", "cancel");
  return kb;
}

export function accountsSelectKeyboard(
  accounts: Array<{ id: string; name: string }>,
  prefix: string,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const account of accounts) {
    kb.text(clip(account.name), `${prefix}:${account.id}`).row();
  }
  kb.text("Отмена", "cancel");
  return kb;
}

export function categoriesKeyboard(
  categories: Array<{ id: string; emoji: string; name: string }>,
  transactionId: string,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  let rowCount = 0;
  for (const cat of categories) {
    kb.text(clip(`${cat.emoji} ${cat.name}`), `cat:${transactionId}:${cat.id}`);
    rowCount += 1;
    if (rowCount % 2 === 0) kb.row();
  }
  if (rowCount % 2 !== 0) kb.row();
  kb.text("Пропустить", "cancel");
  return kb;
}

function clip(label: string): string {
  return label.length > 30 ? `${label.slice(0, 29)}…` : label;
}
