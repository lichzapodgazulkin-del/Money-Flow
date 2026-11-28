'use strict';

const XLSX = require('xlsx');
const { normalizeDate } = require('./db');

const ALIASES = {
  date: [
    'дата', 'дата операции', 'дата списания', 'дата зачисления', 'дата conducting',
    'дата обработки', 'дата транзакции', 'date', 'datetime', 'posted', 'posting date',
    'operation date', 'transaction date', 'время', 'период',
  ],
  description: [
    'описание', 'название операции', 'наименование операции', 'наименование', 'операция',
    'контрагент', 'получатель', 'плательщик', 'мерчант', 'назначение платежа', 'комментарий',
    'примечание', 'описание операции', 'детали', 'description', 'merchant', 'details',
    'narrative', 'summary', 'memo', 'reference', 'paid to', 'beneficiary',
  ],
  amount: [
    'сумма', 'сумма операции', 'сумма списания', 'сумма зачисления', 'сумма платежа',
    'стоимость', 'рублей', 'amount', 'value', 'sum', 'total', 'rub', 'currency', ' Bacter',
  ],
  kind: [
    'тип', 'тип операции', 'вид операции', 'приход расход', 'приход/расход', 'направление',
    'дебет кредит', 'debet credit', 'kind', 'direction', 'type', 'status', 'category type',
  ],
  category: [
    'категория', 'группа', 'класс', 'категория операции', 'category', 'group', 'mcc',
  ],
};

const CATEGORY_KEYWORDS = [
  ['Продукты', ['пятёрочка', 'пятерочка', 'магнит', 'перекрёсток', 'лента', 'ашан', 'metro', 'spar', 'продукт', 'супермаркет', 'гипермаркет', 'grocer', 'market', ' Tesco', ' fixed', 'карточка', 'магазин продуктов']],
  ['Кафе и рестораны', ['кафе', 'ресторан', 'кофе', 'starbucks', 'макдоналдс', 'kfc', 'доставка еды', 'delivery', 'пицца', 'sushi', 'суши', 'бар', 'пекарн', 'food', 'coffee', 'рестораны']],
  ['Транспорт', ['такси', 'uber', 'яндекс', 'метро', 'автобус', 'троллейбус', 'трамвай', 'ж/д', 'аэро', 'авиа', 'топливо', 'заправка', 'парковка', 'fuel', 'transport', ' subway', 'билет']],
  ['Дом', ['аренд', 'кварт', 'жкх', 'электричеств', 'водоснабж', 'газоснабж', 'коммунал', 'дом', 'ремонт', 'мебель', 'irobot']],
  ['Здоровье', ['аптек', 'больниц', 'врач', 'медиц', 'клиник', 'стоматолог', 'health', 'pharmacy', 'витамин']],
  ['Развлечения', ['кино', 'театр', 'концерт', 'netflix', 'spotify', 'музей', 'выставк', 'игр', 'кинотеатр', 'podcast']],
  ['Покупки', ['ozon', 'wildberries', 'амазон', 'маркетплейс', 'одежд', 'обувь', 'электроник', 'магазин', 'shop', 'а-li', ' unint', ' AliExpress']],
  ['Связь и интернет', ['мтс', 'билайн', 'megafon', 'мегафон', 'теле2', 'beeline', 'интернет', 'связь', 'sim', 'mts', 'afa', 'мобильн']],
  ['Образование', ['курс', 'школ', 'универ', 'книг', 'обуч', 'udemy', 'course', 'студент', 'репетитор']],
  ['Зарплата', ['зарплат', 'salary', 'payroll', 'оклад', 'аванс']],
  ['Фриланс', ['фриланс', 'freelance', 'гонорар', 'оплата за работу', 'проект']],
  ['Подарки', ['подарок', 'перевод от', 'gift', 'благодарност']],
];

function norm(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s_\-–—.,:;/\\()[\]{}"'`]/g, '')
    .trim();
}

function aliasScore(cell, aliases) {
  const value = norm(cell);
  if (!value) return 0;
  let best = 0;
  for (const alias of aliases) {
    const a = norm(alias);
    if (!a) continue;
    if (value === a) best = Math.max(best, 3);
    else if (value.includes(a) || a.includes(value)) best = Math.max(best, value.length > 2 ? 1 : 0);
  }
  return best;
}

function detectHeader(rows) {
  let bestIndex = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    let score = 0;
    for (const cell of rows[i]) {
      for (const aliases of Object.values(ALIASES)) score += aliasScore(cell, aliases);
    }
    if (score > bestScore) { bestScore = score; bestIndex = i; }
  }
  return { index: bestScore >= 2 ? bestIndex : 0, confident: bestScore >= 2 };
}

function detectMapping(headers) {
  const used = new Set();
  const mapping = {};
  for (const [field, aliases] of Object.entries(ALIASES)) {
    let best = { index: null, score: 0 };
    headers.forEach((label, index) => {
      if (used.has(index)) return;
      const score = aliasScore(label, aliases);
      if (score > best.score) best = { index, score };
    });
    if (best.index !== null && best.score >= 1) {
      mapping[field] = best.index;
      if (field !== 'kind' && field !== 'category') used.add(best.index);
    }
  }
  if (mapping.amount === undefined && mapping.date !== undefined) {
    // last numeric-looking column fallback
    mapping.amount = headers.length - 1;
  }
  mapping.kindMode = 'auto';
  return mapping;
}

function parseAmount(raw) {
  if (typeof raw === 'number') return raw;
  let s = String(raw ?? '').replace(/\u00a0|\u202f|\s/g, '').replace(/[₽€$¥£]/g, '').trim();
  if (!s) return 0;
  const negative = /^\(.*\)$/.test(s) || s.includes('-');
  s = s.replace(/[()+\-]/g, '');
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if ((s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, '');
  }
  const value = Number(s);
  if (!Number.isFinite(value)) return 0;
  return negative ? -Math.abs(value) : value;
}

function parseKind(raw) {
  const s = norm(raw);
  if (!s) return null;
  const expense = ['списан', 'расход', 'покупк', 'платеж', 'платёж', 'перевод', 'debit', 'expense', 'payment', 'purchase', 'withdraw', 'charge'];
  const income = ['зачислен', 'поступлен', 'приход', 'возврат', 'доход', 'income', 'credit', 'refund', 'deposit', 'topup', 'salary'];
  if (income.some((k) => s.includes(k))) return 'income';
  if (expense.some((k) => s.includes(k))) return 'expense';
  return null;
}

function guessCategory(description, fallback) {
  const s = norm(description);
  if (!s) return null;
  for (const [name, words] of CATEGORY_KEYWORDS) {
    if (words.some((w) => s.includes(norm(w)))) return name;
  }
  return fallback || null;
}

function readWorkbook(buffer) {
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;      // .xlsx
  const isOle = buffer[0] === 0xd0 && buffer[1] === 0xcf;      // .xls
  if (isZip || isOle) return XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: true });
  // CSV/Text: decode as UTF-8 ourselves, otherwise SheetJS may assume CP1252
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  return XLSX.read(text, { type: 'string', cellDates: true, raw: true });
}

function extractTable(buffer, sheetName) {
  const workbook = readWorkbook(buffer);
  const name = sheetName && workbook.SheetNames.includes(sheetName) ? sheetName : workbook.SheetNames[0];
  const sheet = workbook.Sheets[name];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false, raw: true });
  if (!rows.length) throw new Error('В файле нет данных');
  const headerInfo = detectHeader(rows);
  const headers = (rows[headerInfo.index] || []).map((cell, i) => String(cell || '').trim() || `Колонка ${i + 1}`);
  const dataRows = rows.slice(headerInfo.index + 1).filter((r) => r.some((c) => c !== '' && c != null));
  return { workbook, sheetName: name, sheetNames: workbook.SheetNames, headers, dataRows, headerInfo };
}

function preview(buffer, fileName, sheetName) {
  const table = extractTable(buffer, sheetName);
  const mapping = detectMapping(table.headers);
  return {
    fileName,
    sheetNames: table.sheetNames,
    sheetName: table.sheetName,
    headers: table.headers,
    headerRow: table.headerInfo.index + 1,
    mapping,
    rowCount: table.dataRows.length,
    preview: table.dataRows.slice(0, 8).map((row) => row.map((c) => (typeof c === 'object' ? String(c) : String(c ?? '')))),
  };
}

function parseRows(buffer, mapping, sheetName) {
  const table = extractTable(buffer, sheetName);
  const m = mapping || {};
  const pick = (row, field) => (m[field] !== undefined && m[field] !== null && m[field] !== '' ? row[Number(m[field])] : '');
  const mode = m.kindMode || 'auto';
  const rows = [];
  for (const row of table.dataRows) {
    const rawAmount = pick(row, 'amount');
    const signed = parseAmount(rawAmount);
    if (!signed) continue;
    const rawKind = pick(row, 'kind');
    let kind;
    if (mode === 'expense') kind = 'expense';
    else if (mode === 'income') kind = 'income';
    else if (mode === 'sign') kind = signed < 0 ? 'expense' : 'income';
    else kind = parseKind(rawKind) || (signed < 0 ? 'expense' : 'income');
    const description = String(pick(row, 'description') ?? '').trim();
    const date = normalizeDate(pick(row, 'date'));
    const category = guessCategory(description, String(pick(row, 'category') ?? '').trim());
    rows.push({
      spent_at: date,
      description: description || 'Операция без описания',
      amount: Math.abs(signed),
      kind,
      category,
      raw: Object.fromEntries(table.headers.map((h, i) => [h, typeof row[i] === 'object' ? String(row[i]) : row[i]])),
    });
  }
  return rows;
}

module.exports = { preview, parseRows, parseAmount, detectMapping, guessCategory };
