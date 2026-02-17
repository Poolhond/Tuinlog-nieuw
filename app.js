(() => {
  const STORAGE_KEY = 'TUINLOG_V2_STATE';
  const APP = document.getElementById('app');

  const ROOT_SCREEN = { werk: 'WorkRoot', geld: 'GeldRoot', meer: 'MeerRoot' };

  const runtime = {
    tabStacks: {
      werk: [{ screen: 'WorkRoot', params: {} }],
      geld: [{ screen: 'GeldRoot', params: {} }],
      meer: [{ screen: 'MeerRoot', params: {} }]
    },
    filters: { period: '30d', status: 'alles', sort: 'desc' },
    draft: {
      selectedCustomerId: '',
      settlementCustomerId: '',
      selectedLogIds: new Set(),
      settlementError: ''
    },
    swipe: { x: 0, y: 0, t: 0 }
  };

  const now = () => Date.now();
  const uid = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 9)}_${Date.now().toString(36)}`;

  const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

  function createDefaultState() {
    return {
      schemaVersion: 1,
      ui: {
        tab: 'werk',
        navStack: [{ screen: 'WorkRoot', params: {} }],
        activeSheet: null,
        editMode: false
      },
      settings: {
        hourlyRate: 38,
        vatPercent: 21,
        currency: 'EUR'
      },
      customers: [],
      products: [],
      workLogs: [],
      settlements: []
    };
  }

  let state = loadState();

  function normalizeState(input) {
    const base = createDefaultState();
    return {
      schemaVersion: 1,
      ui: {
        tab: ['werk', 'geld', 'meer'].includes(input?.ui?.tab) ? input.ui.tab : base.ui.tab,
        navStack: Array.isArray(input?.ui?.navStack) && input.ui.navStack.length ? input.ui.navStack : base.ui.navStack,
        activeSheet: input?.ui?.activeSheet ?? null,
        editMode: Boolean(input?.ui?.editMode)
      },
      settings: {
        hourlyRate: Number(input?.settings?.hourlyRate ?? base.settings.hourlyRate),
        vatPercent: Number(input?.settings?.vatPercent ?? base.settings.vatPercent),
        currency: input?.settings?.currency || base.settings.currency
      },
      customers: Array.isArray(input?.customers) ? input.customers : [],
      products: Array.isArray(input?.products) ? input.products : [],
      workLogs: Array.isArray(input?.workLogs) ? input.workLogs : [],
      settlements: Array.isArray(input?.settlements) ? input.settlements : []
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      if (parsed.schemaVersion !== 1) return createDefaultState();
      return normalizeState(parsed);
    } catch {
      return createDefaultState();
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function setState(updater) {
    state = typeof updater === 'function' ? updater(state) : updater;
    state = normalizeState(state);
    saveState();
    render();
  }

  function getCurrentScreen() {
    const stack = state.ui.navStack;
    return stack[stack.length - 1] || { screen: ROOT_SCREEN[state.ui.tab], params: {} };
  }

  function resetTabStack(tab) {
    const stack = [{ screen: ROOT_SCREEN[tab], params: {} }];
    runtime.tabStacks[tab] = stack;
    setState((s) => ({ ...s, ui: { ...s.ui, tab, navStack: stack, editMode: false } }));
  }

  function push(screen, params = {}) {
    const next = [...state.ui.navStack, { screen, params }];
    runtime.tabStacks[state.ui.tab] = next;
    setState((s) => ({ ...s, ui: { ...s.ui, navStack: next, editMode: false } }));
  }

  function pop() {
    if (state.ui.navStack.length <= 1) return;
    const next = state.ui.navStack.slice(0, -1);
    runtime.tabStacks[state.ui.tab] = next;
    setState((s) => ({ ...s, ui: { ...s.ui, navStack: next, editMode: false } }));
  }

  function customerById(id) { return state.customers.find((x) => x.id === id); }
  function productById(id) { return state.products.find((x) => x.id === id); }
  function logById(id) { return state.workLogs.find((x) => x.id === id); }
  function settlementById(id) { return state.settlements.find((x) => x.id === id); }

  function money(v) {
    return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: state.settings.currency }).format(Number(v || 0));
  }

  function dateLabel(ts) {
    return new Date(ts).toLocaleDateString('nl-NL');
  }

  function timeLabel(ts) {
    return new Date(ts).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  }

  function minutesFromSegments(segments, includeLive) {
    return segments.reduce((acc, seg) => {
      const end = seg.end === null ? (includeLive ? now() : seg.start) : seg.end;
      const ms = Math.max(0, end - seg.start);
      return acc + Math.floor(ms / 60000);
    }, 0);
  }

  function logMinutes(log, includeLive = true) {
    return minutesFromSegments(log.segments, includeLive);
  }

  function durationLabel(minutes) {
    if (minutes < 60) return `${minutes} min`;
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
  }

  function activeRunningLog() {
    return state.workLogs.find((log) => log.segments.some((seg) => seg.end === null));
  }

  function computeLogItemsEx(log) {
    return log.items.reduce((sum, item) => sum + Number(item.qty) * Number(item.unitPrice), 0);
  }

  function getSettlementTotalInc(settlement) {
    return round2(Number(settlement.labor.inc) + Number(settlement.items.inc));
  }

  function previewSettlement(settlement) {
    const logs = settlement.logIds.map(logById).filter(Boolean);
    const minutes = logs.reduce((sum, l) => sum + logMinutes(l, true), 0);
    const laborEx = (minutes / 60) * Number(state.settings.hourlyRate);
    const laborVat = laborEx * (Number(state.settings.vatPercent) / 100);

    const itemsEx = logs.reduce((sum, l) => sum + computeLogItemsEx(l), 0);
    const itemsVat = itemsEx * (Number(state.settings.vatPercent) / 100);

    return {
      labor: {
        minutes,
        ex: laborEx,
        vat: laborVat,
        inc: laborEx + laborVat
      },
      items: {
        ex: itemsEx,
        vat: itemsVat,
        inc: itemsEx + itemsVat
      },
      totalInc: laborEx + laborVat + itemsEx + itemsVat
    };
  }

  function settlementStatusForLog(log) {
    if (!log.settlementId) return 'neutral';
    const s = settlementById(log.settlementId);
    if (!s) return 'neutral';
    return s.status === 'paid' ? 'paid' : 'open';
  }

  function createCustomer(name) {
    const n = String(name || '').trim();
    if (!n) return;
    const t = now();
    const customer = { id: uid('cus'), name: n, note: '', createdAt: t };
    setState((s) => ({ ...s, customers: [customer, ...s.customers] }));
    runtime.draft.selectedCustomerId = customer.id;
  }

  function createProduct(name, unitPrice) {
    const n = String(name || '').trim();
    if (!n) return;
    const product = { id: uid('pro'), name: n, unitPrice: Number(unitPrice || 0), createdAt: now() };
    setState((s) => ({ ...s, products: [product, ...s.products] }));
  }

  function updateLog(logId, patch) {
    setState((s) => ({
      ...s,
      workLogs: s.workLogs.map((l) => (l.id === logId ? { ...l, ...patch } : l))
    }));
  }

  function startTimer(customerId) {
    const cid = customerId || runtime.draft.selectedCustomerId || state.customers[0]?.id;
    if (!cid) return;
    if (activeRunningLog()) return;

    const t = now();
    const log = {
      id: uid('log'),
      customerId: cid,
      date: new Date(t).toISOString().slice(0, 10),
      startedAt: t,
      segments: [{ start: t, end: null }],
      note: '',
      items: [],
      settlementId: null,
      createdAt: t,
      updatedAt: t
    };

    runtime.draft.selectedCustomerId = cid;
    setState((s) => ({ ...s, workLogs: [log, ...s.workLogs] }));
  }

  function pauseTimer() {
    const running = activeRunningLog();
    if (!running) return;
    const t = now();
    const segments = running.segments.map((seg, index, arr) => (
      index === arr.length - 1 && seg.end === null ? { ...seg, end: t } : seg
    ));
    updateLog(running.id, { segments, updatedAt: t });
  }

  function resumeTimer() {
    if (activeRunningLog()) return;
    const selectedCustomerId = runtime.draft.selectedCustomerId || state.customers[0]?.id;
    if (!selectedCustomerId) return;

    const candidate = state.workLogs.find((l) => l.customerId === selectedCustomerId && l.segments.every((seg) => seg.end !== null));
    if (!candidate) return;
    const t = now();
    updateLog(candidate.id, { segments: [...candidate.segments, { start: t, end: null }], updatedAt: t });
  }

  function stopTimer() {
    pauseTimer();
  }

  function addItemToLog(logId, productId, qty) {
    const log = logById(logId);
    const product = productById(productId);
    const quantity = Number(qty || 0);
    if (!log || !product || quantity <= 0) return;

    const item = {
      productId,
      qty: quantity,
      unitPrice: Number(product.unitPrice)
    };

    updateLog(log.id, { items: [...log.items, item], updatedAt: now() });
  }

  function createSettlement(customerId, logIds) {
    if (!customerId || !logIds.length) return;
    const t = now();
    const settlement = {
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

    setState((s) => ({
      ...s,
      settlements: [settlement, ...s.settlements],
      workLogs: s.workLogs.map((log) => (logIds.includes(log.id) ? { ...log, settlementId: settlement.id, updatedAt: t } : log))
    }));

    runtime.draft.selectedLogIds.clear();
    runtime.draft.settlementError = '';
    push('SettlementDetail', { id: settlement.id });
  }

  function updateSettlement(settlementId, patch) {
    setState((s) => ({
      ...s,
      settlements: s.settlements.map((st) => (st.id === settlementId ? { ...st, ...patch } : st))
    }));
  }

  function calculateSettlement(settlementId) {
    const settlement = settlementById(settlementId);
    if (!settlement) return;

    const preview = previewSettlement(settlement);
    const labor = {
      minutes: preview.labor.minutes,
      ex: round2(preview.labor.ex),
      vat: round2(preview.labor.vat),
      inc: round2(preview.labor.inc)
    };
    const items = {
      ex: round2(preview.items.ex),
      vat: round2(preview.items.vat),
      inc: round2(preview.items.inc)
    };

    const total = round2(labor.inc + items.inc);

    updateSettlement(settlementId, {
      labor,
      items,
      payment: { cashInc: 0, invoiceInc: total },
      paid: { cash: false, invoice: false },
      status: 'calculated',
      calculatedAt: now(),
      updatedAt: now()
    });
  }

  function updatePaymentSplit(settlementId, cashInc, invoiceInc) {
    const settlement = settlementById(settlementId);
    if (!settlement) return;

    const c = Number(cashInc || 0);
    const i = Number(invoiceInc || 0);
    const total = getSettlementTotalInc(settlement);

    if (Math.abs((c + i) - total) > 0.01) {
      runtime.draft.settlementError = 'Cash + factuur moet gelijk zijn aan totaal.';
      render();
      return;
    }

    runtime.draft.settlementError = '';

    const paid = {
      cash: c > 0 ? settlement.paid.cash : false,
      invoice: i > 0 ? settlement.paid.invoice : false
    };

    const allPaid = (!c || paid.cash) && (!i || paid.invoice);

    updateSettlement(settlementId, {
      payment: { cashInc: c, invoiceInc: i },
      paid,
      status: allPaid ? 'paid' : 'calculated',
      updatedAt: now()
    });
  }

  function togglePaid(settlementId, type) {
    const settlement = settlementById(settlementId);
    if (!settlement) return;

    if (type === 'cash' && settlement.payment.cashInc <= 0) return;
    if (type === 'invoice' && settlement.payment.invoiceInc <= 0) return;

    const paid = { ...settlement.paid, [type]: !settlement.paid[type] };
    const allPaid =
      (settlement.payment.cashInc <= 0 || paid.cash) &&
      (settlement.payment.invoiceInc <= 0 || paid.invoice);

    updateSettlement(settlementId, {
      paid,
      status: allPaid ? 'paid' : 'calculated',
      updatedAt: now()
    });
  }

  function removeLogFromSettlement(settlementId, logId) {
    const settlement = settlementById(settlementId);
    if (!settlement) return;

    const nextLogIds = settlement.logIds.filter((id) => id !== logId);

    setState((s) => ({
      ...s,
      settlements: s.settlements.map((st) => (st.id === settlementId ? { ...st, logIds: nextLogIds, updatedAt: now() } : st)),
      workLogs: s.workLogs.map((log) => (log.id === logId ? { ...log, settlementId: null, updatedAt: now() } : log))
    }));
  }

  function exportBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tuinlog-backup.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (parsed.schemaVersion !== 1) throw new Error('invalid schemaVersion');
        state = normalizeState(parsed);
        runtime.tabStacks.werk = [{ screen: 'WorkRoot', params: {} }];
        runtime.tabStacks.geld = [{ screen: 'GeldRoot', params: {} }];
        runtime.tabStacks.meer = [{ screen: 'MeerRoot', params: {} }];
        runtime.draft.selectedLogIds.clear();
        runtime.draft.settlementError = '';
        saveState();
        render();
      } catch {
        alert('Import mislukt. Controleer het backupbestand.');
      }
    };
    reader.readAsText(file);
  }

  function fillDemoData() {
    const t = now();
    const c1 = { id: uid('cus'), name: 'Van Dijk', note: 'Achtertuin', createdAt: t };
    const c2 = { id: uid('cus'), name: 'Jansen', note: 'Voortuin', createdAt: t };
    const p1 = { id: uid('pro'), name: 'Potgrond', unitPrice: 9.5, createdAt: t };
    const p2 = { id: uid('pro'), name: 'Lavendel', unitPrice: 4.75, createdAt: t };

    setState((s) => ({ ...s, customers: [c1, c2], products: [p1, p2], workLogs: [], settlements: [] }));
  }

  function clearDemoData() {
    setState((s) => ({ ...s, customers: [], products: [], workLogs: [], settlements: [] }));
  }

  function resetEverything() {
    state = createDefaultState();
    runtime.tabStacks.werk = [{ screen: 'WorkRoot', params: {} }];
    runtime.tabStacks.geld = [{ screen: 'GeldRoot', params: {} }];
    runtime.tabStacks.meer = [{ screen: 'MeerRoot', params: {} }];
    runtime.draft.selectedLogIds.clear();
    runtime.draft.settlementError = '';
    saveState();
    render();
  }

  function getFilteredLogs() {
    let logs = [...state.workLogs];
    const { period, status, sort } = runtime.filters;

    if (period !== 'alles') {
      const current = new Date();
      let minTs = 0;
      if (period === '7d') minTs = now() - 7 * 86400000;
      if (period === '30d') minTs = now() - 30 * 86400000;
      if (period === 'maand') minTs = new Date(current.getFullYear(), current.getMonth(), 1).getTime();
      logs = logs.filter((log) => log.startedAt >= minTs);
    }

    if (status !== 'alles') {
      logs = logs.filter((log) => {
        const s = settlementById(log.settlementId);
        if (status === 'paid') return s?.status === 'paid';
        return !s || s.status !== 'paid';
      });
    }

    logs.sort((a, b) => (sort === 'desc' ? b.startedAt - a.startedAt : a.startedAt - b.startedAt));
    return logs;
  }

  function topbarTitle(screen) {
    const labels = {
      WorkRoot: 'WERK',
      GeldRoot: 'GELD',
      MeerRoot: 'MEER',
      WorkLogDetail: 'Log',
      SettlementDetail: 'Afrekening',
      CustomerList: 'Klanten',
      CustomerDetail: 'Klant',
      ProductList: 'Producten',
      ProductDetail: 'Product',
      Settings: 'Instellingen',
      Backup: 'Backup',
      NewSettlement: 'Nieuwe afrekening'
    };
    return labels[screen] || 'Tuinlog';
  }

  function settlementIconStatus(settlement) {
    if (settlement.status === 'open') return '<span>🧮</span>';
    const parts = [];
    if (settlement.payment.invoiceInc > 0) {
      parts.push(`<span class="${settlement.paid.invoice ? 'status-paid' : 'status-open'}">💳</span>`);
    }
    if (settlement.payment.cashInc > 0) {
      parts.push(`<span class="${settlement.paid.cash ? 'status-paid' : 'status-open'}">🪙</span>`);
    }
    return parts.join('');
  }

  function renderTopbar() {
    const current = getCurrentScreen();
    const back = state.ui.navStack.length > 1 ? '<button class="back-btn" data-action="back">‹ Terug</button>' : '';
    const right =
      current.screen === 'SettlementDetail'
        ? `<button class="ghost-btn" data-action="toggle-edit">${state.ui.editMode ? 'Klaar' : 'Wijzig'}</button>`
        : '<div></div>';

    return `<header class="topbar"><div>${back}</div><div class="title">${topbarTitle(current.screen)}</div>${right}</header>`;
  }

  function renderWorkRoot() {
    const running = activeRunningLog();
    const customers = state.customers.slice(0, 6);
    const logs = getFilteredLogs();

    return `
      <main class="main">
        <section class="timer">
          <div class="timer-time">⏱ ${running ? durationLabel(logMinutes(running, true)) : '0 min'}</div>
          <div class="helper">${runtime.draft.selectedCustomerId ? `Klant: ${customerById(runtime.draft.selectedCustomerId)?.name || '-'}` : 'Kies eerst een klant.'}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
            ${running ? '<button class="button secondary" data-action="pause">Pauze</button><button class="button" data-action="stop">Stop</button>' : '<button class="button" data-action="start">Start</button><button class="button secondary" data-action="resume">Hervat</button>'}
          </div>
        </section>

        <section class="section">
          <div class="section-head">Recente klanten</div>
          <div class="row left" style="flex-wrap:wrap;gap:8px;">
            ${customers.length ? customers.map((c) => `<button class="small-btn secondary" data-action="pick-customer" data-id="${c.id}">👤 ${c.name}</button>`).join('') : '<span class="helper">Nog geen klanten.</span>'}
          </div>
          <div class="row">
            <input class="input" id="newCustomerName" placeholder="Nieuwe klantnaam" />
            <button class="button secondary" data-action="new-customer">+</button>
          </div>
        </section>

        <div class="filterbar">
          <select id="filterPeriod" class="select">
            <option value="7d">7d</option>
            <option value="30d">30d</option>
            <option value="maand">maand</option>
            <option value="alles">alles</option>
          </select>
          <select id="filterStatus" class="select">
            <option value="alles">alles</option>
            <option value="open">open</option>
            <option value="paid">paid</option>
          </select>
          <select id="filterSort" class="select">
            <option value="desc">nieuw→oud</option>
            <option value="asc">oud→nieuw</option>
          </select>
        </div>

        <section class="section list-tight">
          ${logs.length ? logs.map((log) => {
            const customer = customerById(log.customerId);
            const status = settlementStatusForLog(log);
            const statusClass = status === 'paid' ? 'status-paid' : status === 'open' ? 'status-open' : '';
            return `<button class="row ${statusClass}" data-action="open-log" data-id="${log.id}">
              <div class="row-col">
                <div class="row-title">${customer?.name || 'Onbekend'}</div>
                <div class="row-sub">${log.date} ${timeLabel(log.startedAt)} · ⏱ ${durationLabel(logMinutes(log, true))}${log.items.length ? ` · 📦 ${log.items.length}` : ''}</div>
              </div>
              <span>›</span>
            </button>`;
          }).join('') : '<div class="row"><span class="helper">Nog geen logs.</span></div>'}
        </section>
      </main>
    `;
  }

  function renderWorkLogDetail(logId) {
    const log = logById(logId);
    if (!log) return '<main class="main"><p>Log niet gevonden.</p></main>';

    const customer = customerById(log.customerId);
    const productOptions = state.products.map((p) => `<option value="${p.id}">${p.name} (${money(p.unitPrice)})</option>`).join('');

    return `
      <main class="main">
        <section class="section">
          <button class="row" data-action="open-customer" data-id="${customer?.id || ''}">
            <div>👤 ${customer?.name || 'Onbekend'}</div><span>›</span>
          </button>
          <div class="row"><span>Totale tijd</span><strong>⏱ ${durationLabel(logMinutes(log, true))}</strong></div>
        </section>

        <section class="section">
          <div class="section-head">Segmenten</div>
          ${log.segments.map((seg, i) => `<div class="row"><span>Segment ${i + 1}</span><span>${timeLabel(seg.start)} - ${seg.end === null ? 'lopend' : timeLabel(seg.end)}</span></div>`).join('')}
        </section>

        <section class="section">
          <div class="section-head">Notitie</div>
          <div class="row"><textarea id="logNote">${log.note || ''}</textarea></div>
          <div class="row"><button class="button secondary" data-action="save-log-note" data-id="${log.id}">Opslaan notitie</button></div>
        </section>

        <section class="section">
          <div class="section-head">📦 Items</div>
          ${log.items.length ? log.items.map((it) => {
            const p = productById(it.productId);
            return `<div class="row"><div class="row-col"><div>${p?.name || 'Product'}</div><div class="row-sub">${it.qty} × ${money(it.unitPrice)}</div></div><div>${money(it.qty * it.unitPrice)}</div></div>`;
          }).join('') : '<div class="row"><span class="helper">Geen items.</span></div>'}
          <div class="row">
            <select id="itemProduct" class="select">${productOptions || '<option value="">Geen producten</option>'}</select>
            <input id="itemQty" class="input" type="number" step="0.1" value="1" />
          </div>
          <div class="row"><button class="button secondary" data-action="add-item" data-id="${log.id}">Item toevoegen</button></div>
        </section>
      </main>
    `;
  }

  function renderGeldRoot() {
    return `
      <main class="main">
        <section class="section"><div class="row"><button class="button" data-action="open-screen" data-screen="NewSettlement">+ Nieuwe afrekening</button></div></section>
        <section class="section list-tight">
          ${state.settlements.length ? state.settlements.map((s) => {
            const customer = customerById(s.customerId);
            const total = getSettlementTotalInc(s);
            const rowClass = s.status === 'paid' ? 'status-paid' : 'status-open';
            const date = s.calculatedAt || s.createdAt;
            return `<button class="row ${rowClass}" data-action="open-settlement" data-id="${s.id}">
              <div class="row-col"><div class="row-title">${customer?.name || 'Onbekend'}</div><div class="row-sub">${dateLabel(date)}</div></div>
              <div class="row-col" style="align-items:flex-end;">
                <div class="row-amount">${money(total)}</div>
                <div class="inline-icons">${settlementIconStatus(s)}</div>
              </div>
            </button>`;
          }).join('') : '<div class="row"><span class="helper">Nog geen afrekeningen.</span></div>'}
        </section>
      </main>
    `;
  }

  function renderNewSettlement() {
    const fallback = state.customers[0]?.id || '';
    const customerId = runtime.draft.settlementCustomerId || fallback;
    runtime.draft.settlementCustomerId = customerId;

    const availableLogs = state.workLogs.filter((l) => l.customerId === customerId && l.settlementId === null);
    const customerOptions = state.customers.map((c) => `<option value="${c.id}" ${c.id === customerId ? 'selected' : ''}>${c.name}</option>`).join('');

    return `
      <main class="main">
        <section class="section">
          <div class="row">
            <select id="settlementCustomer" class="select">${customerOptions || '<option value="">Geen klanten</option>'}</select>
          </div>
        </section>
        <section class="section">
          ${availableLogs.length ? availableLogs.map((log) => `<label class="row"><span>${log.date} · ⏱ ${durationLabel(logMinutes(log, true))}</span><input type="checkbox" data-action="pick-log" data-id="${log.id}" ${runtime.draft.selectedLogIds.has(log.id) ? 'checked' : ''}></label>`).join('') : '<div class="row"><span class="helper">Geen losse logs voor deze klant.</span></div>'}
          <div class="row"><button class="button" data-action="create-settlement">Maak afrekening</button></div>
        </section>
      </main>
    `;
  }

  function renderSettlementDetail(settlementId) {
    const s = settlementById(settlementId);
    if (!s) return '<main class="main"><p>Afrekening niet gevonden.</p></main>';

    const customer = customerById(s.customerId);
    const logs = s.logIds.map(logById).filter(Boolean);
    const preview = previewSettlement(s);

    const labor = s.status === 'open' ? preview.labor : s.labor;
    const items = s.status === 'open' ? preview.items : s.items;
    const total = round2(Number(labor.inc) + Number(items.inc));

    const paidIcons = s.status === 'open'
      ? ''
      : `${s.payment.invoiceInc > 0 ? `<button class="icon-btn ${s.paid.invoice ? 'status-paid' : 'status-open'}" data-action="toggle-paid" data-id="${s.id}" data-type="invoice">💳</button>` : ''}${s.payment.cashInc > 0 ? `<button class="icon-btn ${s.paid.cash ? 'status-paid' : 'status-open'}" data-action="toggle-paid" data-id="${s.id}" data-type="cash">🪙</button>` : ''}`;

    return `
      <main class="main">
        <section class="section">
          <button class="row" data-action="open-customer" data-id="${customer?.id || ''}"><span>👤 ${customer?.name || 'Onbekend'}</span><span class="${s.status === 'paid' ? 'status-paid' : s.status === 'open' ? 'status-open' : ''}">${s.status}</span></button>
        </section>

        <section class="section">
          <div class="section-head">Logs</div>
          ${logs.length ? logs.map((log) => `<div class="row"><button class="ghost-btn" data-action="open-log" data-id="${log.id}">${log.date} · ⏱ ${durationLabel(logMinutes(log, true))}</button>${state.ui.editMode ? `<button class="small-btn warn" data-action="remove-log" data-sid="${s.id}" data-id="${log.id}">−</button>` : ''}</div>`).join('') : '<div class="row"><span class="helper">Geen logs gekoppeld.</span></div>'}
        </section>

        <section class="section">
          <div class="section-head">Berekening</div>
          <div class="row"><span>Arbeid (${labor.minutes} min)</span><span>${money(labor.inc)}</span></div>
          <div class="row"><span>Items</span><span>${money(items.inc)}</span></div>
          <div class="row"><strong>Totaal incl.</strong><strong>${money(total)}</strong></div>
          ${s.status === 'open' ? `<div class="row"><button class="button" data-action="calculate" data-id="${s.id}">🧮</button></div>` : ''}
        </section>

        ${s.status !== 'open' ? `
        <section class="section">
          <div class="section-head">Payment split</div>
          <div class="row"><label>🪙</label><input id="cashInc" class="input" type="number" step="0.01" value="${s.payment.cashInc}"></div>
          <div class="row"><label>💳</label><input id="invoiceInc" class="input" type="number" step="0.01" value="${s.payment.invoiceInc}"></div>
          <div class="row"><button class="button secondary" data-action="save-split" data-id="${s.id}">Opslaan split</button></div>
          ${runtime.draft.settlementError ? `<div class="row"><span class="error">${runtime.draft.settlementError}</span></div>` : ''}
        </section>

        <section class="section">
          <div class="section-head">Paid</div>
          <div class="row"><div class="inline-icons">${paidIcons || '<span class="helper">Geen betaaltypes</span>'}</div></div>
        </section>
        ` : ''}
      </main>
    `;
  }

  function renderMeerRoot() {
    return `
      <main class="main">
        <section class="section">
          <button class="row" data-action="open-screen" data-screen="CustomerList">👤 Klanten <span>›</span></button>
          <button class="row" data-action="open-screen" data-screen="ProductList">📦 Producten <span>›</span></button>
          <button class="row" data-action="open-screen" data-screen="Settings">⚙️ Instellingen <span>›</span></button>
          <button class="row" data-action="open-screen" data-screen="Backup">💾 Backup <span>›</span></button>
        </section>
      </main>
    `;
  }

  function renderCustomerList() {
    return `
      <main class="main">
        <section class="section">
          ${state.customers.length ? state.customers.map((c) => {
            const logs = state.workLogs.filter((l) => l.customerId === c.id).length;
            const settlements = state.settlements.filter((s) => s.customerId === c.id).length;
            return `<button class="row" data-action="open-customer" data-id="${c.id}"><div class="row-col"><div>${c.name}</div><div class="row-sub">${logs} logs · ${settlements} afrekeningen</div></div><span>›</span></button>`;
          }).join('') : '<div class="row"><span class="helper">Nog geen klanten.</span></div>'}
        </section>
      </main>
    `;
  }

  function renderCustomerDetail(customerId) {
    const c = customerById(customerId);
    if (!c) return '<main class="main"><p>Klant niet gevonden.</p></main>';

    const logs = state.workLogs.filter((log) => log.customerId === c.id);
    const settlements = state.settlements.filter((st) => st.customerId === c.id);

    return `
      <main class="main">
        <section class="section">
          <div class="row"><input id="custName" class="input" value="${c.name}"></div>
          <div class="row"><textarea id="custNote">${c.note || ''}</textarea></div>
          <div class="row"><button class="button secondary" data-action="save-customer" data-id="${c.id}">Opslaan</button></div>
        </section>

        <section class="section">
          <div class="section-head">Logs</div>
          ${logs.length ? logs.map((log) => `<button class="row" data-action="open-log" data-id="${log.id}">${log.date}<span>›</span></button>`).join('') : '<div class="row"><span class="helper">Geen logs</span></div>'}
        </section>

        <section class="section">
          <div class="section-head">Afrekeningen</div>
          ${settlements.length ? settlements.map((st) => `<button class="row" data-action="open-settlement" data-id="${st.id}">${dateLabel(st.createdAt)}<span>›</span></button>`).join('') : '<div class="row"><span class="helper">Geen afrekeningen</span></div>'}
        </section>
      </main>
    `;
  }

  function renderProductList() {
    return `
      <main class="main">
        <section class="section">
          ${state.products.length ? state.products.map((p) => `<button class="row" data-action="open-product" data-id="${p.id}"><span>${p.name}</span><span>${money(p.unitPrice)} ›</span></button>`).join('') : '<div class="row"><span class="helper">Nog geen producten.</span></div>'}
          <div class="row"><input id="newProductName" class="input" placeholder="Naam"><input id="newProductPrice" class="input" type="number" step="0.01" placeholder="Prijs"><button class="button secondary" data-action="new-product">+</button></div>
        </section>
      </main>
    `;
  }

  function renderProductDetail(productId) {
    const p = productById(productId);
    if (!p) return '<main class="main"><p>Product niet gevonden.</p></main>';

    return `
      <main class="main">
        <section class="section">
          <div class="row"><input id="prodName" class="input" value="${p.name}"></div>
          <div class="row"><input id="prodPrice" class="input" type="number" step="0.01" value="${p.unitPrice}"></div>
          <div class="row"><button class="button secondary" data-action="save-product" data-id="${p.id}">Opslaan</button><button class="button warn" data-action="delete-product" data-id="${p.id}">Verwijder</button></div>
        </section>
      </main>
    `;
  }

  function renderSettings() {
    return `
      <main class="main">
        <section class="section">
          <div class="row"><span>Uurtarief</span><input id="hourlyRate" class="input" type="number" step="0.01" value="${state.settings.hourlyRate}"></div>
          <div class="row"><span>BTW %</span><input id="vatPercent" class="input" type="number" step="0.01" value="${state.settings.vatPercent}"></div>
          <div class="row"><button class="button secondary" data-action="save-settings">Opslaan</button></div>
        </section>

        <section class="section">
          <div class="row"><button class="button secondary" data-action="fill-demo">Vul demo data</button><button class="button warn" data-action="clear-demo">Wis demo data</button></div>
          <div class="row"><button class="button warn" data-action="reset-all">Reset alles</button></div>
        </section>
      </main>
    `;
  }

  function renderBackup() {
    return `
      <main class="main">
        <section class="section">
          <div class="row"><button class="button secondary" data-action="export-json">Export JSON</button></div>
          <div class="row"><input id="importFile" class="input" type="file" accept="application/json"></div>
          <div class="row"><button class="button" data-action="import-json">Import JSON</button></div>
        </section>
      </main>
    `;
  }

  function renderScreen() {
    const current = getCurrentScreen();
    const id = current.params?.id;

    if (current.screen === 'WorkRoot') return renderWorkRoot();
    if (current.screen === 'WorkLogDetail') return renderWorkLogDetail(id);
    if (current.screen === 'GeldRoot') return renderGeldRoot();
    if (current.screen === 'NewSettlement') return renderNewSettlement();
    if (current.screen === 'SettlementDetail') return renderSettlementDetail(id);
    if (current.screen === 'MeerRoot') return renderMeerRoot();
    if (current.screen === 'CustomerList') return renderCustomerList();
    if (current.screen === 'CustomerDetail') return renderCustomerDetail(id);
    if (current.screen === 'ProductList') return renderProductList();
    if (current.screen === 'ProductDetail') return renderProductDetail(id);
    if (current.screen === 'Settings') return renderSettings();
    if (current.screen === 'Backup') return renderBackup();

    return '<main class="main"><p>Onbekend scherm.</p></main>';
  }

  function renderTabbar() {
    return `<nav class="tabbar">
      <button class="tab-btn ${state.ui.tab === 'werk' ? 'active' : ''}" data-action="tab" data-tab="werk">WERK</button>
      <button class="tab-btn ${state.ui.tab === 'geld' ? 'active' : ''}" data-action="tab" data-tab="geld">GELD</button>
      <button class="tab-btn ${state.ui.tab === 'meer' ? 'active' : ''}" data-action="tab" data-tab="meer">MEER</button>
    </nav>`;
  }

  function hydrateFilterInputs() {
    const p = document.getElementById('filterPeriod');
    const s = document.getElementById('filterStatus');
    const o = document.getElementById('filterSort');
    if (p) p.value = runtime.filters.period;
    if (s) s.value = runtime.filters.status;
    if (o) o.value = runtime.filters.sort;
  }

  function render() {
    APP.innerHTML = `${renderTopbar()}${renderScreen()}${renderTabbar()}`;
    hydrateFilterInputs();
  }

  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;

    const action = target.dataset.action;

    if (action === 'tab') return resetTabStack(target.dataset.tab);
    if (action === 'back') return pop();

    if (action === 'open-screen') return push(target.dataset.screen, {});
    if (action === 'open-log') return push('WorkLogDetail', { id: target.dataset.id });
    if (action === 'open-settlement') return push('SettlementDetail', { id: target.dataset.id });
    if (action === 'open-customer') return push('CustomerDetail', { id: target.dataset.id });
    if (action === 'open-product') return push('ProductDetail', { id: target.dataset.id });

    if (action === 'toggle-edit') {
      return setState((s) => ({ ...s, ui: { ...s.ui, editMode: !s.ui.editMode } }));
    }

    if (action === 'pick-customer') {
      runtime.draft.selectedCustomerId = target.dataset.id;
      return render();
    }

    if (action === 'new-customer') return createCustomer(document.getElementById('newCustomerName')?.value || '');
    if (action === 'new-product') return createProduct(document.getElementById('newProductName')?.value || '', document.getElementById('newProductPrice')?.value || 0);

    if (action === 'start') return startTimer();
    if (action === 'pause') return pauseTimer();
    if (action === 'resume') return resumeTimer();
    if (action === 'stop') return stopTimer();

    if (action === 'save-log-note') {
      const note = document.getElementById('logNote')?.value || '';
      return updateLog(target.dataset.id, { note, updatedAt: now() });
    }

    if (action === 'add-item') {
      const productId = document.getElementById('itemProduct')?.value;
      const qty = document.getElementById('itemQty')?.value;
      return addItemToLog(target.dataset.id, productId, qty);
    }

    if (action === 'create-settlement') {
      const customerId = document.getElementById('settlementCustomer')?.value || '';
      return createSettlement(customerId, [...runtime.draft.selectedLogIds]);
    }

    if (action === 'calculate') return calculateSettlement(target.dataset.id);

    if (action === 'save-split') {
      const cash = document.getElementById('cashInc')?.value || 0;
      const invoice = document.getElementById('invoiceInc')?.value || 0;
      return updatePaymentSplit(target.dataset.id, cash, invoice);
    }

    if (action === 'toggle-paid') return togglePaid(target.dataset.id, target.dataset.type);
    if (action === 'remove-log') return removeLogFromSettlement(target.dataset.sid, target.dataset.id);

    if (action === 'save-customer') {
      const id = target.dataset.id;
      const name = document.getElementById('custName')?.value || '';
      const note = document.getElementById('custNote')?.value || '';
      return setState((s) => ({ ...s, customers: s.customers.map((c) => (c.id === id ? { ...c, name: name.trim(), note } : c)) }));
    }

    if (action === 'save-product') {
      const id = target.dataset.id;
      const name = document.getElementById('prodName')?.value || '';
      const unitPrice = Number(document.getElementById('prodPrice')?.value || 0);
      return setState((s) => ({ ...s, products: s.products.map((p) => (p.id === id ? { ...p, name: name.trim(), unitPrice } : p)) }));
    }

    if (action === 'delete-product') {
      if (!confirm('Verwijder product?')) return;
      const id = target.dataset.id;
      return setState((s) => ({ ...s, products: s.products.filter((p) => p.id !== id) }));
    }

    if (action === 'save-settings') {
      const hourlyRate = Number(document.getElementById('hourlyRate')?.value || 38);
      const vatPercent = Number(document.getElementById('vatPercent')?.value || 21);
      return setState((s) => ({ ...s, settings: { ...s.settings, hourlyRate, vatPercent } }));
    }

    if (action === 'fill-demo') return fillDemoData();
    if (action === 'clear-demo') return clearDemoData();
    if (action === 'reset-all') return resetEverything();

    if (action === 'export-json') return exportBackup();
    if (action === 'import-json') {
      const file = document.getElementById('importFile')?.files?.[0];
      if (file) importBackup(file);
    }
  });

  document.addEventListener('change', (event) => {
    const el = event.target;

    if (el.id === 'filterPeriod' || el.id === 'filterStatus' || el.id === 'filterSort') {
      runtime.filters = {
        period: document.getElementById('filterPeriod')?.value || '30d',
        status: document.getElementById('filterStatus')?.value || 'alles',
        sort: document.getElementById('filterSort')?.value || 'desc'
      };
      return render();
    }

    if (el.id === 'settlementCustomer') {
      runtime.draft.settlementCustomerId = el.value;
      runtime.draft.selectedLogIds.clear();
      return render();
    }

    if (el.dataset.action === 'pick-log') {
      if (el.checked) runtime.draft.selectedLogIds.add(el.dataset.id);
      else runtime.draft.selectedLogIds.delete(el.dataset.id);
      return;
    }
  });

  document.addEventListener('touchstart', (event) => {
    if (state.ui.navStack.length <= 1) return;
    const t = event.touches[0];
    if (t.clientX > 28) return;
    runtime.swipe = { x: t.clientX, y: t.clientY, t: now() };
  }, { passive: true });

  document.addEventListener('touchend', (event) => {
    const s = runtime.swipe;
    if (!s.t) return;
    const t = event.changedTouches[0];
    const dx = t.clientX - s.x;
    const dy = Math.abs(t.clientY - s.y);
    const dt = now() - s.t;
    const velocity = dx / Math.max(dt, 1);

    if (dy < 90 && (dx > 60 || velocity > 0.35)) pop();
    runtime.swipe = { x: 0, y: 0, t: 0 };
  }, { passive: true });

  setInterval(() => {
    if (activeRunningLog() && getCurrentScreen().screen === 'WorkRoot') render();
  }, 1000);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => null);
    });
  }

  render();
})();
