import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const SYSTEM_CATEGORIES = [
  { slug: "groceries", name: "Продукты", emoji: "🛒" },
  { slug: "restaurants", name: "Кафе и рестораны", emoji: "🍔" },
  { slug: "transport", name: "Транспорт", emoji: "🚕" },
  { slug: "housing", name: "Жильё", emoji: "🏠" },
  { slug: "utilities", name: "Коммунальные платежи", emoji: "💡" },
  { slug: "shopping", name: "Покупки", emoji: "🛍" },
  { slug: "health", name: "Здоровье", emoji: "💊" },
  { slug: "entertainment", name: "Развлечения", emoji: "🎮" },
  { slug: "travel", name: "Путешествия", emoji: "✈️" },
  { slug: "education", name: "Образование", emoji: "📚" },
  { slug: "subscriptions", name: "Подписки и сервисы", emoji: "💻" },
  { slug: "transfers", name: "Переводы", emoji: "💸" },
  { slug: "income", name: "Доходы", emoji: "💰" },
  { slug: "other", name: "Прочее", emoji: "📦" },
] as const;

async function main() {
  for (const category of SYSTEM_CATEGORIES) {
    const existing = await prisma.category.findFirst({
      where: { userId: null, slug: category.slug },
    });

    if (existing) {
      await prisma.category.update({
        where: { id: existing.id },
        data: {
          name: category.name,
          emoji: category.emoji,
          isSystem: true,
        },
      });
    } else {
      await prisma.category.create({
        data: {
          userId: null,
          slug: category.slug,
          name: category.name,
          emoji: category.emoji,
          isSystem: true,
        },
      });
    }
  }

  console.log(`Seeded ${SYSTEM_CATEGORIES.length} system categories.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
