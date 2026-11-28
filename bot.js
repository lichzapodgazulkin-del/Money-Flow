'use strict';

const { Bot, InlineKeyboard } = require('grammy');
const config = require('./config');

let bot = null;

const WELCOME = `💸 *Money Flow* — учёт расходов прямо в Telegram.

• Добавляйте траты и доходы за пару тапов
• Загружайте выписку из банка (Excel/CSV) — суммы, категории и сводка отдельно
• Смотрите статистику за месяц и экспортируйте в CSV

Нажми кнопку ниже, чтобы открыть приложение.`;

function appKeyboard() {
  const url = config.getPublicUrl();
  if (!url) throw new Error('Публичный URL ещё не готов');
  return new InlineKeyboard().webApp('💸 Открыть Money Flow', url);
}

function createBot() {
  if (!config.botToken) {
    console.log('⚠️  BOT_TOKEN не задан — Telegram-бот отключён, Mini App доступен локально.');
    return null;
  }

  bot = new Bot(config.botToken);

  bot.command('start', async (ctx) => {
    try {
      await ctx.reply(WELCOME, { parse_mode: 'Markdown', reply_markup: appKeyboard() });
    } catch (err) {
      console.error('Не удалось отправить /start:', err.message);
      await ctx.reply('Приложение временно недоступно. Попробуйте позже.');
    }
  });

  bot.command('app', async (ctx) => {
    try {
      await ctx.reply('💸 Money Flow открыт:', { reply_markup: appKeyboard() });
    } catch (err) {
      await ctx.reply('Публичный URL ещё не готов, попробуйте через минуту.');
    }
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(
      'Команды:\n/start — открыть Money Flow\n/app — ссылка на приложение\n\n' +
      'В приложении можно вести расходы и доходы, импортировать банковскую выписку ' +
      '(Excel или CSV) и выгружать сводку в CSV.'
    );
  });

  bot.on('message:text', async (ctx) => {
    if (ctx.message.text.startsWith('/')) return;
    await ctx.reply('Откройте Money Flow по кнопке /start 👇', { reply_markup: appKeyboard() });
  });

  bot.catch((err) => console.error('Ошибка бота:', err));
  return bot;
}

async function startBot() {
  if (!bot) return;
  bot.start({ onStart: (info) => {
    config.botUsername = info.username || '';
    console.log(`🤖 Бот @${info.username || '?'} подключён к Telegram`);
  } }).catch((err) => {
    console.error('Бот остановлен с ошибкой:', err);
  });
}

async function stopBot() {
  if (!bot) return;
  try { await bot.stop(); } catch { /* already stopped */ }
}

module.exports = { createBot, startBot, stopBot };
