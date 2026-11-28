'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('./config');
const store = require('./db');
const bankImport = require('./bank-import');
const { createBot, startBot, stopBot } = require('./bot');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

function sendText(res, status, text, contentType) {
  res.writeHead(status, { 'Content-Type': contentType || 'text/plain; charset=utf-8' });
  res.end(text);
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex')); }
  catch { return false; }
}

function validateInitData(initData) {
  if (!config.botToken) throw new HttpError(401, 'Токен бота не настроен');
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) throw new HttpError(401, 'Нет подписи Telegram');
  params.delete('hash');
  const checkString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(config.botToken).digest();
  const expected = crypto.createHmac('sha256', secret).update(checkString).digest('hex');
  if (!safeEqualHex(expected, hash)) throw new HttpError(401, 'Подпись Telegram недействительна');
  const authDate = Number(params.get('auth_date') || 0);
  if (authDate && Date.now() / 1000 - authDate > 86400 * 7) throw new HttpError(401, 'Данные Telegram устарели');
  let user = {};
  try { user = JSON.parse(params.get('user') || '{}'); } catch { /* ignore */ }
  if (!user.id) throw new HttpError(401, 'Пользователь не найден в initData');
  return { id: Number(user.id), username: user.username || '', firstName: user.first_name || '' };
}

function getUser(req) {
  if (config.demo && req.headers['x-demo-user']) {
    return { id: 777000, username: 'demo', firstName: 'Демо', demo: true };
  }
  const queryInitData = new URL(req.url, 'http://localhost').searchParams.get('initData') || '';
  const initData = String(req.headers['x-telegram-init-data'] || req.headers['telegram-init-data'] || queryInitData);
  if (initData) return validateInitData(initData);
  if (config.demo) return { id: 777000, username: 'demo', firstName: 'Демо', demo: true };
  throw new HttpError(401, 'Нужны данные Telegram. Откройте приложение через бота.');
}

function getDbUser(req) {
  const tg = getUser(req);
  return { tg, db: store.ensureUser(tg.id, tg.username, tg.firstName) };
}

async function readBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'Файл слишком большой');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); }
  catch { throw new HttpError(400, 'Некорректный JSON'); }
}

function decodeUpload(payload) {
  if (!payload || typeof payload.base64 !== 'string') throw new HttpError(400, 'Файл не передан');
  const clean = payload.base64.replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  const buffer = Buffer.from(clean, 'base64');
  if (!buffer.length) throw new HttpError(400, 'Пустой файл');
  if (buffer.length > config.maxUploadMb * 1024 * 1024) throw new HttpError(413, 'Файл слишком большой');
  return buffer;
}

function csvEscape(value) {
  const s = String(value ?? '');
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function handleStatic(res, pathname) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
    return sendText(res, 403, 'Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) return sendText(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method;

  if (pathname === '/api/bootstrap' && method === 'GET') {
    const { tg, db } = getDbUser(req);
    return sendJson(res, 200, {
      user: { id: tg.id, username: tg.username, firstName: tg.firstName, demo: !!tg.demo },
      categories: store.listCategories(db.id),
      transactions: store.listTransactions(db.id, { limit: 300 }),
      summary: store.getSummary(db.id),
      portfolio: store.getPortfolio(db.id),
      statements: store.listStatements(db.id),
      bankTransactions: store.listBankTransactions(db.id, { limit: 500 }),
      config: { publicUrl: config.getPublicUrl(), demo: config.demo, botUsername: config.botUsername },
    });
  }

  if (pathname === '/api/transactions' && method === 'POST') {
    const { db } = getDbUser(req);
    const body = await readBody(req, 64 * 1024);
    return sendJson(res, 200, store.addTransaction(db.id, body));
  }

  let match = pathname.match(/^\/api\/transactions\/(\d+)$/);
  if (match && method === 'DELETE') {
    const { db } = getDbUser(req);
    return sendJson(res, 200, store.deleteTransaction(db.id, Number(match[1])));
  }

  if (pathname === '/api/categories' && method === 'POST') {
    const { db } = getDbUser(req);
    const body = await readBody(req, 16 * 1024);
    return sendJson(res, 200, store.createCategory(db.id, body));
  }

  match = pathname.match(/^\/api\/categories\/(\d+)$/);
  if (match && method === 'DELETE') {
    const { db } = getDbUser(req);
    return sendJson(res, 200, store.deleteCategory(db.id, Number(match[1])));
  }

  if (pathname === '/api/currencies' && method === 'GET') {
    const { db } = getDbUser(req);
    return sendJson(res, 200, store.listCurrencies(db.id));
  }

  if (pathname === '/api/currencies' && method === 'POST') {
    const { db } = getDbUser(req);
    const body = await readBody(req, 16 * 1024);
    return sendJson(res, 200, store.createCurrency(db.id, body));
  }

  match = pathname.match(/^\/api\/currencies\/([^/]+)$/);
  if (match && (method === 'PATCH' || method === 'PUT')) {
    const { db } = getDbUser(req);
    const body = await readBody(req, 16 * 1024);
    return sendJson(res, 200, store.updateCurrency(db.id, decodeURIComponent(match[1]).toUpperCase(), body));
  }
  if (match && method === 'DELETE') {
    const { db } = getDbUser(req);
    return sendJson(res, 200, store.deleteCurrency(db.id, decodeURIComponent(match[1]).toUpperCase()));
  }

  const portfolioResponse = (db) => ({
    portfolio: store.getPortfolio(db.id),
    summary: store.getSummary(db.id),
  });

  if (pathname === '/api/assets' && method === 'GET') {
    const { db } = getDbUser(req);
    return sendJson(res, 200, store.listAssets(db.id));
  }
  if (pathname === '/api/assets' && method === 'POST') {
    const { db } = getDbUser(req);
    const body = await readBody(req, 16 * 1024);
    return sendJson(res, 200, { ...store.addAsset(db.id, body), ...portfolioResponse(db) });
  }
  match = pathname.match(/^\/api\/assets\/(\d+)$/);
  if (match && (method === 'PATCH' || method === 'PUT')) {
    const { db } = getDbUser(req);
    const body = await readBody(req, 16 * 1024);
    return sendJson(res, 200, { ...store.updateAsset(db.id, Number(match[1]), body), ...portfolioResponse(db) });
  }
  if (match && method === 'DELETE') {
    const { db } = getDbUser(req);
    store.deleteAsset(db.id, Number(match[1]));
    return sendJson(res, 200, portfolioResponse(db));
  }

  if (pathname === '/api/savings' && method === 'GET') {
    const { db } = getDbUser(req);
    return sendJson(res, 200, store.listSavings(db.id));
  }
  if (pathname === '/api/savings' && method === 'POST') {
    const { db } = getDbUser(req);
    const body = await readBody(req, 16 * 1024);
    return sendJson(res, 200, { ...store.addSaving(db.id, body), ...portfolioResponse(db) });
  }
  match = pathname.match(/^\/api\/savings\/(\d+)$/);
  if (match && (method === 'PATCH' || method === 'PUT')) {
    const { db } = getDbUser(req);
    const body = await readBody(req, 16 * 1024);
    return sendJson(res, 200, { ...store.updateSaving(db.id, Number(match[1]), body), ...portfolioResponse(db) });
  }
  if (match && method === 'DELETE') {
    const { db } = getDbUser(req);
    store.deleteSaving(db.id, Number(match[1]));
    return sendJson(res, 200, portfolioResponse(db));
  }

  if (pathname === '/api/portfolio' && method === 'GET') {
    const { db } = getDbUser(req);
    return sendJson(res, 200, portfolioResponse(db));
  }

  if (pathname === '/api/bank/preview' && method === 'POST') {
    const { db } = getDbUser(req);
    const body = await readBody(req, config.maxUploadMb * 1024 * 1024 * 2);
    const buffer = decodeUpload(body);
    const result = bankImport.preview(buffer, String(body.fileName || 'выписка'), body.sheetName);
    store.ensureUser(db.id);
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/bank/import' && method === 'POST') {
    const { db } = getDbUser(req);
    const body = await readBody(req, config.maxUploadMb * 1024 * 1024 * 2);
    const buffer = decodeUpload(body);
    const rows = bankImport.parseRows(buffer, body.mapping, body.sheetName);
    if (!rows.length) throw new HttpError(400, 'В файле не найдено операций. Проверьте сопоставление колонок.');
    const dates = rows.map((r) => r.spent_at).filter(Boolean).sort();
    const statementId = store.createStatement(db.id, {
      fileName: String(body.fileName || 'выписка'),
      rowsCount: rows.length,
      totalAmount: rows.reduce((sum, r) => sum + r.amount, 0),
      periodFrom: dates[0] || null,
      periodTo: dates[dates.length - 1] || null,
      mapping: body.mapping,
    });
    store.addBankTransactions(db.id, statementId, rows);
    return sendJson(res, 200, {
      ok: true,
      statementId,
      imported: rows.length,
      summary: store.getSummary(db.id),
      statements: store.listStatements(db.id),
      bankTransactions: store.listBankTransactions(db.id, { limit: 500 }),
    });
  }

  match = pathname.match(/^\/api\/bank\/statements\/(\d+)$/);
  if (match && method === 'DELETE') {
    const { db } = getDbUser(req);
    store.deleteStatement(db.id, Number(match[1]));
    return sendJson(res, 200, { ok: true, summary: store.getSummary(db.id), statements: store.listStatements(db.id), bankTransactions: store.listBankTransactions(db.id, { limit: 500 }) });
  }

  match = pathname.match(/^\/api\/bank\/(\d+)\/(link|unlink)$/);
  if (match && method === 'POST') {
    const { db } = getDbUser(req);
    const body = await readBody(req, 16 * 1024);
    const result = match[2] === 'link'
      ? store.linkBankTransaction(db.id, Number(match[1]), body.categoryId)
      : store.unlinkBankTransaction(db.id, Number(match[1]));
    return sendJson(res, 200, { ...result, summary: store.getSummary(db.id), transactions: store.listTransactions(db.id, { limit: 300 }), bankTransactions: store.listBankTransactions(db.id, { limit: 500 }) });
  }

  if (pathname === '/api/export.csv' && method === 'GET') {
    const { db } = getDbUser(req);
    const rows = store.exportRows(db.id);
    const lines = ['Дата;Тип;Сумма;Категория;Описание;Счёт;Источник'];
    for (const r of rows) lines.push([r.spent_at, r.kind === 'expense' ? 'Расход' : 'Доход', r.amount, r.category, r.description, r.account, r.source].map(csvEscape).join(';'));
    const body = '\uFEFF' + lines.join('\r\n');
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="money-flow.csv"' });
    return res.end(body);
  }

  throw new HttpError(404, 'Метод не найден');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Метод не поддерживается');
    return handleStatic(res, url.pathname);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error('Ошибка сервера:', err);
    if (!res.headersSent) sendJson(res, status, { error: err.message || 'Внутренняя ошибка' });
    else res.end();
  }
});

let tunnel = null;

async function ensureTunnel() {
  if (config.getPublicUrl()) {
    console.log(`🌐 Публичный URL: ${config.getPublicUrl()}`);
    return;
  }
  if (!config.tunnel) {
    console.log('⚠️  Туннель выключен. Для работы из Telegram задайте PUBLIC_URL в .env.');
    return;
  }
  try {
    const localtunnel = require('localtunnel');
    tunnel = await localtunnel({ port: config.port, subdomain: config.tunnelSubdomain });
    config.setPublicUrl(tunnel.url);
    console.log(`🌐 Публичный URL (localtunnel): ${tunnel.url}`);
    tunnel.on('close', () => console.log('Туннель закрыт'));
  } catch (err) {
    console.warn('⚠️  Не удалось поднять туннель:', err.message);
    console.warn('   Задайте PUBLIC_URL вручную или отключите TUNNEL.');
  }
}

server.listen(config.port, config.host, async () => {
  console.log('─'.repeat(52));
  console.log('💸 Money Flow запущен');
  console.log(`   Локально:    http://localhost:${config.port}`);
  await ensureTunnel();
  createBot();
  await startBot();
  console.log('   Остановка:   Ctrl+C или закройте окно .bat');
  console.log('─'.repeat(52));
});

async function shutdown(signal) {
  console.log(`\nОстановка Money Flow (${signal})...`);
  await stopBot();
  if (tunnel) { try { tunnel.close(); } catch { /* ignore */ } }
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 2500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
