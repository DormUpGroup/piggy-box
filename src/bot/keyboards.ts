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

export function accountsActionsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("➕ Создать счёт", "account:create")
    .row()
    .text("🔄 Обновить", "account:refresh");
}

export function addTypeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("➖ Расход", "add:expense")
    .text("➕ Доход", "add:income")
    .row()
    .text("💸 Перевод", "add:transfer")
    .row()
    .text("« Отмена", "cancel");
}

export function accountTypeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("🏦 Банк", "atype:BANK")
    .text("💳 Карта", "atype:CARD")
    .row()
    .text("💵 Наличные", "atype:CASH")
    .text("👛 Кошелёк", "atype:WALLET")
    .row()
    .text("📂 Другое", "atype:OTHER")
    .row()
    .text("« Отмена", "cancel");
}

export function reportPeriodKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Сегодня", "report:today")
    .text("Неделя", "report:week")
    .row()
    .text("Месяц", "report:month");
}

export function reconcileConfirmKeyboard(reconciliationId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text("✅ Создать корректировку", `recon:confirm:${reconciliationId}`)
    .row()
    .text("❌ Отменить", `recon:dismiss:${reconciliationId}`);
}

export function accountsSelectKeyboard(
  accounts: Array<{ id: string; name: string }>,
  prefix: string,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const account of accounts) {
    kb.text(account.name, `${prefix}:${account.id}`).row();
  }
  kb.text("« Отмена", "cancel");
  return kb;
}

export function categoriesKeyboard(
  categories: Array<{ id: string; emoji: string; name: string }>,
  transactionId: string,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  let rowCount = 0;
  for (const cat of categories) {
    kb.text(`${cat.emoji} ${cat.name}`, `cat:${transactionId}:${cat.id}`);
    rowCount += 1;
    if (rowCount % 2 === 0) kb.row();
  }
  if (rowCount % 2 !== 0) kb.row();
  kb.text("Пропустить", "cancel");
  return kb;
}
