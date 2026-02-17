(() => {
  const STORAGE_KEY = 'TUINLOG_V2_STATE';
  const APP = document.getElementById('app');

  const ROOT_BY_TAB = { werk: 'WorkRoot', geld: 'GeldRoot', meer: 'MeerRoot' };

  const tabStacks = {
    werk: [{ screen: 'WorkRoot' }],
    geld: [{ screen: 'GeldRoot' }],
    meer: [{ screen: 'MeerRoot' }]
  };

  const now = () => Date.now();
  const uid = (p = 'id') => `${p}_${Math.random().toString(36).slice(2, 8)}${now().toString(36).slice(-4)}`;

  const defaultState = () => ({
    schemaVersion: 1,
    ui: {
      tab: 'werk',
      navStack: [{ screen: 'WorkRoot' }],
      activeSheet: null,
      editMode: false
    },
    settings: { hourlyRate: 38, vatPercent: 21, currency: 'EUR' },
    customers: [],
    products: [],
    workLogs: [],
    settlements: [],
    filters: { period: '30d', status: 'alles', sort: 'desc' },
    draft: { selectedCustomerId: null, settlementCustomerId: null, selectedLogIds: [], err: '' }
  });

  let state = loadState();
  let raf = null;

  function loadState() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    try {
      const parsed = JSON.parse(raw);
      if (parsed.schemaVersion !== 1) return defaultState();
      return { ...defaultState(), ...parsed, ui: { ...defaultState().ui, ...parsed.ui } };
    } catch {
      return defaultState();
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function setState(updater) {
    state = typeof updater === 'function' ? updater(state) : { ...state, ...updater };
    saveState();
    render();
  }

  function activeStack() {
    return state.ui.navStack;
  }

  function currentScreen() {
    const stack = activeStack();
    return stack[stack.length - 1];
  }

  function setTab(tab) {
    tabStacks[tab] = [{ screen: ROOT_BY_TAB[tab] }];
    setState((s) => ({ ...s, ui: { ...s.ui, tab, navStack: tabStacks[tab], editMode: false } }));
  }

  function push(screen, params = {}) {
    const next = [...activeStack(), { screen, params }];
    tabStacks[state.ui.tab] = next;
    setState((s) => ({ ...s, ui: { ...s.ui, navStack: next, editMode: false } }));
  }

  function pop() {
    const stack = activeStack();
    if (stack.length <= 1) return;
    const next = stack.slice(0, -1);
    tabStacks[state.ui.tab] = next;
    setState((s) => ({ ...s, ui: { ...s.ui, navStack: next, editMode: false } }));
  }

  function getCustomer(id) { return state.customers.find((c) => c.id === id); }
  function getProduct(id) { return state.products.find((p) => p.id === id); }
  function getSettlement(id) { return state.settlements.find((s) => s.id === id); }
  function getLog(id) { return state.workLogs.find((l) => l.id === id); }

  function activeLog() {
    return state.workLogs.find((l) => l.segments.some((seg) => seg.end === null));
  }

  function logMinutes(log, includeLive = true) {
    return log.segments.reduce((sum, seg) => {
      const end = seg.end === null ? (includeLive ? now() : seg.start) : seg.end;
      return sum + Math.floor((Math.max(end - seg.start, 0)) / 60000);
    }, 0);
  }

  function formatDuration(minutes) {
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h}:${String(m).padStart(2, '0')}`;
  }

  function fmtDate(d) {
    return new Date(d).toLocaleDateString('nl-NL');
  }

  function fmtTime(ts) {
    return new Date(ts).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  }

  function fmtMoney(n) {
    return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: state.settings.currency }).format(Number(n || 0));
  }

  function round2(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }

  function computeLogItemsEx(log) {
    return log.items.reduce((sum, it) => sum + (Number(it.qty) * Number(it.unitPrice)), 0);
  }

  function settlementTotalsPreview(settlement) {
    const logs = settlement.logIds.map(getLog).filter(Boolean);
    const minutes = logs.reduce((s, l) => s + logMinutes(l), 0);
    const laborEx = (minutes / 60) * state.settings.hourlyRate;
    const laborVat = laborEx * (state.settings.vatPercent / 100);
    const itemsEx = logs.reduce((s, l) => s + computeLogItemsEx(l), 0);
    const itemsVat = itemsEx * (state.settings.vatPercent / 100);
    return {
      labor: { minutes, ex: laborEx, vat: laborVat, inc: laborEx + laborVat },
      items: { ex: itemsEx, vat: itemsVat, inc: itemsEx + itemsVat },
      totalInc: laborEx + laborVat + itemsEx + itemsVat
    };
  }

  function settlementRowStatus(settlement) {
    if (!settlement) return 'neutral';
    if (settlement.status === 'paid') return 'paid';
    return 'open';
  }

  function logStatusClass(log) {
    const s = log.settlementId ? getSettlement(log.settlementId) : null;
    const st = settlementRowStatus(s);
    return st === 'paid' ? 'status-paid' : st === 'open' ? 'status-open' : '';
  }

  function startTimer(customerId) {
    if (!customerId) return;
    const running = activeLog();
    if (running) return;
    const t = now();
    const d = new Date(t).toISOString().slice(0, 10);
    const log = { id: uid('log'), customerId, date: d, startedAt: t, segments: [{ start: t, end: null }], note: '', items: [], settlementId: null, createdAt: t, updatedAt: t };
    setState((s) => ({ ...s, workLogs: [log, ...s.workLogs], draft: { ...s.draft, selectedCustomerId: customerId } }));
    tick();
  }

  function pauseTimer() {
    const running = activeLog();
    if (!running) return;
    const t = now();
    const segments = running.segments.map((seg, i, arr) => (i === arr.length - 1 && seg.end === null ? { ...seg, end: t } : seg));
    updateLog(running.id, { segments, updatedAt: t });
  }

  function resumeTimer() {
    const latest = state.workLogs.find((l) => l.customerId === state.draft.selectedCustomerId);
    if (!latest) return;
    const hasOpen = latest.segments.some((s) => s.end === null);
    if (hasOpen) return;
    const t = now();
    updateLog(latest.id, { segments: [...latest.segments, { start: t, end: null }], updatedAt: t });
    tick();
  }

  function stopTimer() {
    pauseTimer();
  }

  function updateLog(id, patch) {
    setState((s) => ({ ...s, workLogs: s.workLogs.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  }

  function createCustomer(name) {
    if (!name.trim()) return;
    const t = now();
    const c = { id: uid('cus'), name: name.trim(), note: '', createdAt: t };
    setState((s) => ({ ...s, customers: [c, ...s.customers], draft: { ...s.draft, selectedCustomerId: c.id } }));
  }

  function createProduct(name, unitPrice) {
    if (!name.trim()) return;
    const t = now();
    const p = { id: uid('pro'), name: name.trim(), unitPrice: Number(unitPrice || 0), createdAt: t };
    setState((s) => ({ ...s, products: [p, ...s.products] }));
  }

  function addItemToLog(logId, productId, qty) {
    const product = getProduct(productId);
    const log = getLog(logId);
    if (!product || !log) return;
    const item = { productId, qty: Number(qty || 1), unitPrice: Number(product.unitPrice) };
    updateLog(logId, { items: [...log.items, item], updatedAt: now() });
  }

  function createSettlement(customerId, logIds) {
    const t = now();
    const s = {
      id: uid('set'),
      customerId,
      logIds,
      status: 'open',
      calculatedAt: null,
      labor: { minutes: 0, ex: 0, vat: 0, inc: 0 },
      items: { ex: 0, vat: 0, inc: 0 },
      payment: { cashInc: 0, invoiceInc: 0 },
      paid: { cash: false, invoice: false },
      createdAt: t,
      updatedAt: t
    };
    setState((st) => ({
      ...st,
      settlements: [s, ...st.settlements],
      workLogs: st.workLogs.map((l) => (logIds.includes(l.id) ? { ...l, settlementId: s.id, updatedAt: t } : l)),
      draft: { ...st.draft, settlementCustomerId: customerId, selectedLogIds: [] }
    }));
    push('SettlementDetail', { id: s.id });
  }

  function calculateSettlement(id) {
    const s = getSettlement(id);
    if (!s) return;
    const preview = settlementTotalsPreview(s);
    const total = round2(preview.totalInc);
    const next = {
      labor: {
        minutes: preview.labor.minutes,
        ex: round2(preview.labor.ex),
        vat: round2(preview.labor.vat),
        inc: round2(preview.labor.inc)
      },
      items: {
        ex: round2(preview.items.ex),
        vat: round2(preview.items.vat),
        inc: round2(preview.items.inc)
      },
      payment: { cashInc: 0, invoiceInc: total },
      status: 'calculated',
      calculatedAt: now(),
      updatedAt: now(),
      paid: { cash: false, invoice: false }
    };
    updateSettlement(id, next);
  }

  function updateSettlement(id, patch) {
    setState((s) => ({ ...s, settlements: s.settlements.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  }

  function updatePaymentSplit(id, cashInc, invoiceInc) {
    const s = getSettlement(id);
    if (!s) return;
    const total = round2(s.labor.inc + s.items.inc);
    const c = Number(cashInc || 0);
    const i = Number(invoiceInc || 0);
    const valid = Math.abs((c + i) - total) <= 0.01;
    setState((st) => ({
      ...st,
      draft: { ...st.draft, err: valid ? '' : 'Cash + factuur moet gelijk zijn aan totaal.' },
      settlements: st.settlements.map((x) => (x.id === id ? { ...x, payment: { cashInc: c, invoiceInc: i }, updatedAt: now() } : x))
    }));
  }

  function togglePaid(id, type) {
    const s = getSettlement(id);
    if (!s) return;
    const nextPaid = { ...s.paid, [type]: !s.paid[type] };
    const needsCash = s.payment.cashInc > 0;
    const needsInv = s.payment.invoiceInc > 0;
    const allPaid = (!needsCash || nextPaid.cash) && (!needsInv || nextPaid.invoice);
    updateSettlement(id, { paid: nextPaid, status: allPaid ? 'paid' : 'calculated', updatedAt: now() });
  }

  function removeLogFromSettlement(settlementId, logId) {
    const settlement = getSettlement(settlementId);
    if (!settlement) return;
    const ids = settlement.logIds.filter((id) => id !== logId);
    setState((s) => ({
      ...s,
      settlements: s.settlements.map((x) => (x.id === settlementId ? { ...x, logIds: ids, updatedAt: now() } : x)),
      workLogs: s.workLogs.map((l) => (l.id === logId ? { ...l, settlementId: null, updatedAt: now() } : l))
    }));
  }

  function exportJSON() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tuinlog-backup.json';
    a.click();
  }

  function importJSON(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (parsed.schemaVersion !== 1) throw new Error('Ongeldig backupbestand.');
        state = { ...defaultState(), ...parsed };
        saveState();
        render();
      } catch {
        alert('Import mislukt. Controleer het backupbestand.');
      }
    };
    reader.readAsText(file);
  }

  function demoData() {
    const t = now();
    const c1 = { id: uid('cus'), name: 'Van Dijk', note: 'Achtertuin', createdAt: t };
    const c2 = { id: uid('cus'), name: 'Jansen', note: 'Voortuin', createdAt: t };
    const p1 = { id: uid('pro'), name: 'Potgrond', unitPrice: 9.5, createdAt: t };
    const p2 = { id: uid('pro'), name: 'Lavendel', unitPrice: 4.75, createdAt: t };
    setState((s) => ({ ...s, customers: [c1, c2], products: [p1, p2] }));
  }

  function resetAll() {
    state = defaultState();
    tabStacks.werk = [{ screen: 'WorkRoot' }];
    tabStacks.geld = [{ screen: 'GeldRoot' }];
    tabStacks.meer = [{ screen: 'MeerRoot' }];
    saveState();
    render();
  }

  function filteredLogs() {
    let logs = [...state.workLogs];
    const { period, status, sort } = state.filters;
    const d = new Date();
    if (period !== 'alles') {
      let from = 0;
      if (period === '7d') from = now() - (7 * 86400000);
      if (period === '30d') from = now() - (30 * 86400000);
      if (period === 'maand') {
        from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
      }
      logs = logs.filter((l) => l.startedAt >= from);
    }
    if (status !== 'alles') {
      logs = logs.filter((l) => {
        const st = settlementRowStatus(l.settlementId ? getSettlement(l.settlementId) : null);
        return status === 'paid' ? st === 'paid' : st === 'open' || st === 'neutral';
      });
    }
    logs.sort((a, b) => sort === 'desc' ? b.startedAt - a.startedAt : a.startedAt - b.startedAt);
    return logs;
  }

  function screenTitle(screen) {
    const map = {
      WorkRoot: 'WERK', GeldRoot: 'GELD', MeerRoot: 'MEER',
      CustomerDetail: 'Klant', WorkLogDetail: 'Log', SettlementDetail: 'Afrekening',
      ProductDetail: 'Product', CustomerList: 'Klanten', ProductList: 'Producten',
      Settings: 'Instellingen', Backup: 'Backup', NewSettlement: 'Nieuwe afrekening'
    };
    return map[screen] || 'Tuinlog';
  }

  function settlementIcons(settlement) {
    if (settlement.status === 'open') return `<span>🧮</span>`;
    const cashOn = settlement.payment.cashInc > 0;
    const invOn = settlement.payment.invoiceInc > 0;
    const invClass = settlement.paid.invoice ? 'status-paid' : 'status-open';
    const cashClass = settlement.paid.cash ? 'status-paid' : 'status-open';
    return `${invOn ? `<span class="${invClass}">💳</span>` : ''}${cashOn ? `<span class="${cashClass}">🪙</span>` : ''}`;
  }

  function renderTopbar() {
    const stack = activeStack();
    const cs = currentScreen();
    const hasBack = stack.length > 1;
    const right = cs.screen === 'SettlementDetail' ? `<button class="ghost-btn" data-action="toggle-edit">${state.ui.editMode ? 'Klaar' : 'Wijzig'}</button>` : '<div></div>';
    return `<header class="topbar"><div>${hasBack ? '<button class="back-btn" data-action="back">‹ Terug</button>' : ''}</div><div class="title">${screenTitle(cs.screen)}</div>${right}</header>`;
  }

  function renderWorkRoot() {
    const run = activeLog();
    const selected = state.draft.selectedCustomerId;
    const customers = state.customers.slice(0, 5).map((c) => `<button class="small-btn secondary" data-action="pick-customer" data-id="${c.id}">👤 ${c.name}</button>`).join(' ');
    const logs = filteredLogs().slice(0, 300).map((log) => {
      const c = getCustomer(log.customerId);
      const mins = logMinutes(log);
      return `<button class="row ${logStatusClass(log)}" data-action="open-log" data-id="${log.id}"><div class="row-col"><div class="row-title">${c ? c.name : 'Onbekend'}</div><div class="row-sub">${log.date} ${fmtTime(log.startedAt)} · ⏱ ${formatDuration(mins)} ${log.items.length ? `· 📦 ${log.items.length}` : ''}</div></div><span>›</span></button>`;
    }).join('');
    return `<main class="main">
      <section class="timer">
        <div class="timer-time">⏱ ${run ? formatDuration(logMinutes(run)) : '0 min'}</div>
        <div class="helper">${selected ? `Klant: ${getCustomer(selected)?.name || '-'}` : 'Kies een klant om te starten.'}</div>
        <div style="display:flex; gap:8px; margin-top:12px; flex-wrap:wrap;">
          ${run ? '<button class="button secondary" data-action="pause">Pauze</button><button class="button" data-action="stop">Stop</button>' : '<button class="button" data-action="start">Start</button><button class="button secondary" data-action="resume">Hervat</button>'}
        </div>
      </section>
      <section class="section"><div class="section-head">Recente klanten</div><div class="row left" style="flex-wrap:wrap; gap:8px;">${customers || '<span class="helper">Nog geen klanten.</span>'}</div><div class="row"><input class="input" id="newCustomerName" placeholder="Nieuwe klantnaam" /><button class="button secondary" data-action="new-customer">+ </button></div></section>
      <div class="filterbar">
        <select class="select" id="filterPeriod"><option value="7d">7d</option><option value="30d">30d</option><option value="maand">maand</option><option value="alles">alles</option></select>
        <select class="select" id="filterStatus"><option value="alles">status</option><option value="open">open</option><option value="paid">paid</option></select>
        <select class="select" id="filterSort"><option value="desc">nieuw→oud</option><option value="asc">oud→nieuw</option></select>
      </div>
      <section class="section list-tight">${logs || '<div class="row"><span class="helper">Nog geen logs.</span></div>'}</section>
    </main>`;
  }

  function renderWorkLogDetail(id) {
    const log = getLog(id);
    if (!log) return '<main class="main"><p>Log niet gevonden.</p></main>';
    const customer = getCustomer(log.customerId);
    const segments = log.segments.map((s, i) => `<div class="row"><div class="row-sub">Segment ${i + 1}</div><div>${fmtTime(s.start)} - ${s.end ? fmtTime(s.end) : 'lopend'}</div></div>`).join('');
    const items = log.items.map((it) => `<div class="row"><div class="row-col"><div>${getProduct(it.productId)?.name || 'Product'}</div><div class="row-sub">${it.qty} × ${fmtMoney(it.unitPrice)}</div></div><div>${fmtMoney(it.qty * it.unitPrice)}</div></div>`).join('');
    const productOpts = state.products.map((p) => `<option value="${p.id}">${p.name} (${fmtMoney(p.unitPrice)})</option>`).join('');
    return `<main class="main">
      <section class="section"><button class="row" data-action="open-customer" data-id="${customer?.id || ''}"><div>👤 ${customer?.name || 'Onbekend'}</div><span>›</span></button><div class="row"><div>Totale tijd</div><strong>⏱ ${formatDuration(logMinutes(log))}</strong></div></section>
      <section class="section"><div class="section-head">Segmenten</div>${segments}</section>
      <section class="section"><div class="section-head">Notitie</div><div class="row"><textarea id="logNote">${log.note || ''}</textarea></div><div class="row"><button class="button secondary" data-action="save-log-note" data-id="${log.id}">Opslaan notitie</button></div></section>
      <section class="section"><div class="section-head">📦 Items</div>${items || '<div class="row"><span class="helper">Geen items</span></div>'}<div class="row"><select id="itemProduct" class="select">${productOpts}</select><input id="itemQty" class="input" type="number" step="0.1" value="1" /></div><div class="row"><button class="button secondary" data-action="add-item" data-id="${log.id}">Item toevoegen</button></div></section>
    </main>`;
  }

  function renderGeldRoot() {
    const list = state.settlements.map((s) => {
      const c = getCustomer(s.customerId);
      const total = s.labor.inc + s.items.inc;
      const rowClass = s.status === 'paid' ? 'status-paid' : 'status-open';
      return `<button class="row ${rowClass}" data-action="open-settlement" data-id="${s.id}"><div class="row-col"><div class="row-title">${c?.name || 'Onbekend'}</div><div class="row-sub">${fmtDate(s.calculatedAt || s.createdAt)}</div></div><div class="row-col" style="align-items:flex-end;"><div class="row-amount">${fmtMoney(total)}</div><div class="inline-icons">${settlementIcons(s)}</div></div></button>`;
    }).join('');
    return `<main class="main"><section class="section"><div class="row"><button class="button" data-action="new-settlement-screen">+ Nieuwe afrekening</button></div></section><section class="section list-tight">${list || '<div class="row"><span class="helper">Nog geen afrekeningen</span></div>'}</section></main>`;
  }

  function renderNewSettlement() {
    const cid = state.draft.settlementCustomerId || state.customers[0]?.id;
    const available = state.workLogs.filter((l) => l.customerId === cid && !l.settlementId);
    const opts = state.customers.map((c) => `<option value="${c.id}" ${c.id === cid ? 'selected' : ''}>${c.name}</option>`).join('');
    const logs = available.map((l) => `<label class="row"><span>${l.date} · ⏱ ${formatDuration(logMinutes(l))}</span><input type="checkbox" data-action="pick-log" data-id="${l.id}" ${state.draft.selectedLogIds.includes(l.id) ? 'checked' : ''} /></label>`).join('');
    return `<main class="main"><section class="section"><div class="row"><select id="settlementCustomer" class="select">${opts}</select></div></section><section class="section">${logs || '<div class="row"><span class="helper">Geen losse logs</span></div>'}<div class="row"><button class="button" data-action="create-settlement">Maak afrekening</button></div></section></main>`;
  }

  function renderSettlementDetail(id) {
    const s = getSettlement(id);
    if (!s) return '<main class="main">Niet gevonden</main>';
    const c = getCustomer(s.customerId);
    const logs = s.logIds.map((lid) => getLog(lid)).filter(Boolean);
    const preview = settlementTotalsPreview(s);
    const labor = s.status === 'open' ? preview.labor : s.labor;
    const items = s.status === 'open' ? preview.items : s.items;
    const total = round2(labor.inc + items.inc);
    const icons = s.status === 'open' ? '' : `<div class="inline-icons">${s.payment.invoiceInc > 0 ? `<button class="icon-btn ${s.paid.invoice ? 'status-paid' : 'status-open'}" data-action="toggle-paid" data-id="${s.id}" data-type="invoice">💳</button>` : ''}${s.payment.cashInc > 0 ? `<button class="icon-btn ${s.paid.cash ? 'status-paid' : 'status-open'}" data-action="toggle-paid" data-id="${s.id}" data-type="cash">🪙</button>` : ''}</div>`;
    return `<main class="main">
      <section class="section"><button class="row" data-action="open-customer" data-id="${c?.id || ''}"><div>👤 ${c?.name || 'Onbekend'}</div><div class="${s.status === 'paid' ? 'status-paid' : s.status === 'open' ? 'status-open' : ''}">${s.status}</div></button></section>
      <section class="section"><div class="section-head">Logs</div>${logs.map((l) => `<div class="row"><button class="ghost-btn" data-action="open-log" data-id="${l.id}">${l.date} · ⏱ ${formatDuration(logMinutes(l))}</button>${state.ui.editMode ? `<button class="small-btn warn" data-action="remove-log" data-sid="${s.id}" data-id="${l.id}">−</button>` : ''}</div>`).join('')}</section>
      <section class="section"><div class="section-head">Berekening</div><div class="row"><span>Arbeid (${labor.minutes} min)</span><span>${fmtMoney(labor.inc)}</span></div><div class="row"><span>Items</span><span>${fmtMoney(items.inc)}</span></div><div class="row"><strong>Totaal incl.</strong><strong>${fmtMoney(total)}</strong></div>${s.status === 'open' ? '<div class="row"><button class="button" data-action="calculate" data-id="'+s.id+'">🧮</button></div>' : ''}</section>
      ${s.status !== 'open' ? `<section class="section"><div class="section-head">Payment split</div><div class="row"><label>🪙</label><input id="cashInc" class="input" type="number" step="0.01" value="${s.payment.cashInc}" /></div><div class="row"><label>💳</label><input id="invoiceInc" class="input" type="number" step="0.01" value="${s.payment.invoiceInc}" /></div><div class="row"><button class="button secondary" data-action="save-split" data-id="${s.id}">Opslaan split</button></div>${state.draft.err ? `<div class="row"><span class="error">${state.draft.err}</span></div>` : ''}</section><section class="section"><div class="section-head">Paid</div><div class="row">${icons || '<span class="helper">Geen betaaltypes</span>'}</div></section>` : ''}
    </main>`;
  }

  function renderMeerRoot() {
    return `<main class="main"><section class="section"><button class="row" data-action="open-screen" data-screen="CustomerList">👤 Klanten<span>›</span></button><button class="row" data-action="open-screen" data-screen="ProductList">📦 Producten<span>›</span></button><button class="row" data-action="open-screen" data-screen="Settings">⚙️ Instellingen<span>›</span></button><button class="row" data-action="open-screen" data-screen="Backup">💾 Backup<span>›</span></button></section></main>`;
  }

  function renderCustomerList() {
    const list = state.customers.map((c) => {
      const logs = state.workLogs.filter((l) => l.customerId === c.id).length;
      const sets = state.settlements.filter((s) => s.customerId === c.id).length;
      return `<button class="row" data-action="open-customer" data-id="${c.id}"><div class="row-col"><div>${c.name}</div><div class="row-sub">${logs} logs · ${sets} afrekeningen</div></div><span>›</span></button>`;
    }).join('');
    return `<main class="main"><section class="section">${list || '<div class="row">Geen klanten</div>'}</section></main>`;
  }

  function renderCustomerDetail(id) {
    const c = getCustomer(id);
    if (!c) return '<main class="main">Niet gevonden</main>';
    const logs = state.workLogs.filter((l) => l.customerId === c.id);
    const sets = state.settlements.filter((s) => s.customerId === c.id);
    return `<main class="main"><section class="section"><div class="row"><input id="custName" class="input" value="${c.name}" /></div><div class="row"><textarea id="custNote">${c.note || ''}</textarea></div><div class="row"><button class="button secondary" data-action="save-customer" data-id="${c.id}">Opslaan</button></div></section><section class="section"><div class="section-head">Logs</div>${logs.map((l) => `<button class="row" data-action="open-log" data-id="${l.id}">${l.date}<span>›</span></button>`).join('') || '<div class="row">Geen logs</div>'}</section><section class="section"><div class="section-head">Afrekeningen</div>${sets.map((s) => `<button class="row" data-action="open-settlement" data-id="${s.id}">${fmtDate(s.createdAt)}<span>›</span></button>`).join('') || '<div class="row">Geen afrekeningen</div>'}</section></main>`;
  }

  function renderProductList() {
    const list = state.products.map((p) => `<button class="row" data-action="open-product" data-id="${p.id}"><span>${p.name}</span><span>${fmtMoney(p.unitPrice)} ›</span></button>`).join('');
    return `<main class="main"><section class="section">${list || '<div class="row">Geen producten</div>'}<div class="row"><input id="newProductName" class="input" placeholder="Naam" /><input id="newProductPrice" class="input" type="number" step="0.01" placeholder="Prijs" /><button class="button secondary" data-action="new-product">+</button></div></section></main>`;
  }

  function renderProductDetail(id) {
    const p = getProduct(id);
    if (!p) return '<main class="main">Niet gevonden</main>';
    return `<main class="main"><section class="section"><div class="row"><input id="prodName" class="input" value="${p.name}" /></div><div class="row"><input id="prodPrice" class="input" type="number" step="0.01" value="${p.unitPrice}" /></div><div class="row"><button class="button secondary" data-action="save-product" data-id="${p.id}">Opslaan</button><button class="button warn" data-action="delete-product" data-id="${p.id}">Verwijder</button></div></section></main>`;
  }

  function renderSettings() {
    return `<main class="main"><section class="section"><div class="row"><span>Uurtarief</span><input id="hourlyRate" class="input" type="number" step="0.01" value="${state.settings.hourlyRate}" /></div><div class="row"><span>BTW %</span><input id="vatPercent" class="input" type="number" step="0.01" value="${state.settings.vatPercent}" /></div><div class="row"><button class="button secondary" data-action="save-settings">Opslaan</button></div></section><section class="section"><div class="row"><button class="button secondary" data-action="demo">Vul demo data</button><button class="button warn" data-action="wipe-demo">Wis demo data</button></div><div class="row"><button class="button warn" data-action="reset-all">Reset alles</button></div></section></main>`;
  }

  function renderBackup() {
    return `<main class="main"><section class="section"><div class="row"><button class="button secondary" data-action="export">Export JSON</button></div><div class="row"><input type="file" id="importFile" class="input" accept="application/json" /></div><div class="row"><button class="button" data-action="import">Import JSON</button></div></section></main>`;
  }

  function renderScreen() {
    const cs = currentScreen();
    const p = cs.params || {};
    if (cs.screen === 'WorkRoot') return renderWorkRoot();
    if (cs.screen === 'WorkLogDetail') return renderWorkLogDetail(p.id);
    if (cs.screen === 'GeldRoot') return renderGeldRoot();
    if (cs.screen === 'SettlementDetail') return renderSettlementDetail(p.id);
    if (cs.screen === 'NewSettlement') return renderNewSettlement();
    if (cs.screen === 'MeerRoot') return renderMeerRoot();
    if (cs.screen === 'CustomerList') return renderCustomerList();
    if (cs.screen === 'CustomerDetail') return renderCustomerDetail(p.id);
    if (cs.screen === 'ProductList') return renderProductList();
    if (cs.screen === 'ProductDetail') return renderProductDetail(p.id);
    if (cs.screen === 'Settings') return renderSettings();
    if (cs.screen === 'Backup') return renderBackup();
    return '<main class="main">Onbekend scherm</main>';
  }

  function renderTabbar() {
    return `<nav class="tabbar"><button class="tab-btn ${state.ui.tab === 'werk' ? 'active' : ''}" data-action="tab" data-tab="werk">WERK</button><button class="tab-btn ${state.ui.tab === 'geld' ? 'active' : ''}" data-action="tab" data-tab="geld">GELD</button><button class="tab-btn ${state.ui.tab === 'meer' ? 'active' : ''}" data-action="tab" data-tab="meer">MEER</button></nav>`;
  }

  function render() {
    APP.innerHTML = `${renderTopbar()}${renderScreen()}${renderTabbar()}`;
    hydrateFilters();
  }

  function hydrateFilters() {
    const p = document.getElementById('filterPeriod');
    const s = document.getElementById('filterStatus');
    const o = document.getElementById('filterSort');
    if (p) p.value = state.filters.period;
    if (s) s.value = state.filters.status;
    if (o) o.value = state.filters.sort;
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (a === 'tab') return setTab(el.dataset.tab);
    if (a === 'back') return pop();
    if (a === 'toggle-edit') return setState((s) => ({ ...s, ui: { ...s.ui, editMode: !s.ui.editMode } }));
    if (a === 'open-screen') return push(el.dataset.screen);
    if (a === 'open-log') return push('WorkLogDetail', { id: el.dataset.id });
    if (a === 'open-settlement') return push('SettlementDetail', { id: el.dataset.id });
    if (a === 'open-customer') return push('CustomerDetail', { id: el.dataset.id });
    if (a === 'open-product') return push('ProductDetail', { id: el.dataset.id });
    if (a === 'pick-customer') return setState((s) => ({ ...s, draft: { ...s.draft, selectedCustomerId: el.dataset.id } }));
    if (a === 'start') return startTimer(state.draft.selectedCustomerId || state.customers[0]?.id);
    if (a === 'pause') return pauseTimer();
    if (a === 'resume') return resumeTimer();
    if (a === 'stop') return stopTimer();
    if (a === 'new-customer') return createCustomer(document.getElementById('newCustomerName')?.value || '');
    if (a === 'new-product') return createProduct(document.getElementById('newProductName')?.value || '', Number(document.getElementById('newProductPrice')?.value || 0));
    if (a === 'save-product') {
      const id = el.dataset.id;
      const name = document.getElementById('prodName').value;
      const price = Number(document.getElementById('prodPrice').value || 0);
      return setState((s) => ({ ...s, products: s.products.map((p) => p.id === id ? { ...p, name, unitPrice: price } : p) }));
    }
    if (a === 'delete-product') {
      const id = el.dataset.id;
      if (!confirm('Verwijder product?')) return;
      return setState((s) => ({ ...s, products: s.products.filter((p) => p.id !== id) }));
    }
    if (a === 'save-customer') {
      const id = el.dataset.id;
      const name = document.getElementById('custName').value;
      const note = document.getElementById('custNote').value;
      return setState((s) => ({ ...s, customers: s.customers.map((c) => c.id === id ? { ...c, name, note } : c) }));
    }
    if (a === 'add-item') {
      return addItemToLog(el.dataset.id, document.getElementById('itemProduct').value, Number(document.getElementById('itemQty').value || 1));
    }
    if (a === 'save-log-note') {
      return updateLog(el.dataset.id, { note: document.getElementById('logNote').value, updatedAt: now() });
    }
    if (a === 'new-settlement-screen') return push('NewSettlement');
    if (a === 'create-settlement') {
      const cid = document.getElementById('settlementCustomer').value;
      if (!cid || !state.draft.selectedLogIds.length) return;
      return createSettlement(cid, state.draft.selectedLogIds);
    }
    if (a === 'calculate') return calculateSettlement(el.dataset.id);
    if (a === 'save-split') return updatePaymentSplit(el.dataset.id, Number(document.getElementById('cashInc').value || 0), Number(document.getElementById('invoiceInc').value || 0));
    if (a === 'toggle-paid') return togglePaid(el.dataset.id, el.dataset.type);
    if (a === 'remove-log') return removeLogFromSettlement(el.dataset.sid, el.dataset.id);
    if (a === 'save-settings') {
      return setState((s) => ({ ...s, settings: { ...s.settings, hourlyRate: Number(document.getElementById('hourlyRate').value || 38), vatPercent: Number(document.getElementById('vatPercent').value || 21) } }));
    }
    if (a === 'demo') return demoData();
    if (a === 'wipe-demo') return setState((s) => ({ ...s, customers: [], products: [], workLogs: [], settlements: [] }));
    if (a === 'reset-all') return resetAll();
    if (a === 'export') return exportJSON();
    if (a === 'import') {
      const f = document.getElementById('importFile').files[0];
      if (f) importJSON(f);
    }
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'filterPeriod' || el.id === 'filterStatus' || el.id === 'filterSort') {
      return setState((s) => ({ ...s, filters: { period: document.getElementById('filterPeriod').value, status: document.getElementById('filterStatus').value, sort: document.getElementById('filterSort').value } }));
    }
    if (el.id === 'settlementCustomer') {
      return setState((s) => ({ ...s, draft: { ...s.draft, settlementCustomerId: el.value, selectedLogIds: [] } }));
    }
    if (el.dataset.action === 'pick-log') {
      const id = el.dataset.id;
      const ids = new Set(state.draft.selectedLogIds);
      if (el.checked) ids.add(id); else ids.delete(id);
      return setState((s) => ({ ...s, draft: { ...s.draft, selectedLogIds: [...ids] } }));
    }
  });

  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;

  document.addEventListener('touchstart', (e) => {
    if (activeStack().length <= 1) return;
    const t = e.touches[0];
    if (t.clientX > 26) return;
    touchStartX = t.clientX;
    touchStartY = t.clientY;
    touchStartTime = now();
  }, { passive: true });

  document.addEventListener('touchend', (e) => {
    if (!touchStartTime) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartX;
    const dy = Math.abs(t.clientY - touchStartY);
    const dt = now() - touchStartTime;
    const velocity = dx / Math.max(dt, 1);
    if (dy < 80 && (dx > 60 || velocity > 0.35)) pop();
    touchStartTime = 0;
  }, { passive: true });

  function tick() {
    if (raf) cancelAnimationFrame(raf);
    const run = activeLog();
    if (!run) return;
    raf = requestAnimationFrame(() => {
      render();
      setTimeout(tick, 1000);
    });
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => null));
  }

  render();
})();
