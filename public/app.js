'use strict';

const TG = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
const state = {
  data: null,
  tab: 'home',
  kind: 'expense',
  theme: localStorage.getItem('mf-theme') || 'dark',
  animated: false,
  preview: null,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function fmt(value, digits = 2) {
  const n = Number(value) || 0;
  return new Intl.NumberFormat('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

function money(value, symbol = '₽', digits = 2) {
  return `${fmt(value, digits)} ${symbol}`;
}

function compactMoney(value, symbol = '₽') {
  const n = Number(value) || 0;
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${fmt(n / 1e9, 2)} млрд ${symbol}`;
  if (abs >= 1e6) return `${fmt(n / 1e6, 2)} млн ${symbol}`;
  if (abs >= 1e4) return `${fmt(n, 0)} ${symbol}`;
  return money(n, symbol);
}

function monthName(ym) {
  if (!ym) return '—';
  const [year, month] = ym.split('-').map(Number);
  const name = new Intl.DateTimeFormat('ru-RU', { month: 'long' }).format(new Date(year, month - 1, 1));
  return `${name} ${year}`;
}

function haptic(kind) {
  if (!TG || !TG.HapticFeedback) return;
  try {
    if (kind === 'error') TG.HapticFeedback.notificationOccurred('error');
    else if (kind === 'success') TG.HapticFeedback.notificationOccurred('success');
    else TG.HapticFeedback.impactOccurred('light');
  } catch { /* unsupported client */ }
}

let toastTimer;
function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = message;
  el.className = `toast is-visible${isError ? ' is-error' : ''}`;
  haptic(isError ? 'error' : 'success');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 3000);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (TG && TG.initData) headers['X-Telegram-Init-Data'] = TG.initData;
  if (options.headers) Object.assign(headers, options.headers);
  const response = await fetch(path, { ...options, headers });
  let data = {};
  try { data = await response.json(); } catch { /* ignore */ }
  if (!response.ok) throw new Error(data.error || `Ошибка ${response.status}`);
  return data;
}

async function mutate(path, method, body) {
  const result = await api(path, { method, body: JSON.stringify(body || {}) });
  await load();
  return result;
}

async function load() {
  state.data = await api('/api/bootstrap');
  render();
}

function openModal(html) {
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal">${html}</div>`;
  root.hidden = false;
}

function closeModal() {
  const root = $('#modalRoot');
  root.hidden = true;
  root.innerHTML = '';
}

function currencyOptions(selected = 'RUB', includeBase = true) {
  const currencies = (state.data && state.data.portfolio.currencies) || [];
  return currencies
    .filter((c) => includeBase || !c.is_base)
    .map((c) => `<option value="${escapeHtml(c.code)}"${c.code === selected ? ' selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.code)} — ${escapeHtml(c.name)}</option>`)
    .join('');
}

/* ---------- Rendering ---------- */

function animateNumber(el, target, formatter) {
  if (state.animated || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.textContent = formatter(target);
    return;
  }
  state.animated = true;
  const duration = 850;
  const start = performance.now();
  const step = (now) => {
    const progress = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    el.textContent = formatter(target * eased);
    if (progress < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderSparkline(months) {
  const values = months.map((m) => m.income - m.expense);
  const series = values.length >= 2 ? values : [0, ...values, 0];
  const width = 320, height = 56, padding = 5;
  const min = Math.min(...series), max = Math.max(...series);
  const span = max - min || 1;
  const points = series.map((v, i) => {
    const x = (i / (series.length - 1)) * width;
    const y = height - padding - ((v - min) / span) * (height - padding * 2);
    return [x, y];
  });
  const line = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  $('#sparkLine').setAttribute('d', line);
  $('#sparkArea').setAttribute('d', `${line} L${width},${height} L0,${height} Z`);
}

function renderHome(data) {
  const { summary, transactions } = data;
  const portfolio = summary.portfolio;
  animateNumber($('#grandBalance'), summary.grandBalance, (v) => money(v));
  $('#heroMonth').textContent = monthName(summary.month.month);
  $('#heroBreakdown').textContent = `Учёт ${compactMoney(summary.total.balance)} · активы ${compactMoney(portfolio.assetsRub)} · накопления ${compactMoney(portfolio.savingsRub)}`;
  $('#savingsNow').textContent = compactMoney(portfolio.savingsRub);
  $('#savingsIncome').textContent = `+${compactMoney(portfolio.projections.yearIncomeRub)}`;
  $('#statIncome').textContent = compactMoney(summary.total.income);
  $('#statExpense').textContent = compactMoney(summary.total.expense);
  $('#statAssets').textContent = compactMoney(portfolio.assetsRub);
  $('#statBank').textContent = compactMoney(summary.bank.expense);
  renderSparkline(summary.byMonth);

  const totalCurrencyValue = portfolio.byCurrency.reduce((sum, c) => sum + c.valueRub, 0) || 1;
  $('#currencyCount').textContent = `${portfolio.currencies.length} валют`;
  $('#currencyBar').innerHTML = portfolio.byCurrency.length
    ? portfolio.byCurrency.map((c) => `<span style="width:${(c.valueRub / totalCurrencyValue) * 100}%;background:${escapeHtml(c.color)}" title="${escapeHtml(c.code)}"></span>`).join('')
    : '<span style="width:100%;background:var(--surface-3)"></span>';
  $('#currencyLegend').innerHTML = portfolio.byCurrency.length
    ? portfolio.byCurrency.map((c) => `<div class="legend-item"><i class="legend-dot" style="background:${escapeHtml(c.color)}"></i>${escapeHtml(c.icon)} ${escapeHtml(c.code)} <span class="legend-value">${compactMoney(c.valueRub)} · ${fmt((c.valueRub / totalCurrencyValue) * 100, 0)}%</span></div>`).join('')
    : '<div class="empty" style="padding:8px 0">Добавьте активы или накопления, чтобы увидеть распределение</div>';

  const maxMonth = Math.max(1, ...summary.byMonth.flatMap((m) => [m.income, m.expense]));
  $('#monthChart').innerHTML = summary.byMonth.length
    ? summary.byMonth.map((m) => {
      const inc = Math.max(2, (m.income / maxMonth) * 82);
      const exp = Math.max(2, (m.expense / maxMonth) * 82);
      return `<div class="month-col"><div class="month-bars"><i class="month-bar" style="height:${inc}px;background:var(--mint)" title="Доход ${money(m.income)}"></i><i class="month-bar" style="height:${exp}px;background:var(--accent)" title="Расход ${money(m.expense)}"></i></div><span class="month-label">${escapeHtml(m.month.slice(2).replace('-', '.'))}</span></div>`;
    }).join('')
    : '<div class="empty" style="padding:20px 0">Пока нет операций</div>';

  $('#recentTx').innerHTML = transactions.length
    ? transactions.slice(0, 6).map((t) => txRow(t)).join('')
    : '<div class="empty">Добавьте первую операцию во вкладке «Операции»</div>';
}

function txRow(t) {
  const icon = t.category_icon || (t.kind === 'income' ? '↙' : '↗');
  const sign = t.kind === 'income' ? '+' : '−';
  const symbol = t.currency_symbol || '₽';
  return `<div class="tx-row">
    <div class="tx-icon">${escapeHtml(icon)}</div>
    <div class="tx-info">
      <div class="tx-title">${escapeHtml(t.description || t.category_name || 'Операция')}</div>
      <div class="tx-meta">${escapeHtml(t.category_name || 'Без категории')} · ${escapeHtml(t.spent_at || 'без даты')}${t.account ? ` · ${escapeHtml(t.account)}` : ''}</div>
    </div>
    <div class="tx-amount ${t.kind}">${sign}${money(t.amount, symbol)}</div>
  </div>`;
}

function renderOperations(data) {
  const select = $('#txCategory');
  const previous = select.value;
  const categories = data.categories.filter((c) => c.kind === state.kind);
  select.innerHTML = categories.map((c) => `<option value="${c.id}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`).join('');
  if (previous && categories.some((c) => String(c.id) === previous)) select.value = previous;

  const filter = $('#txFilter').value;
  const list = data.transactions.filter((t) => filter === 'all' || t.kind === filter);
  $('#txList').innerHTML = list.length
    ? list.map((t) => `<div class="tx-row">
        <div class="tx-icon">${escapeHtml(t.category_icon || (t.kind === 'income' ? '↙' : '↗'))}</div>
        <div class="tx-info">
          <div class="tx-title">${escapeHtml(t.description || t.category_name || 'Операция')}</div>
          <div class="tx-meta">${escapeHtml(t.category_name || 'Без категории')} · ${escapeHtml(t.spent_at)} · ${escapeHtml(t.account)}</div>
        </div>
        <div class="tx-amount ${t.kind}">${t.kind === 'income' ? '+' : '−'}${money(t.amount)}</div>
        <div class="tx-actions"><button class="mini-btn" type="button" data-action="delete-tx" data-id="${t.id}" title="Удалить">×</button></div>
      </div>`).join('')
    : '<div class="empty">Операций пока нет</div>';

  $('#categoryList').innerHTML = data.categories.length
    ? data.categories.map((c) => `<span class="chip"><i>${escapeHtml(c.icon)}</i>${escapeHtml(c.name)}<button type="button" data-action="delete-category" data-id="${c.id}" title="Удалить">×</button></span>`).join('')
    : '<div class="empty">Категорий пока нет</div>';
}

function renderBank(data) {
  const bank = data.summary.bank;
  $('#bankTotal').textContent = `${bank.count} операций · расходы ${money(bank.expense)} · доходы ${money(bank.income)} · внесено в учёт ${bank.mapped || 0}`;
  $('#statementList').innerHTML = data.statements.length
    ? data.statements.map((s) => `<div class="statement-row">
        <div class="name">▤ ${escapeHtml(s.file_name)}</div>
        <div class="meta">${s.rows_count} строк · ${s.period_from || '—'} … ${s.period_to || '—'}</div>
        <button class="mini-btn" type="button" data-action="delete-statement" data-id="${s.id}">×</button>
      </div>`).join('')
    : '<div class="empty">Выписки ещё не загружены</div>';

  const filter = $('#bankFilter').value;
  const list = data.bankTransactions.filter((b) => filter === 'all' || !b.mapped_transaction_id);
  $('#bankList').innerHTML = list.length
    ? list.map((b) => `<div class="tx-row">
        <div class="tx-icon">${escapeHtml(b.category_icon || '▤')}</div>
        <div class="tx-info">
          <div class="tx-title">${escapeHtml(b.description)}</div>
          <div class="tx-meta">${escapeHtml(b.spent_at || 'без даты')} · ${escapeHtml(b.statement_name || '')}${b.category_name ? ` · ${escapeHtml(b.category_name)}` : ''}</div>
        </div>
        <div class="tx-amount ${b.kind}">${b.kind === 'income' ? '+' : '−'}${money(b.amount)}</div>
        <div class="tx-actions">${b.mapped_transaction_id
          ? `<button class="mini-btn" type="button" data-action="unlink-bank" data-id="${b.id}">Убрать</button>`
          : `<button class="mini-btn" type="button" data-action="link-bank" data-id="${b.id}">Внести</button>`}</div>
      </div>`).join('')
    : '<div class="empty">Не внесённых операций нет</div>';
}

function renderAssets(data) {
  const portfolio = data.portfolio;
  $('#currencyList').innerHTML = portfolio.currencies.map((c) => `<div class="currency-row">
    <div class="currency-icon">${escapeHtml(c.icon)}</div>
    <div><div class="currency-name">${escapeHtml(c.name || c.code)}</div><div class="currency-code">${escapeHtml(c.code)}${c.is_base ? ' · база' : ''}</div></div>
    ${c.is_base
      ? '<div class="tx-meta" style="text-align:right">1,00</div><div></div>'
      : `<input class="rate-input" type="number" step="any" min="0.000001" value="${c.rate}" data-rate="${escapeHtml(c.code)}" aria-label="Курс ${escapeHtml(c.code)}"><button class="mini-btn" type="button" data-action="save-rate" data-code="${escapeHtml(c.code)}">OK</button>`}
  </div>`).join('');

  $('#assetCurrency').innerHTML = currencyOptions('RUB');
  $('#savingCurrency').innerHTML = currencyOptions('RUB');

  $('#assetsTotal').textContent = money(portfolio.assetsRub);
  $('#assetList').innerHTML = portfolio.assets.length
    ? portfolio.assets.map((a) => `<div class="tx-row">
        <div class="tx-icon">${escapeHtml(a.currency_icon)}</div>
        <div class="tx-info">
          <div class="tx-title">${escapeHtml(a.note || a.currency_name)}</div>
          <div class="tx-meta">${escapeHtml(a.currency_code)} · ${fmt(a.amount, 4)} × ${fmt(a.rate, 2)} ₽</div>
        </div>
        <div class="tx-amount">${compactMoney(a.value_rub)}</div>
        <div class="tx-actions">
          <button class="mini-btn" type="button" data-action="edit-asset" data-id="${a.id}">✎</button>
          <button class="mini-btn" type="button" data-action="delete-asset" data-id="${a.id}">×</button>
        </div>
      </div>`).join('')
    : '<div class="empty">Добавьте наличные, валюту или монеты</div>';

  $('#savingsTotal').textContent = money(portfolio.savingsRub);
  const p = portfolio.projections;
  $('#projectionGrid').innerHTML = [
    ['Через месяц', p.monthIncomeRub],
    ['Через год', p.yearIncomeRub],
    ['Через 3 года', p.threeYearsIncomeRub],
  ].map(([label, value]) => `<div class="projection-card"><span>${label}</span><strong>+${compactMoney(value)}</strong></div>`).join('');

  $('#savingList').innerHTML = portfolio.savings.length
    ? portfolio.savings.map((s) => {
      const progress = s.goal > 0 ? Math.min(100, (s.amount / s.goal) * 100) : 0;
      return `<div class="saving-row">
        <div class="saving-top">
          <div class="tx-icon">${escapeHtml(s.currency_icon)}</div>
          <div class="info">
            <div class="saving-name">${escapeHtml(s.name)}</div>
            <div class="tx-meta">${escapeHtml(s.currency_code)} · ${fmt(s.annual_rate, 1)}% годовых</div>
          </div>
          <div class="saving-amount">${compactMoney(s.amount, s.currency_symbol)}</div>
          <div class="tx-actions">
            <button class="mini-btn" type="button" data-action="edit-saving" data-id="${s.id}">✎</button>
            <button class="mini-btn" type="button" data-action="delete-saving" data-id="${s.id}">×</button>
          </div>
        </div>
        <div class="saving-meta">
          <span>за год <b>+${compactMoney(s.year.income, s.currency_symbol)}</b></span>
          <span>за 3 года <b>+${compactMoney(s.threeYears.income, s.currency_symbol)}</b></span>
          <span>в базе ${compactMoney(s.value_rub)}</span>
        </div>
        ${s.goal > 0 ? `<div class="progress" title="${fmt(progress, 0)}% цели"><i style="width:${progress}%"></i></div>` : ''}
      </div>`;
    }).join('')
    : '<div class="empty">Накоплений пока нет. Добавьте цель с процентом годовых.</div>';
}

function render() {
  if (!state.data) return;
  renderHome(state.data);
  renderOperations(state.data);
  renderBank(state.data);
  renderAssets(state.data);
}

function setTab(name) {
  state.tab = name;
  $$('.tab').forEach((el) => el.classList.toggle('is-active', el.id === `tab-${name}`));
  $$('.nav-btn').forEach((el) => el.classList.toggle('is-active', el.dataset.tab === name));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (TG) TG.BackButton.hide();
}

/* ---------- File import ---------- */

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

async function handleFile(file) {
  if (!file) return;
  toast('Читаем выписку…');
  try {
    const base64 = await readFileAsBase64(file);
    const preview = await api('/api/bank/preview', {
      method: 'POST',
      body: JSON.stringify({ fileName: file.name, base64 }),
    });
    state.preview = { fileName: file.name, base64, preview };
    openPreviewModal(preview);
  } catch (err) {
    toast(err.message, true);
  }
}

function selectOptions(count, selected) {
  return Array.from({ length: count }, (_, i) => `<option value="${i}"${i === selected ? ' selected' : ''}>${i + 1}</option>`).join('');
}

function openPreviewModal(preview) {
  const m = preview.mapping;
  const selectField = (label, field) => `<label>${label}<select data-map="${field}"><option value="">Не использовать</option>${selectOptions(preview.headers.length, m[field] ?? '')}</select></label>`;
  const headerRow = `<tr>${preview.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr>`;
  const bodyRows = preview.preview.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('');
  openModal(`
    <h3>Сопоставление колонок</h3>
    <p>${escapeHtml(preview.fileName)} · ${preview.rowCount} строк · шапка на строке ${preview.headerRow}</p>
    <div class="mapping-grid">
      ${selectField('Дата', 'date')}
      ${selectField('Описание', 'description')}
      ${selectField('Сумма', 'amount')}
      ${selectField('Тип операции', 'kind')}
      ${selectField('Категория', 'category')}
      <label>Направление сумм<select data-map="kindMode">
        ${[['auto', 'По подписи и знаку'], ['expense', 'Все расходы'], ['income', 'Все доходы'], ['sign', 'По знаку суммы']]
          .map(([value, label]) => `<option value="${value}"${value === (m.kindMode || 'auto') ? ' selected' : ''}>${label}</option>`).join('')}
      </select></label>
      ${preview.sheetNames.length > 1 ? `<label>Лист<select data-sheet>${preview.sheetNames.map((s) => `<option${s === preview.sheetName ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('')}</select></label>` : ''}
    </div>
    <div style="overflow:auto;margin-top:14px"><table class="preview-table"><thead>${headerRow}</thead><tbody>${bodyRows}</tbody></table></div>
    <div class="modal-actions">
      <button type="button" data-action="close-modal">Отмена</button>
      <button type="button" class="primary" data-action="confirm-import">Импортировать</button>
    </div>
  `);
}

async function confirmImport() {
  if (!state.preview) return;
  const mapping = {};
  $$('[data-map]').forEach((select) => {
    const value = select.value;
    mapping[select.dataset.map] = value === '' ? '' : (select.dataset.map === 'kindMode' ? value : Number(value));
  });
  const sheetSelect = $('[data-sheet]');
  const sheetName = sheetSelect ? sheetSelect.value : state.preview.preview.sheetName;
  toast('Импортируем выписку…');
  try {
    const result = await api('/api/bank/import', {
      method: 'POST',
      body: JSON.stringify({ fileName: state.preview.fileName, base64: state.preview.base64, sheetName, mapping }),
    });
    closeModal();
    state.preview = null;
    await load();
    toast(`Внесено ${result.imported} операций из выписки`);
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---------- Modals for editing ---------- */

function openLinkModal(id) {
  const bankRow = state.data.bankTransactions.find((b) => b.id === id);
  const kind = bankRow ? bankRow.kind : 'expense';
  const categories = state.data.categories.filter((c) => c.kind === kind);
  openModal(`
    <h3>Внести в учёт</h3>
    <p>${kind === 'income' ? 'Доход' : 'Расход'} из выписки попадёт в общий учёт. Категорию можно поменять.</p>
    <label class="field"><span>Категория</span><select id="linkCategory">${categories.map((c) => `<option value="${c.id}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`).join('')}</select></label>
    <div class="modal-actions">
      <button type="button" data-action="close-modal">Отмена</button>
      <button type="button" class="primary" data-action="confirm-link" data-id="${id}">Внести</button>
    </div>
  `);
}

function openEditAssetModal(asset) {
  openModal(`
    <h3>Изменить актив</h3>
    <p>${escapeHtml(asset.currency_code)} · сейчас ${fmt(asset.amount, 4)}</p>
    <form id="editAssetForm">
      <label class="field"><span>Валюта</span><select name="currency_code">${currencyOptions(asset.currency_code)}</select></label>
      <div class="field-row" style="margin-top:10px">
        <label class="field"><span>Количество</span><input name="amount" type="number" step="any" value="${asset.amount}" required></label>
        <label class="field"><span>Заметка</span><input name="note" value="${escapeHtml(asset.note)}" maxlength="120"></label>
      </div>
      <div class="modal-actions">
        <button type="button" data-action="close-modal">Отмена</button>
        <button type="submit" class="primary">Сохранить</button>
      </div>
    </form>
  `);
  $('#editAssetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try { await mutate(`/api/assets/${asset.id}`, 'PATCH', body); closeModal(); toast('Актив обновлён'); }
    catch (err) { toast(err.message, true); }
  });
}

function openEditSavingModal(saving) {
  openModal(`
    <h3>Изменить накопление</h3>
    <p>${escapeHtml(saving.name)}</p>
    <form id="editSavingForm">
      <label class="field"><span>Название</span><input name="name" value="${escapeHtml(saving.name)}" maxlength="100" required></label>
      <div class="field-row" style="margin-top:10px">
        <label class="field"><span>Валюта</span><select name="currency_code">${currencyOptions(saving.currency_code)}</select></label>
        <label class="field"><span>Сумма</span><input name="amount" type="number" step="any" min="0" value="${saving.amount}" required></label>
      </div>
      <div class="field-row">
        <label class="field"><span>Процент годовых</span><input name="annual_rate" type="number" step="any" min="0" value="${saving.annual_rate}"></label>
        <label class="field"><span>Цель</span><input name="goal" type="number" step="any" min="0" value="${saving.goal || ''}"></label>
      </div>
      <div class="modal-actions">
        <button type="button" data-action="close-modal">Отмена</button>
        <button type="submit" class="primary">Сохранить</button>
      </div>
    </form>
  `);
  $('#editSavingForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try { await mutate(`/api/savings/${saving.id}`, 'PATCH', body); closeModal(); toast('Накопление обновлено'); }
    catch (err) { toast(err.message, true); }
  });
}

/* ---------- Events ---------- */

function bindForms() {
  $('#txForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.amount = Number(body.amount);
    body.category_id = body.category_id ? Number(body.category_id) : null;
    try {
      await mutate('/api/transactions', 'POST', body);
      e.target.reset();
      $('#txDate').value = new Date().toISOString().slice(0, 10);
      toast('Операция добавлена');
    } catch (err) { toast(err.message, true); }
  });

  $$('.kind-btn').forEach((btn) => btn.addEventListener('click', () => {
    state.kind = btn.dataset.kind;
    $('#txKind').value = state.kind;
    $$('.kind-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderOperations(state.data);
  }));

  $('#categoryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await mutate('/api/categories', 'POST', Object.fromEntries(new FormData(e.target)));
      e.target.reset();
      toast('Категория добавлена');
    } catch (err) { toast(err.message, true); }
  });

  $('#currencyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.rate = Number(body.rate);
    try {
      await mutate('/api/currencies', 'POST', body);
      e.target.reset();
      toast('Валюта добавлена');
    } catch (err) { toast(err.message, true); }
  });

  $('#assetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.amount = Number(body.amount);
    try { await mutate('/api/assets', 'POST', body); e.target.reset(); $('#assetCurrency').value = 'RUB'; toast('Актив добавлен'); }
    catch (err) { toast(err.message, true); }
  });

  $('#savingForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.amount = Number(body.amount);
    body.annual_rate = Number(body.annual_rate) || 0;
    body.goal = Number(body.goal) || 0;
    try { await mutate('/api/savings', 'POST', body); e.target.reset(); $('#savingCurrency').value = 'RUB'; toast('Накопление создано'); }
    catch (err) { toast(err.message, true); }
  });

  $('#txFilter').addEventListener('change', () => renderOperations(state.data));
  $('#bankFilter').addEventListener('change', () => renderBank(state.data));
}

function bindNavigation() {
  $$('.nav-btn').forEach((btn) => btn.addEventListener('click', () => setTab(btn.dataset.tab)));
  $('[data-action="go"]').addEventListener('click', (e) => { e.preventDefault(); setTab(e.currentTarget.dataset.tab); });
  $('#themeBtn').addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    document.body.dataset.theme = state.theme;
    localStorage.setItem('mf-theme', state.theme);
    $('#themeBtn').textContent = state.theme === 'dark' ? '☾' : '☀';
    applyChrome();
  });
  $('#helpBtn').addEventListener('click', () => openModal(`
    <h3>Как пользоваться</h3>
    <p>Операции — расходы и доходы. Банк — импорт выписки Excel/CSV: колонки определяются автоматически, операции можно перенести в учёт. Активы — валюты, монеты и их курс к рублям. Накопления — суммы с процентом годовых и расчётом дохода.</p>
    <p>Курсы валют редактируются вручную: введите значение и нажмите OK рядом со строкой.</p>
    <div class="modal-actions"><button type="button" class="primary" data-action="close-modal">Понятно</button></div>
  `));
}

function bindBankUpload() {
  const dropzone = $('#dropzone');
  const input = $('#bankFile');
  dropzone.addEventListener('click', () => input.click());
  dropzone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => handleFile(input.files[0]));
  ['dragenter', 'dragover'].forEach((event) => dropzone.addEventListener(event, (e) => {
    e.preventDefault();
    dropzone.classList.add('is-over');
  }));
  ['dragleave', 'drop'].forEach((event) => dropzone.addEventListener(event, (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-over');
  }));
  dropzone.addEventListener('drop', (e) => handleFile(e.dataTransfer.files[0]));
}

function bindActions() {
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    const id = Number(el.dataset.id);
    try {
      if (action === 'close-modal') return closeModal();
      if (action === 'confirm-import') return await confirmImport();
      if (action === 'go') return setTab(el.dataset.tab);
      if (action === 'delete-tx') { await mutate(`/api/transactions/${id}`, 'DELETE'); return toast('Операция удалена'); }
      if (action === 'delete-category') { await mutate(`/api/categories/${id}`, 'DELETE'); return toast('Категория удалена'); }
      if (action === 'delete-statement') { await mutate(`/api/bank/statements/${id}`, 'DELETE'); return toast('Выписка удалена'); }
      if (action === 'link-bank') return openLinkModal(id);
      if (action === 'confirm-link') { await mutate(`/api/bank/${id}/link`, 'POST', { categoryId: Number($('#linkCategory').value) }); closeModal(); return toast('Операция внесена в расходы'); }
      if (action === 'unlink-bank') { await mutate(`/api/bank/${id}/unlink`, 'POST'); return toast('Операция убрана из учёта'); }
      if (action === 'save-rate') {
        const code = el.dataset.code;
        const input = $(`[data-rate="${code}"]`);
        await mutate(`/api/currencies/${encodeURIComponent(code)}`, 'PATCH', { rate: Number(input.value) });
        return toast(`Курс ${code} обновлён`);
      }
      if (action === 'edit-asset') return openEditAssetModal(state.data.portfolio.assets.find((a) => a.id === id));
      if (action === 'delete-asset') { await mutate(`/api/assets/${id}`, 'DELETE'); return toast('Актив удалён'); }
      if (action === 'edit-saving') return openEditSavingModal(state.data.portfolio.savings.find((s) => s.id === id));
      if (action === 'delete-saving') { await mutate(`/api/savings/${id}`, 'DELETE'); return toast('Накопление удалено'); }
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#modalRoot').hidden) closeModal();
  });

  $('#exportBtn').addEventListener('click', () => {
    const initData = TG && TG.initData ? `?initData=${encodeURIComponent(TG.initData)}` : '';
    window.open(`/api/export.csv${initData}`, '_blank');
  });
}

function applyChrome() {
  const color = state.theme === 'dark' ? '#0d1119' : '#eef1f6';
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', color);
  if (!TG) return;
  for (const method of ['setHeaderColor', 'setBackgroundColor', 'setBottomBarColor']) {
    if (typeof TG[method] === 'function') { try { TG[method](color); } catch { /* unsupported theme key */ } }
  }
}

function initTelegram() {
  document.body.dataset.theme = state.theme;
  $('#themeBtn').textContent = state.theme === 'dark' ? '☾' : '☀';
  if (!TG) return;
  TG.ready();
  TG.expand();
  if (TG.colorScheme === 'light' && !localStorage.getItem('mf-theme')) {
    state.theme = 'light';
    document.body.dataset.theme = 'light';
    $('#themeBtn').textContent = '☀';
  }
  applyChrome();
}

async function init() {
  initTelegram();
  $('#txDate').value = new Date().toISOString().slice(0, 10);
  bindForms();
  bindNavigation();
  bindBankUpload();
  bindActions();
  try {
    await load();
  } catch (err) {
    toast(`Не удалось загрузить данные: ${err.message}`, true);
  }
}

init();
