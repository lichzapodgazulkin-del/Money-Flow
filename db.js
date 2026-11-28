'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'moneyflow.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id   INTEGER NOT NULL UNIQUE,
  username      TEXT,
  first_name    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('expense','income')),
  icon      TEXT NOT NULL DEFAULT '•',
  color     TEXT NOT NULL DEFAULT '#94a3b8',
  is_default INTEGER NOT NULL DEFAULT 0,
  UNIQUE (user_id, name, kind)
);

CREATE TABLE IF NOT EXISTS transactions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('expense','income')),
  amount      REAL NOT NULL,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '',
  account     TEXT NOT NULL DEFAULT 'Наличные',
  spent_at    TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  source      TEXT NOT NULL DEFAULT 'manual'
);

CREATE TABLE IF NOT EXISTS bank_statements (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_name    TEXT NOT NULL,
  rows_count   INTEGER NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  period_from  TEXT,
  period_to    TEXT,
  mapping_json TEXT,
  imported_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bank_transactions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  statement_id INTEGER NOT NULL REFERENCES bank_statements(id) ON DELETE CASCADE,
  spent_at     TEXT,
  description  TEXT NOT NULL DEFAULT '',
  amount       REAL NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('expense','income')),
  category_id  INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  mapped_transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  raw_json     TEXT
);

CREATE TABLE IF NOT EXISTS currencies (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code     TEXT NOT NULL,
  name     TEXT NOT NULL DEFAULT '',
  symbol   TEXT NOT NULL DEFAULT '',
  icon     TEXT NOT NULL DEFAULT '💱',
  rate     REAL NOT NULL DEFAULT 1 CHECK (rate > 0),
  color    TEXT NOT NULL DEFAULT '#38bdf8',
  is_base  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (user_id, code)
);

CREATE TABLE IF NOT EXISTS assets (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  currency_code TEXT NOT NULL,
  amount        REAL NOT NULL DEFAULT 0,
  note          TEXT NOT NULL DEFAULT '',
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS savings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  currency_code TEXT NOT NULL,
  amount        REAL NOT NULL DEFAULT 0,
  annual_rate   REAL NOT NULL DEFAULT 0,
  goal          REAL NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, spent_at DESC);
CREATE INDEX IF NOT EXISTS idx_bank_user_date ON bank_transactions(user_id, spent_at DESC);
CREATE INDEX IF NOT EXISTS idx_assets_user ON assets(user_id);
CREATE INDEX IF NOT EXISTS idx_savings_user ON savings(user_id);
`);

const DEFAULT_CATEGORIES = [
  ['Продукты',      'expense', '🛒', '#22c55e'],
  ['Кафе и рестораны','expense','☕', '#f59e0b'],
  ['Транспорт',     'expense', '🚕', '#3b82f6'],
  ['Дом',           'expense', '🏠', '#8b5cf6'],
  ['Здоровье',      'expense', '💊', '#ef4444'],
  ['Развлечения',   'expense', '🎉', '#ec4899'],
  ['Покупки',       'expense', '🛍️', '#14b8a6'],
  ['Связь и интернет','expense','📶', '#6366f1'],
  ['Образование',   'expense', '📚', '#a3e635'],
  ['Другое',        'expense', '•',  '#94a3b8'],
  ['Зарплата',      'income',  '💼', '#10b981'],
  ['Фриланс',       'income',  '💻', '#06b6d4'],
  ['Подарки',       'income',  '🎁', '#f472b6'],
  ['Другие доходы', 'income',  '➕', '#a3a3a3'],
];

function ensureUser(telegramId, username = '', firstName = '') {
  db.prepare('INSERT OR IGNORE INTO users (telegram_id, username, first_name) VALUES (?, ?, ?)')
    .run(Number(telegramId), String(username || ''), String(firstName || ''));
  const user = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(Number(telegramId));
  const count = db.prepare('SELECT COUNT(*) AS n FROM categories WHERE user_id = ?').get(user.id).n;
  if (!count) {
    const insert = db.prepare('INSERT OR IGNORE INTO categories (user_id, name, kind, icon, color, is_default) VALUES (?, ?, ?, ?, ?, 1)');
    for (const [name, kind, icon, color] of DEFAULT_CATEGORIES) insert.run(user.id, name, kind, icon, color);
  }
  const currencyCount = db.prepare('SELECT COUNT(*) AS n FROM currencies WHERE user_id = ?').get(user.id).n;
  if (!currencyCount) {
    const insertCurrency = db.prepare('INSERT OR IGNORE INTO currencies (user_id, code, name, symbol, icon, rate, color, is_base) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const c of DEFAULT_CURRENCIES) insertCurrency.run(user.id, ...c);
  }
  return user;
}

const DEFAULT_CURRENCIES = [
  ['RUB', 'Российский рубль', '₽', '🇷🇺', 1, '#22c55e', 1],
  ['USD', 'Доллар США', '$', '🇺🇸', 92, '#60a5fa', 0],
  ['EUR', 'Евро', '€', '🇪🇺', 100, '#a78bfa', 0],
  ['TON', 'Toncoin', '◈', '💎', 420, '#38bdf8', 0],
  ['USDT', 'Tether', '₮', '🟢', 92, '#34d399', 0],
];

function listCurrencies(userId) {
  return db.prepare('SELECT * FROM currencies WHERE user_id = ? ORDER BY is_base DESC, id').all(userId);
}

function createCurrency(userId, data) {
  const code = String(data.code || '').trim().toUpperCase();
  if (!/^[A-ZА-Я0-9]{2,12}$/.test(code)) throw new Error('Код валюты: 2–12 латинских букв или цифр');
  const rate = Number(data.rate);
  if (!Number.isFinite(rate) || rate <= 0) throw new Error('Курс должен быть больше нуля');
  const exists = db.prepare('SELECT id FROM currencies WHERE user_id = ? AND code = ?').get(userId, code);
  if (exists) throw new Error('Такая валюта уже есть — отредактируйте курс');
  const info = db.prepare('INSERT INTO currencies (user_id, code, name, symbol, icon, rate, color, is_base) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
    .run(userId, code, String(data.name || code).slice(0, 80), String(data.symbol || code).slice(0, 8),
      String(data.icon || '💱').slice(0, 8), rate, String(data.color || '#38bdf8').slice(0, 20));
  return db.prepare('SELECT * FROM currencies WHERE id = ?').get(Number(info.lastInsertRowid));
}

function updateCurrency(userId, code, data) {
  const cur = db.prepare('SELECT * FROM currencies WHERE user_id = ? AND code = ?').get(userId, code);
  if (!cur) throw new Error('Валюта не найдена');
  const rate = data.rate === undefined ? cur.rate : Number(data.rate);
  if (!Number.isFinite(rate) || rate <= 0) throw new Error('Курс должен быть больше нуля');
  db.prepare('UPDATE currencies SET name = ?, symbol = ?, icon = ?, rate = ?, color = ? WHERE id = ?')
    .run(data.name === undefined ? cur.name : String(data.name).slice(0, 80),
      data.symbol === undefined ? cur.symbol : String(data.symbol).slice(0, 8),
      data.icon === undefined ? cur.icon : String(data.icon).slice(0, 8),
      rate, data.color === undefined ? cur.color : String(data.color).slice(0, 20), cur.id);
  return db.prepare('SELECT * FROM currencies WHERE id = ?').get(cur.id);
}

function deleteCurrency(userId, code) {
  const cur = db.prepare('SELECT * FROM currencies WHERE user_id = ? AND code = ?').get(userId, code);
  if (!cur) throw new Error('Валюта не найдена');
  if (cur.is_base) throw new Error('Базовую валюту удалять нельзя');
  const base = db.prepare('SELECT code FROM currencies WHERE user_id = ? AND is_base = 1').get(userId).code;
  db.prepare('UPDATE assets SET currency_code = ? WHERE user_id = ? AND currency_code = ?').run(base, userId, code);
  db.prepare('UPDATE savings SET currency_code = ? WHERE user_id = ? AND currency_code = ?').run(base, userId, code);
  db.prepare('DELETE FROM currencies WHERE id = ?').run(cur.id);
  return { ok: true };
}

function listAssets(userId) {
  return db.prepare(`SELECT a.*, c.name AS currency_name, c.symbol AS currency_symbol, c.icon AS currency_icon, c.rate, c.color AS currency_color,
      a.amount * c.rate AS value_rub
    FROM assets a JOIN currencies c ON c.code = a.currency_code AND c.user_id = a.user_id
    WHERE a.user_id = ? ORDER BY a.id DESC`).all(userId);
}

function addAsset(userId, data) {
  const code = String(data.currency_code || 'RUB').trim().toUpperCase();
  ensureCurrency(userId, code);
  const amount = Number(data.amount);
  if (!Number.isFinite(amount)) throw new Error('Введите корректное количество');
  const info = db.prepare('INSERT INTO assets (user_id, currency_code, amount, note) VALUES (?, ?, ?, ?)')
    .run(userId, code, amount, String(data.note || '').slice(0, 120));
  return listAssets(userId).find((a) => a.id === Number(info.lastInsertRowid));
}

function updateAsset(userId, id, data) {
  const asset = db.prepare('SELECT * FROM assets WHERE id = ? AND user_id = ?').get(id, userId);
  if (!asset) throw new Error('Актив не найден');
  const code = String(data.currency_code || asset.currency_code).toUpperCase();
  ensureCurrency(userId, code);
  const amount = data.amount === undefined ? asset.amount : Number(data.amount);
  if (!Number.isFinite(amount)) throw new Error('Введите корректное количество');
  db.prepare('UPDATE assets SET currency_code = ?, amount = ?, note = ?, updated_at = datetime(\'now\') WHERE id = ?')
    .run(code, amount, data.note === undefined ? asset.note : String(data.note).slice(0, 120), id);
  return listAssets(userId).find((a) => a.id === Number(id));
}

function deleteAsset(userId, id) {
  const info = db.prepare('DELETE FROM assets WHERE id = ? AND user_id = ?').run(id, userId);
  if (!info.changes) throw new Error('Актив не найден');
  return { ok: true };
}

function listSavings(userId) {
  return db.prepare(`SELECT s.*, c.name AS currency_name, c.symbol AS currency_symbol, c.icon AS currency_icon, c.rate, c.color AS currency_color,
      s.amount * c.rate AS value_rub
    FROM savings s JOIN currencies c ON c.code = s.currency_code AND c.user_id = s.user_id
    WHERE s.user_id = ? ORDER BY s.id DESC`).all(userId);
}

function project(saving, years) {
  const r = Math.max(Number(saving.annual_rate) || 0, 0) / 100;
  const future = Number(saving.amount) * Math.pow(1 + r, years);
  return { future, income: future - Number(saving.amount) };
}

function addSaving(userId, data) {
  const name = String(data.name || '').trim();
  if (!name) throw new Error('Название накопления обязательно');
  const code = String(data.currency_code || 'RUB').toUpperCase();
  ensureCurrency(userId, code);
  const amount = Number(data.amount);
  const rate = Number(data.annual_rate) || 0;
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Введите корректную сумму');
  if (!Number.isFinite(rate) || rate < 0 || rate > 1000) throw new Error('Процент должен быть от 0 до 1000');
  const info = db.prepare('INSERT INTO savings (user_id, name, currency_code, amount, annual_rate, goal) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, name.slice(0, 100), code, amount, rate, Number(data.goal) || 0);
  return listSavings(userId).find((s) => s.id === Number(info.lastInsertRowid));
}

function updateSaving(userId, id, data) {
  const s = db.prepare('SELECT * FROM savings WHERE id = ? AND user_id = ?').get(id, userId);
  if (!s) throw new Error('Накопление не найдено');
  const code = String(data.currency_code || s.currency_code).toUpperCase();
  ensureCurrency(userId, code);
  const amount = data.amount === undefined ? s.amount : Number(data.amount);
  const rate = data.annual_rate === undefined ? s.annual_rate : Number(data.annual_rate);
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Введите корректную сумму');
  if (!Number.isFinite(rate) || rate < 0 || rate > 1000) throw new Error('Процент должен быть от 0 до 1000');
  db.prepare('UPDATE savings SET name = ?, currency_code = ?, amount = ?, annual_rate = ?, goal = ? WHERE id = ?')
    .run(data.name === undefined ? s.name : String(data.name).slice(0, 100), code, amount, rate,
      data.goal === undefined ? s.goal : Number(data.goal) || 0, id);
  return listSavings(userId).find((x) => x.id === Number(id));
}

function deleteSaving(userId, id) {
  const info = db.prepare('DELETE FROM savings WHERE id = ? AND user_id = ?').run(id, userId);
  if (!info.changes) throw new Error('Накопление не найдено');
  return { ok: true };
}

function ensureCurrency(userId, code) {
  const cur = db.prepare('SELECT id FROM currencies WHERE user_id = ? AND code = ?').get(userId, code);
  if (cur) return;
  const base = db.prepare('SELECT rate FROM currencies WHERE user_id = ? AND is_base = 1').get(userId);
  const rate = base ? base.rate : 1;
  db.prepare('INSERT INTO currencies (user_id, code, name, symbol, icon, rate, color, is_base) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
    .run(userId, code, code, code, '💱', rate, '#38bdf8');
}

function getPortfolio(userId) {
  const currencies = listCurrencies(userId);
  const assets = listAssets(userId);
  const savings = listSavings(userId).map((s) => ({
    ...s,
    month: project(s, 30 / 365),
    year: project(s, 1),
    threeYears: project(s, 3),
  }));
  const byCurrencyMap = new Map();
  for (const c of currencies) byCurrencyMap.set(c.code, { code: c.code, icon: c.icon, name: c.name, symbol: c.symbol, color: c.color, rate: c.rate, amount: 0, valueRub: 0 });
  for (const a of assets) {
    const item = byCurrencyMap.get(a.currency_code);
    if (item) { item.amount += a.amount; item.valueRub += a.amount * a.rate; }
  }
  for (const s of savings) {
    const item = byCurrencyMap.get(s.currency_code);
    if (item) { item.amount += s.amount; item.valueRub += s.amount * s.rate; }
  }
  const byCurrency = [...byCurrencyMap.values()].filter((c) => c.amount !== 0).sort((a, b) => b.valueRub - a.valueRub);
  const assetsRub = assets.reduce((sum, a) => sum + a.value_rub, 0);
  const savingsRub = savings.reduce((sum, s) => sum + s.value_rub, 0);
  const projections = {
    monthIncomeRub: savings.reduce((sum, s) => sum + s.month.income * s.rate, 0),
    yearIncomeRub: savings.reduce((sum, s) => sum + s.year.income * s.rate, 0),
    threeYearsIncomeRub: savings.reduce((sum, s) => sum + s.threeYears.income * s.rate, 0),
  };
  return {
    currencies,
    assets,
    savings,
    byCurrency,
    assetsRub,
    savingsRub,
    totalRub: assetsRub + savingsRub,
    projections,
  };
}

function listCategories(userId, kind) {
  const sql = kind
    ? 'SELECT * FROM categories WHERE user_id = ? AND kind = ? ORDER BY kind, id'
    : 'SELECT * FROM categories WHERE user_id = ? ORDER BY kind, id';
  return kind ? db.prepare(sql).all(userId, kind) : db.prepare(sql).all(userId);
}

function createCategory(userId, { name, kind = 'expense', icon = '•', color = '#94a3b8' }) {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Введите название категории');
  if (!['expense', 'income'].includes(kind)) throw new Error('Неверный тип категории');
  const exists = db.prepare('SELECT id FROM categories WHERE user_id = ? AND name = ? AND kind = ?').get(userId, clean, kind);
  if (exists) throw new Error('Такая категория уже есть');
  const info = db.prepare('INSERT INTO categories (user_id, name, kind, icon, color) VALUES (?, ?, ?, ?, ?)')
    .run(userId, clean, kind, String(icon || '•').slice(0, 8), String(color || '#94a3b8').slice(0, 20));
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(info.lastInsertRowid));
}

function deleteCategory(userId, id) {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ? AND user_id = ?').get(id, userId);
  if (!cat) throw new Error('Категория не найдена');
  db.prepare('UPDATE transactions SET category_id = NULL WHERE category_id = ?').run(cat.id);
  db.prepare('UPDATE bank_transactions SET category_id = NULL WHERE category_id = ?').run(cat.id);
  db.prepare('DELETE FROM categories WHERE id = ?').run(cat.id);
  return { ok: true };
}

function addTransaction(userId, data) {
  const amount = Math.abs(Number(data.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Введите корректную сумму');
  const kind = data.kind === 'income' ? 'income' : 'expense';
  const categoryId = data.category_id || null;
  if (categoryId) {
    const cat = db.prepare('SELECT id FROM categories WHERE id = ? AND user_id = ? AND kind = ?').get(categoryId, userId, kind);
    if (!cat) throw new Error('Категория не подходит для этого типа операции');
  }
  const date = normalizeDate(data.spent_at) || new Date().toISOString().slice(0, 10);
  const info = db.prepare(`INSERT INTO transactions (user_id, kind, amount, category_id, description, account, spent_at, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(userId, kind, amount, categoryId, String(data.description || '').slice(0, 300),
      String(data.account || 'Наличные').slice(0, 80), date, data.source || 'manual');
  return db.prepare(`SELECT t.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id WHERE t.id = ?`).get(Number(info.lastInsertRowid));
}

function deleteTransaction(userId, id) {
  const tx = db.prepare('SELECT id FROM transactions WHERE id = ? AND user_id = ?').get(id, userId);
  if (!tx) throw new Error('Операция не найдена');
  db.prepare('UPDATE bank_transactions SET mapped_transaction_id = NULL WHERE mapped_transaction_id = ?').run(id);
  db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
  return { ok: true };
}

function listTransactions(userId, opts = {}) {
  const where = ['t.user_id = ?'];
  const args = [userId];
  if (opts.kind && ['expense', 'income'].includes(opts.kind)) { where.push('t.kind = ?'); args.push(opts.kind); }
  if (opts.dateFrom) { where.push('t.spent_at >= ?'); args.push(opts.dateFrom); }
  if (opts.dateTo) { where.push('t.spent_at <= ?'); args.push(opts.dateTo); }
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 1000);
  args.push(limit);
  return db.prepare(`SELECT t.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE ${where.join(' AND ')} ORDER BY spent_at DESC, id DESC LIMIT ?`).all(...args);
}

function normalizeDate(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') {
    // Excel serial date (1900 system)
    const utc = Math.round((value - 25569) * 86400 * 1000);
    const d = new Date(utc);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  const s = String(value).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${p2(m[2])}-${p2(m[3])}`;
  m = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})/);
  if (m) return `${m[3]}-${p2(m[2])}-${p2(m[1])}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}
function p2(n) { return String(n).padStart(2, '0'); }

function getSummary(userId) {
  const totals = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN kind='expense' THEN amount ELSE 0 END),0) AS expense,
      COALESCE(SUM(CASE WHEN kind='income' THEN amount ELSE 0 END),0) AS income,
      COUNT(*) AS count
    FROM transactions WHERE user_id = ?`).get(userId);
  const month = new Date().toISOString().slice(0, 7);
  const monthTotals = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN kind='expense' THEN amount ELSE 0 END),0) AS expense,
      COALESCE(SUM(CASE WHEN kind='income' THEN amount ELSE 0 END),0) AS income
    FROM transactions WHERE user_id = ? AND substr(spent_at,1,7) = ?`).get(userId, month);
  const byCategory = db.prepare(`SELECT c.name, c.icon, c.color, c.kind, SUM(t.amount) AS total
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.user_id = ? GROUP BY c.id ORDER BY total DESC`).all(userId);
  const byMonth = db.prepare(`SELECT substr(spent_at,1,7) AS month,
      SUM(CASE WHEN kind='expense' THEN amount ELSE 0 END) AS expense,
      SUM(CASE WHEN kind='income' THEN amount ELSE 0 END) AS income
    FROM transactions WHERE user_id = ? GROUP BY month ORDER BY month DESC LIMIT 12`).all(userId).reverse();
  const bank = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN kind='expense' THEN amount ELSE 0 END),0) AS expense,
      COALESCE(SUM(CASE WHEN kind='income' THEN amount ELSE 0 END),0) AS income,
      COUNT(*) AS count,
      SUM(CASE WHEN mapped_transaction_id IS NOT NULL THEN 1 ELSE 0 END) AS mapped
    FROM bank_transactions WHERE user_id = ?`).get(userId);
  const portfolio = getPortfolio(userId);
  const operationalBalance = totals.income - totals.expense;
  return {
    total: { ...totals, balance: operationalBalance },
    month: { ...monthTotals, month, balance: monthTotals.income - monthTotals.expense },
    bank,
    byCategory,
    byMonth,
    portfolio,
    grandBalance: operationalBalance + portfolio.totalRub,
  };
}

function createStatement(userId, { fileName, rowsCount, totalAmount, periodFrom, periodTo, mapping }) {
  const info = db.prepare(`INSERT INTO bank_statements (user_id, file_name, rows_count, total_amount, period_from, period_to, mapping_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(userId, String(fileName || 'выписка').slice(0, 200), Number(rowsCount) || 0, Number(totalAmount) || 0,
      periodFrom || null, periodTo || null, JSON.stringify(mapping || {}));
  return Number(info.lastInsertRowid);
}

function addBankTransactions(userId, statementId, rows) {
  const insert = db.prepare(`INSERT INTO bank_transactions (user_id, statement_id, spent_at, description, amount, kind, category_id, raw_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const guess = db.prepare(`SELECT id FROM categories WHERE user_id = ? AND kind = ? AND name = ?`);
  const all = db.prepare('SELECT COUNT(*) AS n FROM bank_transactions WHERE statement_id = ?');
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const cat = r.category ? guess.get(userId, r.kind, r.category) : null;
      insert.run(userId, statementId, r.spent_at || null, String(r.description || '').slice(0, 300),
        Math.abs(Number(r.amount) || 0), r.kind, cat ? cat.id : null, JSON.stringify(r.raw || {}));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return all.get(statementId).n;
}

function listStatements(userId) {
  return db.prepare('SELECT * FROM bank_statements WHERE user_id = ? ORDER BY id DESC').all(userId);
}

function listBankTransactions(userId, opts = {}) {
  const limit = Math.min(Math.max(Number(opts.limit) || 300, 1), 2000);
  return db.prepare(`SELECT b.*, c.name AS category_name, c.icon AS category_icon, s.file_name AS statement_name
    FROM bank_transactions b
    LEFT JOIN categories c ON c.id = b.category_id
    LEFT JOIN bank_statements s ON s.id = b.statement_id
    WHERE b.user_id = ? ORDER BY b.spent_at DESC, b.id DESC LIMIT ?`).all(userId, limit);
}

function deleteStatement(userId, id) {
  const st = db.prepare('SELECT id FROM bank_statements WHERE id = ? AND user_id = ?').get(id, userId);
  if (!st) throw new Error('Выписка не найдена');
  db.prepare('DELETE FROM bank_statements WHERE id = ?').run(id);
  return { ok: true };
}

function linkBankTransaction(userId, bankId, categoryId) {
  const row = db.prepare('SELECT * FROM bank_transactions WHERE id = ? AND user_id = ?').get(bankId, userId);
  if (!row) throw new Error('Операция выписки не найдена');
  if (row.mapped_transaction_id) throw new Error('Уже внесено в расходы');
  const tx = addTransaction(userId, {
    kind: row.kind,
    amount: row.amount,
    category_id: categoryId || row.category_id,
    description: row.description,
    account: 'Банк',
    spent_at: row.spent_at,
    source: 'bank',
  });
  db.prepare('UPDATE bank_transactions SET mapped_transaction_id = ?, category_id = ? WHERE id = ?')
    .run(tx.id, tx.category_id, row.id);
  return tx;
}

function unlinkBankTransaction(userId, bankId) {
  const row = db.prepare('SELECT * FROM bank_transactions WHERE id = ? AND user_id = ?').get(bankId, userId);
  if (!row || !row.mapped_transaction_id) return { ok: true };
  db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(row.mapped_transaction_id, userId);
  db.prepare('UPDATE bank_transactions SET mapped_transaction_id = NULL WHERE id = ?').run(row.id);
  return { ok: true };
}

function exportRows(userId) {
  return db.prepare(`SELECT t.spent_at, t.kind, t.amount, COALESCE(c.name,'') AS category, t.description, t.account, t.source
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.user_id = ? ORDER BY t.spent_at DESC, t.id DESC`).all(userId);
}

module.exports = {
  db,
  ensureUser,
  listCategories,
  createCategory,
  deleteCategory,
  addTransaction,
  deleteTransaction,
  listTransactions,
  getSummary,
  createStatement,
  addBankTransactions,
  listStatements,
  listBankTransactions,
  deleteStatement,
  linkBankTransaction,
  unlinkBankTransaction,
  exportRows,
  normalizeDate,
  listCurrencies,
  createCurrency,
  updateCurrency,
  deleteCurrency,
  listAssets,
  addAsset,
  updateAsset,
  deleteAsset,
  listSavings,
  addSaving,
  updateSaving,
  deleteSaving,
  getPortfolio,
};
