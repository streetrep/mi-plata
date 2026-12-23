import * as F from './core.js';
import * as Store from './store.js';

let S, view = 'inicio', sub = {}, filters = {}, stat = { period: 'mes' };
const $ = s => document.querySelector(s);
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => crypto.randomUUID();
const money = n => F.formatMoney(n, S.settings.currency);
const fdate = d => { const [y, m, dd] = d.split('-'); return S.settings.dateFormat === 'iso' ? d : S.settings.dateFormat === 'mdy' ? `${m}/${dd}/${y}` : `${dd}/${m}/${y}`; };
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const byId = (col, id) => S[col].find(x => x.id === id);
const nameOf = (col, id) => byId(col, id)?.name || '';
const opts = (col, empty = '—', f = () => true) => () => [['', empty], ...S[col].filter(f).map(x => [x.id, x.name])];
const pockets = () => [['', '—'], ...S.goals.map(g => [g.id, 'Meta: ' + g.name]), ...S.envelopes.map(e => [e.id, 'Sobre: ' + e.name])];

function toast(msg) { const t = $("#toast"); t.textContent = msg; try { t.hidePopover(); } catch {} try { t.showPopover(); } catch {} t.classList.add("on"); clearTimeout(t._h); t._h = setTimeout(() => { t.classList.remove("on"); try { t.hidePopover(); } catch {} }, 3500); }
async function commit(next) {
  await Store.save(next); // primero se guarda; si falla, la pantalla no cambia
  S = next; render();
}
const apply = fn => commit(F.change(S, fn));
const guard = async fn => { try { await fn(); } catch (e) { toast(e.message || 'No se pudo guardar'); } };

/* ---------- formularios ---------- */
function sheet(html) { const d = $('#sheet'); d.innerHTML = `<div class="grab"></div>${html}`; if (!d.open) d.showModal(); }
const close = () => $('#sheet').close();
const toInput = (n, cur) => n == null || n === '' ? '' : F.formatMoney(n, cur).replace('$', '');

function fieldHtml([k, label, type, extra], v) {
  const id = `f_${k}`;
  if (type === 'select') return `<label>${label}<select id="${id}" name="${k}">${extra().map(([val, t]) => `<option value="${esc(val)}" ${String(v ?? '') === String(val) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  if (type === 'check') return `<label class="row">${label}<input type="checkbox" name="${k}" ${v !== false ? 'checked' : ''}></label>`;
  if (type === 'area') return `<label>${label}<textarea name="${k}" rows="2">${esc(v)}</textarea></label>`;
  if (type === 'money') return `<label>${label}<input name="${k}" inputmode="${extra?.signed ? 'text' : 'decimal'}" value="${esc(toInput(v, S.settings.currency))}" placeholder="0" class="money"></label>`;
  if (type === 'image') return `<label>${label}<input type="file" accept="image/*" name="${k}"></label>`;
  return `<label>${label}<input type="${type}" name="${k}" value="${esc(v)}" ${type === 'number' ? 'min="0"' : ''}></label>`;
}
const shrink = file => new Promise((ok, no) => {
  const img = new Image();
  img.onload = () => { const k = Math.min(1, 600 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src); ok(c.toDataURL('image/jpeg', .8)); };
  img.onerror = () => no(new Error('Imagen no válida')); img.src = URL.createObjectURL(file);
});
async function readForm(form, fields, initial) {
  const out = { ...initial };
  for (const [k, label, type, extra] of fields) {
    const el = form.elements[k];
    if (type === 'check') out[k] = el.checked;
    else if (type === 'image') { if (el.files[0]) out[k] = await shrink(el.files[0]); }
    else if (type === 'money') {
      if (!el.value.trim()) { out[k] = extra?.optional ? null : 0; continue; }
      const n = F.parseAmount(el.value, S.settings.currency);
      if (n === null || (n < 0 && !extra?.signed)) throw new Error(`Cantidad no válida en "${label}"`);
      out[k] = n;
    } else if (type === 'number') out[k] = Number(el.value) || 0;
    else out[k] = el.value.trim();
    if (extra?.required && !out[k]) throw new Error(`Falta: ${label}`);
  }
  return out;
}
function form(title, fields, initial, onSave, onDelete) {
  sheet(`<form novalidate><h2>${title}</h2>${fields.map(f => fieldHtml(f, initial[f[0]])).join('')}
    <button class="primary">Guardar</button>${onDelete ? '<button type="button" class="danger" id="del">Eliminar</button>' : ''}
    <button type="button" class="ghost" data-act="close">Cancelar</button></form>`);
  const f = $('#sheet form');
  let busy = false;
  f.onsubmit = e => { e.preventDefault(); if (busy) return; busy = true; guard(async () => { await onSave(await readForm(f, fields, initial)); close(); }).finally(() => busy = false); };
  if (onDelete) $('#del').onclick = () => { if (confirm('¿Eliminar? No se puede deshacer.')) guard(async () => { await onDelete(); close(); }); };
}

const R = { required: true }, O = { optional: true };
const ENTITY = {
  accounts: ['Cuenta', [['name', 'Nombre', 'text', R], ['type', 'Tipo', 'select', () => [['banco', 'Banco'], ['cuentarut', 'CuentaRUT'], ['efectivo', 'Efectivo'], ['inversion', 'Plataforma de inversión'], ['credito', 'Crédito (puede ser negativa)'], ['otra', 'Otra']]], ['initial', 'Saldo inicial', 'money', { signed: true }], ['description', 'Descripción', 'text']]],
  categories: ['Categoría', [['name', 'Nombre', 'text', R], ['icon', 'Icono (un emoji)', 'text'], ['color', 'Color', 'color'], ['kind', 'Tipo', 'select', () => [['gasto', 'Gasto'], ['ingreso', 'Ingreso']]], ['parentId', 'Es subcategoría de', 'select', opts('categories', 'Ninguna', c => !c.parentId)], ['budget', 'Presupuesto mensual (opcional)', 'money', O], ['description', 'Descripción', 'text'], ['active', 'Activa', 'check']]],
  envelopes: ['Sobre', [['name', 'Nombre', 'text', R], ['kind', 'Uso', 'select', () => [['sobre', 'Dinero reservado'], ['capital', 'Capital disponible para negocios']]], ['note', 'Propósito', 'text']]],
  goals: ['Meta', [['name', 'Nombre', 'text', R], ['target', 'Cantidad objetivo', 'money', R], ['deadline', 'Fecha límite', 'date'], ['priority', 'Prioridad', 'select', () => [['media', 'Media'], ['alta', 'Alta'], ['baja', 'Baja']]], ['status', 'Estado', 'select', () => [['activa', 'Activa'], ['pausada', 'Pausada'], ['cumplida', 'Cumplida']]], ['description', 'Descripción', 'area'], ['image', 'Imagen (opcional)', 'image']]],
  investments: ['Inversión', [['name', 'Activo', 'text', R], ['platform', 'Plataforma', 'text'], ['initial', 'Capital ya aportado antes de usar la app', 'money']]],
  businesses: ['Negocio', [['name', 'Nombre', 'text', R], ['description', 'Descripción', 'area'], ['status', 'Estado', 'select', () => [['activo', 'Activo'], ['idea', 'Idea'], ['pausado', 'Pausado'], ['cerrado', 'Cerrado']]]]],
  debts: ['Deuda', [['name', 'Nombre', 'text', R], ['creditor', 'Acreedor', 'text'], ['original', 'Monto original', 'money', R], ['paidBefore', 'Ya pagado antes de usar la app', 'money'], ['installment', 'Valor de la cuota', 'money'], ['frequency', 'Frecuencia', 'select', () => [['mensual', 'Mensual'], ['quincenal', 'Quincenal'], ['semanal', 'Semanal'], ['unica', 'Pago único']]], ['count', 'Cantidad de cuotas', 'number'], ['paidCountBefore', 'Cuotas ya pagadas antes', 'number'], ['nextDue', 'Próximo vencimiento', 'date']]],
  events: ['Evento', [['title', 'Título', 'text', R], ['type', 'Tipo', 'select', () => [['payment', 'Pago pendiente'], ['income', 'Ingreso programado'], ['other', 'Otro']]], ['amount', 'Cantidad (opcional)', 'money', O], ['date', 'Fecha', 'date', R], ['repeat', 'Se repite', 'select', () => [['none', 'No'], ['weekly', 'Cada semana'], ['biweekly', 'Cada 14 días'], ['monthly', 'Cada mes']]]]]
};
const REFS = { accounts: ['accountId', 'toAccountId'], categories: ['categoryId'], envelopes: ['envelopeId'], goals: ['envelopeId'], investments: ['investmentId'], businesses: ['businessId'], debts: ['debtId'], events: [] };

function edit(col, id, preset = {}) {
  const old = byId(col, id);
  const defaults = { categories: { color: '#5e5ce6', kind: 'gasto', active: true }, events: { date: F.today(), repeat: 'none', type: 'payment' } }[col] || {};
  form(`${old ? 'Editar' : 'Crear'} ${ENTITY[col][0].toLowerCase()}`, ENTITY[col][1], old || { id: uid(), createdAt: F.today(), ...defaults, ...preset },
    v => { if (col === 'categories' && (v.parentId === v.id || (v.parentId && S.categories.some(c => c.parentId === v.id)))) throw new Error('Solo hay un nivel de subcategorías');
      return apply(s => { const i = s[col].findIndex(x => x.id === v.id); if (i >= 0) s[col][i] = v; else s[col].push(v); }); },
    old && (() => {
      if (S.movements.some(m => REFS[col].some(k => m[k] === id))) throw new Error('Tiene movimientos en el historial: cámbiale el estado en vez de borrar');
      if (col === 'categories' && S.categories.some(c => c.parentId === id)) throw new Error('Primero borra sus subcategorías');
      return apply(s => { s[col] = s[col].filter(x => x.id !== id); });
    }));
}

function movementForm(preset = {}, onDone) {
  const old = preset.id ? byId('movements', preset.id) : null;
  const m = old ? { ...old } : { id: uid(), ts: Date.now(), type: 'expense', date: F.today(), accountId: S.accounts[0]?.id, ...preset };
  if (!S.accounts.length && !S.goals.length) { toast('Primero crea una cuenta'); return edit('accounts'); }
  const draw = () => {
    const t = m.type;
    const acc = l => ['accountId', l, 'select', opts('accounts')];
    const fields = [['amount', 'Cantidad', 'money', R],
      ...(['income', 'divest'].includes(t) ? [acc('Cuenta de destino')] : ['save', 'unsave'].includes(t) ? [] : [acc('Cuenta de origen')]),
      ...(t === 'transfer' ? [['toAccountId', 'Cuenta de destino', 'select', opts('accounts')]] : []),
      ...(['income', 'expense'].includes(t) ? [['categoryId', 'Categoría', 'select', opts('categories', 'Sin categoría', c => c.kind === (t === 'income' ? 'ingreso' : 'gasto') && (c.active !== false || c.id === m.categoryId))]] : []),
      ...(['save', 'unsave'].includes(t) ? [['envelopeId', 'Meta o sobre', 'select', pockets]] : []),
      ...(t === 'expense' ? [['envelopeId', 'Pagar con dinero reservado (opcional)', 'select', pockets]] : []),
      ...(['invest', 'divest'].includes(t) ? [['investmentId', 'Inversión', 'select', opts('investments')]] : []),
      ...(t === 'debt' ? [['debtId', 'Deuda', 'select', opts('debts')]] : []),
      ['desc', 'Descripción', 'text'], ['date', 'Fecha', 'date', R],
      ...(['income', 'expense'].includes(t) && S.businesses.length ? [['businessId', 'Negocio (si corresponde)', 'select', opts('businesses', 'Personal')]] : []),
      ...(t === 'expense' && S.businesses.length ? [['isCapital', 'Es inversión de capital en el negocio', 'select', () => [['', 'No'], ['1', 'Sí']]]] : []),
      ['notes', 'Notas', 'area'], ['tags', 'Etiquetas (separadas por coma)', 'text']];
    const chips = Object.entries(F.TYPES).map(([k, l]) => `<button type="button" class="chip ${k === t ? 'on' : ''}" data-type="${k}">${l}</button>`).join('');
    form(old ? 'Editar movimiento' : 'Nuevo movimiento', fields, { ...m, isCapital: m.isCapital ? '1' : '' }, async v => {
      v.isCapital = !!(v.isCapital && v.businessId);
      for (const k of ['envelopeId', 'businessId', 'categoryId', 'investmentId', 'debtId', 'toAccountId', 'accountId']) if (!fields.some(f => f[0] === k)) delete v[k];
      const next = F.saveMovement(S, v);
      if (F.isDuplicate(S, v) && !confirm('Ya hay un movimiento igual ese día. ¿Guardar de todas formas?')) throw new Error('No se guardó el duplicado');
      if (onDone) onDone(next);
      await commit(next);
    }, old && (() => apply(s => { s.movements = s.movements.filter(x => x.id !== old.id); })));
    $('#sheet h2').insertAdjacentHTML('afterend', `<div class="chips">${chips}</div>`);
    $('#sheet .chips').onclick = e => {
      const k = e.target.dataset.type; if (!k) return;
      const f = $('#sheet form');
      for (const el of f.elements) if (el.name === 'amount') m.amount = F.parseAmount(el.value, S.settings.currency) ?? m.amount; else if (el.name && el.name !== 'isCapital') m[el.name] = el.value;
      m.type = k; delete m.envelopeId; delete m.categoryId; draw();
    };
    if (!old) f_amount();
  };
  const f_amount = () => setTimeout(() => $('#sheet input[name=amount]')?.focus(), 60);
  draw();
}

/* ---------- componentes ---------- */
const empty = (icon, text, act, label) => `<div class="empty"><div>${icon}</div><p>${text}</p>${act ? `<button class="primary small" data-act="${act}">${label}</button>` : ''}</div>`;
const head = (title, act) => `<div class="head"><h3>${title}</h3>${act ? `<button class="link" data-act="${act}">Agregar</button>` : ''}</div>`;
const bar = (pct, color) => `<div class="bar"><i style="width:${Math.max(0, Math.min(100, pct))}%;background:${color || (pct > 100 ? 'var(--red)' : 'var(--accent)')}"></i></div>`;
const row = (icon, title, subt, right, act, cls = '') => `<button class="item" data-act="${act}"><span class="ic">${icon}</span><span class="tx"><b>${esc(title)}</b><small>${esc(subt)}</small></span><span class="am ${cls}">${right}</span></button>`;
const tabs = (key, list) => { sub[key] ??= list[0][0]; return `<div class="seg">${list.map(([k, l]) => `<button class="${sub[key] === k ? 'on' : ''}" data-act="sub:${key}:${k}">${l}</button>`).join('')}</div>`; };
const ICON = { income: '↓', expense: '↑', transfer: '⇄', save: '◎', unsave: '◌', invest: '↗', divest: '↙', debt: '✓' };
function movRow(m) {
  const c = byId('categories', m.categoryId);
  const plus = ['income', 'divest'].includes(m.type), minus = ['expense', 'debt', 'invest'].includes(m.type);
  const where = nameOf('debts', m.debtId) || nameOf('investments', m.investmentId) || nameOf('goals', m.envelopeId) || nameOf('envelopes', m.envelopeId) || c?.name || F.TYPES[m.type];
  return row(c?.icon || ICON[m.type], m.desc || where, `${fdate(m.date)} · ${where}`, (plus ? '+' : minus ? '−' : '') + money(m.amount), `mov:${m.id}`, plus ? 'pos' : '');
}
function barsChart(data, keys) {
  const max = Math.max(1, ...data.flatMap(d => keys.map(k => Math.abs(d[k[0]]))));
  return `<div class="chart">${data.map(d => `<button class="col" data-act="tip:${esc(MONTHS[+d.month.slice(5) - 1] + ': ' + keys.map(k => k[1] + ' ' + money(d[k[0]])).join(' · '))}"><span class="bars">${keys.map(k => `<i style="height:${Math.abs(d[k[0]]) / max * 100}%;background:${d[k[0]] < 0 ? 'var(--red)' : k[2]}"></i>`).join('')}</span><small>${MONTHS[+d.month.slice(5) - 1]}</small></button>`).join('')}</div><p class="tip">Toca un mes para ver los montos</p>`;
}
const hasHistory = () => S.movements.length > 0;

function upcoming(from, to) {
  const list = [];
  for (const e of S.events) for (const d of F.occurrences(e, from, to)) list.push({ date: d, title: e.title, amount: e.amount, act: `confirm:${e.id}:${d}`, kind: e.type });
  const c = F.compute(S);
  for (const d of S.debts) if (d.nextDue && c.debts[d.id].balance > 0) {
    const step = S.movements.filter(m => m.debtId === d.id).length;
    const due = d.frequency === 'semanal' ? F.addDays(d.nextDue, 7 * step) : d.frequency === 'quincenal' ? F.addDays(d.nextDue, 14 * step) : d.frequency === 'unica' ? d.nextDue : F.addMonths(d.nextDue, step);
    if (due <= to) list.push({ date: due, title: 'Cuota ' + d.name, amount: Math.min(d.installment || c.debts[d.id].balance, c.debts[d.id].balance), act: `paydebt:${d.id}`, kind: 'payment' });
  }
  for (const g of S.goals) if (g.deadline && g.status === 'activa' && g.deadline >= from && g.deadline <= to) list.push({ date: g.deadline, title: 'Plazo meta: ' + g.name, act: `edit:goals:${g.id}`, kind: 'other' });
  return list.sort((a, b) => a.date.localeCompare(b.date));
}
const upRow = u => row(u.kind === 'income' ? '↓' : u.kind === 'payment' ? '!' : '★', u.title, (u.date < F.today() ? 'Vencido · ' : 'Previsto · ') + fdate(u.date), u.amount ? money(u.amount) : '', u.act, u.date < F.today() ? 'neg' : '');

/* ---------- pantallas ---------- */
const CARDS = [['totalRegistered', 'Total registrado'], ['available', 'Disponible'], ['inAccounts', 'En cuentas'], ['totalReserved', 'Reservado'], ['savings', 'Ahorro en metas'], ['investments', 'Inversiones'], ['debtTotal', 'Deudas'], ['netWorth', 'Patrimonio']];
const VIEWS = {
  inicio() {
    const c = F.compute(S), f = F.flows(S, F.range('mes')), today = F.today();
    const show = k => !S.settings.hidden.includes(k);
    const next = S.settings.reminders ? upcoming('2000-01-01', F.addDays(today, 30)).slice(0, 5) : [];
    const recent = [...S.movements].sort((a, b) => b.date.localeCompare(a.date) || b.ts - a.ts).slice(0, 5);
    const goals = S.goals.filter(g => g.status === 'activa').slice(0, 3);
    return `<header><h1>${esc(S.settings.appName)}</h1><div><button class="round" data-act="go:stats">◔</button><button class="round" data-act="go:calendar">▦</button></div></header>
    ${show('netWorth') ? `<section class="hero"><small>Patrimonio estimado</small><strong>${money(c.netWorth)}</strong><span>Disponible ${money(c.available)}</span></section>` : ''}
    <div class="grid">${CARDS.filter(([k]) => k !== 'netWorth' && show(k)).map(([k, l]) => `<div class="metric"><small>${l}</small><b>${money(c[k])}</b></div>`).join('')}</div>
    ${!S.accounts.length ? empty('👋', 'Parte creando tu primera cuenta con su saldo actual. Aquí no hay datos inventados.', 'new:accounts', 'Crear cuenta') : ''}
    ${show('flows') ? `<div class="grid"><div class="metric"><small>Ingresos del mes</small><b class="pos">${money(f.income)}</b></div><div class="metric"><small>Gastos del mes</small><b>${money(f.expense)}</b></div></div>` : ''}
    ${show('chart') ? `${head('Evolución')}<section>${hasHistory() ? barsChart(F.series(S), [['income', 'Ingresos', 'var(--green)'], ['expense', 'Gastos', 'var(--accent)']]) : empty('📈', 'El gráfico aparece cuando registres movimientos.')}</section>` : ''}
    ${show('upcoming') && next.length ? `${head('Próximos')}<section>${next.map(upRow).join('')}</section>` : ''}
    ${show('goals') && goals.length ? `${head('Objetivos')}<section>${goals.map(goalCard).join('')}</section>` : ''}
    ${show('recent') ? `${head('Actividad reciente')}<section>${recent.map(movRow).join('') || empty('🧾', 'Sin movimientos todavía.', 'newmov', 'Registrar')}</section>` : ''}`;
  },
  movimientos() {
    return `<header><h1>Movimientos</h1></header>
    <input id="q" type="search" placeholder="Buscar descripción, nota o etiqueta" value="${esc(filters.q)}">
    <div class="filters"><select data-f="type">${[['', 'Todo tipo'], ...Object.entries(F.TYPES)].map(([k, l]) => `<option value="${k}" ${filters.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select data-f="cat">${opts('categories', 'Toda categoría')().map(([k, l]) => `<option value="${k}" ${filters.cat === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
    <input type="date" data-f="from" value="${filters.from || ''}" aria-label="Desde"><input type="date" data-f="to" value="${filters.to || ''}" aria-label="Hasta"></div>
    <section id="movlist">${movList()}</section>`;
  },
  presupuestos() {
    const t = tabs('pres', [['cat', 'Categorías'], ['env', 'Sobres'], ['dist', 'Distribución']]), c = F.compute(S);
    let body;
    if (sub.pres === 'cat') {
      const r = F.range('mes');
      const item = c2 => { const spent = F.categorySpent(S, c2.id, r), has = c2.budget > 0; return `<button class="card ${c2.parentId ? 'child' : ''} ${c2.active === false ? 'off' : ''}" data-act="edit:categories:${c2.id}"><div class="line"><b>${esc(c2.icon || '•')} ${esc(c2.name)}</b><span>${c2.kind === 'ingreso' ? 'Ingreso' : money(spent) + (has ? ' / ' + money(c2.budget) : '')}</span></div>${has ? bar(spent * 100 / c2.budget, spent > c2.budget ? 'var(--red)' : c2.color) + `<small>${spent > c2.budget ? 'Excedido en ' + money(spent - c2.budget) : 'Quedan ' + money(c2.budget - spent)} · es un límite, no dinero apartado</small>` : ''}</button>`; };
      body = head('Categorías · gasto de este mes', 'new:categories') + (S.categories.filter(x => !x.parentId).map(p => item(p) + S.categories.filter(x => x.parentId === p.id).map(item).join('')).join('') || empty('🏷️', 'Crea tus categorías. El presupuesto es opcional.', 'new:categories', 'Crear categoría'));
    } else if (sub.pres === 'env') {
      body = head('Sobres · dinero realmente reservado', 'new:envelopes') + (S.envelopes.map(e => pocketCard(e, c)).join('') || empty('✉️', 'Un sobre aparta dinero de tus cuentas para un propósito.', 'new:envelopes', 'Crear sobre'));
    } else {
      const groups = [...new Set(S.distributions.map(d => d.groupId))];
      body = head('Mis distribuciones', 'dist') + (groups.map(g => { const v = S.distributions.filter(d => d.groupId === g), last = v.at(-1);
        return `<div class="card"><div class="line"><b>${esc(last.name)}</b><span>${last.period} · versión ${v.length}</span></div>${last.rules.map(r => `<small>${esc(r.label)}: ${r.mode === 'pct' ? r.value + '%' : money(r.value)}</small>`).join('')}
        <div class="actions"><button data-act="calc:${last.id}">Calcular reparto</button><button data-act="dist:${g}">Editar</button>${v.length > 1 ? `<button data-act="hist:${g}">Historial</button>` : ''}<button data-act="deldist:${g}">Borrar</button></div></div>`; }).join('') || empty('🧮', 'Sin distribución configurada. Créala cuando quieras, con porcentajes o montos.', 'dist', 'Crear distribución'));
    }
    return `<header><h1>Presupuestos</h1></header>${t}${body}`;
  },
  crecimiento() {
    const t = tabs('cre', [['goals', 'Metas'], ['biz', 'Negocios'], ['inv', 'Inversiones'], ['debt', 'Deudas']]), c = F.compute(S);
    let body;
    if (sub.cre === 'goals') body = head('Metas de ahorro', 'new:goals') + (S.goals.map(goalCard).join('') || empty('🎯', 'Crea cualquier objetivo que se te ocurra.', 'new:goals', 'Crear meta'));
    if (sub.cre === 'biz') {
      const cap = S.envelopes.filter(e => e.kind === 'capital');
      body = head('Capital disponible (no invertido)', 'capital') + (cap.map(e => pocketCard(e, c)).join('') || empty('💼', 'Aparta aquí dinero para oportunidades.', 'capital', 'Crear'))
        + head('Negocios', 'new:businesses') + (S.businesses.map(b => { const d = c.biz[b.id]; return `<div class="card"><div class="line"><b>${esc(b.name)}</b><span>${esc(b.status || 'activo')}</span></div><div class="stats"><span><small>Capital invertido</small>${money(d.capital)}</span><span><small>Ingresos</small>${money(d.income)}</span><span><small>Gastos</small>${money(d.costs)}</span><span><small>Beneficio</small><b class="${d.income - d.costs < 0 ? 'neg' : 'pos'}">${money(d.income - d.costs)}</b></span></div><div class="actions"><button data-act="biz:income:${b.id}">+ Ingreso</button><button data-act="biz:expense:${b.id}">+ Gasto</button><button data-act="biz:capital:${b.id}">+ Capital</button><button data-act="history:businessId:${b.id}">Historial</button><button data-act="edit:businesses:${b.id}">Editar</button></div></div>`; }).join('') || empty('🏪', 'Registra tus negocios y mira su ganancia real.', 'new:businesses', 'Crear negocio'));
    }
    if (sub.cre === 'inv') body = head('Inversiones · valores ingresados a mano', 'new:investments') + (S.investments.map(i => { const v = c.investValue[i.id], a = c.invested[i.id], g = v - a, last = i.valuations?.at(-1); return `<div class="card"><div class="line"><b>${esc(i.name)}</b><span>${esc(i.platform)}</span></div><div class="stats"><span><small>Aportado</small>${money(a)}</span><span><small>Valor actual</small>${money(v)}</span><span><small>${g < 0 ? 'Pérdida' : 'Ganancia'}</small><b class="${g < 0 ? 'neg' : 'pos'}">${money(g)}</b></span><span><small>Rentabilidad</small>${a > 0 ? (g * 100 / a).toFixed(1) + '%' : '—'}</span></div><small>${last ? 'Valor actualizado el ' + fdate(last.date) : 'Sin valorización: se muestra lo aportado'}</small><div class="actions"><button data-act="value:${i.id}">Actualizar valor</button><button data-act="inv:invest:${i.id}">Aportar</button><button data-act="inv:divest:${i.id}">Retirar</button><button data-act="history:investmentId:${i.id}">Historial</button><button data-act="edit:investments:${i.id}">Editar</button></div></div>`; }).join('') || empty('🌱', 'Registra tus activos. No se inventan cotizaciones.', 'new:investments', 'Agregar inversión'));
    if (sub.cre === 'debt') body = head('Deudas', 'new:debts') + (S.debts.map(d => { const x = c.debts[d.id]; return `<div class="card"><div class="line"><b>${esc(d.name)}</b><span>${x.balance <= 0 ? 'Pagada ✓' : 'Debes ' + money(x.balance)}</span></div>${bar((d.original - x.balance) * 100 / d.original, 'var(--green)')}<small>${esc(d.creditor)} · original ${money(d.original)}${d.count ? ` · cuota ${x.paidCount}/${d.count}` : ''}${d.installment ? ' de ' + money(d.installment) : ''}</small><div class="actions">${x.balance > 0 ? `<button data-act="paydebt:${d.id}">Confirmar pago</button>` : ''}<button data-act="history:debtId:${d.id}">Historial</button><button data-act="edit:debts:${d.id}">Editar</button></div></div>`; }).join('') || empty('🧘', 'Sin deudas registradas.', 'new:debts', 'Agregar deuda'));
    return `<header><h1>Crecimiento</h1></header>${t}${body}`;
  },
  ajustes() {
    const c = F.compute(S);
    return `<header><h1>Ajustes</h1></header>
    ${head('General')}<section><button class="item" data-act="general"><span class="ic">⚙︎</span><span class="tx"><b>Nombre, moneda, fecha y tema</b><small>${esc(S.settings.appName)} · ${S.settings.currency}</small></span></button><button class="item" data-act="dash"><span class="ic">▤</span><span class="tx"><b>Qué mostrar en Inicio</b></span></button></section>
    ${head('Cuentas', 'new:accounts')}<section>${S.accounts.map(a => row('🏦', a.name, a.description || a.type, money(c.accounts[a.id]), `edit:accounts:${a.id}`)).join('') || empty('🏦', 'Sin cuentas.', 'new:accounts', 'Crear cuenta')}</section>
    ${head('Organizar')}<section>${[['sub:pres:cat', '🏷️', 'Categorías y presupuestos'], ['sub:pres:env', '✉️', 'Sobres'], ['sub:pres:dist', '🧮', 'Distribución'], ['go:calendar', '▦', 'Calendario financiero'], ['go:stats', '◔', 'Estadísticas']].map(([a, i, l]) => `<button class="item" data-act="${a}"><span class="ic">${i}</span><span class="tx"><b>${l}</b></span></button>`).join('')}</section>
    ${head('Respaldo y seguridad')}<section>${[['export', '⬆︎', 'Exportar respaldo', 'Guárdalo en Archivos/iCloud cada semana'], ['csv', '▦', 'Exportar movimientos (CSV)', 'Para Excel'], ['import', '⬇︎', 'Restaurar respaldo', 'Reemplaza los datos actuales'], ['snapshot', '↺', 'Volver a la copia automática', 'Estado previo a los cambios del último día'], ['pin', '🔑', 'Cambiar PIN', ''], ['lock', '🔒', 'Bloquear ahora', '']].map(([a, i, l, s]) => `<button class="item" data-act="${a}"><span class="ic">${i}</span><span class="tx"><b>${l}</b><small>${s}</small></span></button>`).join('')}</section>
    <p class="note">Tus datos viven cifrados solo en este dispositivo. Si olvidas el PIN o borras los datos de Safari, solo se recuperan con un respaldo.</p>`;
  },
  calendar() {
    stat.cal ??= F.today().slice(0, 7);
    const r = F.range('mes', stat.cal + '-01'), list = upcoming(r[0], r[1]).filter(u => u.date >= r[0]);
    const done = S.movements.filter(m => m.date >= r[0] && m.date <= r[1]).sort((a, b) => a.date.localeCompare(b.date));
    return `<header><h1>Calendario</h1><button class="round" data-act="go:inicio">✕</button></header>
    <div class="month"><button data-act="cal:-1">‹</button><b>${MONTHS[+stat.cal.slice(5) - 1]} ${stat.cal.slice(0, 4)}</b><button data-act="cal:1">›</button></div>
    <button class="primary" data-act="ics">🔔 Avisarme en el iPhone</button>
    <p class="note">Pasa tus pagos y fechas al Calendario, que te avisa a las 9:00. Repítelo cuando agregues algo.</p>
    ${head('Previsto (aún no descontado)', 'new:events')}<section>${list.map(u => upRow(u)).join('') || empty('🗓️', 'Nada previsto este mes.')}</section>
    ${S.events.length ? `${head('Mis eventos')}<section>${S.events.map(e => row('✎', e.title, fdate(e.date), e.amount ? money(e.amount) : '', `edit:events:${e.id}`)).join('')}</section>` : ''}
    ${head('Confirmado')}<section>${done.map(movRow).join('') || empty('✓', 'Sin movimientos confirmados.')}</section>`;
  },
  stats() {
    const r = F.range(stat.period, F.today(), stat.from, stat.to), f = F.flows(S, r), c = F.compute(S);
    const cats = Object.entries(f.byCategory).sort((a, b) => b[1] - a[1]);
    const data = hasHistory() ? F.series(S, 6) : [];
    const block = (title, keys) => `${head(title)}<section>${data.length ? barsChart(data, keys) : empty('📊', 'Aún no hay historial suficiente.')}</section>`;
    const dist = [['Disponible', c.available], ['Reservado', c.totalReserved], ['Inversiones', c.investments]].filter(x => x[1] > 0), tot = dist.reduce((a, x) => a + x[1], 0);
    return `<header><h1>Estadísticas</h1><button class="round" data-act="go:inicio">✕</button></header>
    <div class="seg">${[['semana', 'Semana'], ['quincena', 'Quincena'], ['mes', 'Mes'], ['año', 'Año'], ['personal', 'Otro']].map(([k, l]) => `<button class="${stat.period === k ? 'on' : ''}" data-act="period:${k}">${l}</button>`).join('')}</div>
    ${stat.period === 'personal' ? `<div class="filters"><input type="date" data-s="from" value="${stat.from || ''}"><input type="date" data-s="to" value="${stat.to || ''}"></div>` : ''}
    <div class="grid"><div class="metric"><small>Ingresos</small><b class="pos">${money(f.income)}</b></div><div class="metric"><small>Gastos</small><b>${money(f.expense)}</b></div><div class="metric"><small>Balance</small><b>${money(f.income - f.expense)}</b></div></div>
    ${head('Gastos por categoría')}<section class="pad">${cats.map(([id, v]) => `<div class="line"><span>${esc(nameOf('categories', id) || 'Sin categoría')}</span><b>${money(v)}</b></div>${bar(v * 100 / f.expense, byId('categories', id)?.color)}`).join('') || empty('🍩', 'Sin gastos en este período.')}</section>
    ${head('Distribución del dinero')}<section class="pad">${dist.map(([l, v]) => `<div class="line"><span>${l}</span><b>${money(v)} · ${Math.round(v * 100 / tot)}%</b></div>${bar(v * 100 / tot)}`).join('') || empty('◔', 'Sin dinero registrado.')}</section>
    ${block('Ingresos y gastos por mes', [['income', 'Ingresos', 'var(--green)'], ['expense', 'Gastos', 'var(--accent)']])}
    ${block('Patrimonio', [['netWorth', 'Patrimonio', 'var(--accent)']])}${block('Ahorro reservado', [['savings', 'Reservado', 'var(--green)']])}${block('Inversiones', [['investments', 'Inversiones', 'var(--accent)']])}`;
  }
};
function goalCard(g) {
  const e = F.goalEta(S, g);
  return `<div class="card">${g.image ? `<img src="${esc(g.image)}" alt="">` : ''}<div class="line"><b>${esc(g.name)}</b><span>${e.pct}%</span></div>${bar(e.pct, 'var(--green)')}<small>${money(e.saved)} de ${money(g.target)} · faltan ${money(e.left)}${g.deadline ? ' · plazo ' + fdate(g.deadline) : ''}${e.eta ? ' · a tu ritmo: ' + fdate(e.eta) : ''} · prioridad ${esc(g.priority || 'media')} · ${esc(g.status || 'activa')}</small><div class="actions"><button data-act="pocket:save:${g.id}">Aportar</button><button data-act="pocket:unsave:${g.id}">Retirar</button><button data-act="history:envelopeId:${g.id}">Historial</button><button data-act="edit:goals:${g.id}">Editar</button></div></div>`;
}
const pocketCard = (e, c) => `<div class="card"><div class="line"><b>${esc(e.name)}</b><span>${money(c.reserved[e.id])}</span></div><small>${esc(e.note)}</small><div class="actions"><button data-act="pocket:save:${e.id}">Asignar</button><button data-act="pocket:unsave:${e.id}">Liberar</button><button data-act="history:envelopeId:${e.id}">Historial</button><button data-act="edit:envelopes:${e.id}">Editar</button></div></div>`;
function movList() {
  const q = (filters.q || '').toLowerCase();
  const list = S.movements.filter(m => (!filters.type || m.type === filters.type) && (!filters.cat || m.categoryId === filters.cat) && (!filters.from || m.date >= filters.from) && (!filters.to || m.date <= filters.to) && (!q || `${m.desc} ${m.notes} ${m.tags}`.toLowerCase().includes(q))).sort((a, b) => b.date.localeCompare(a.date) || b.ts - a.ts);
  return list.map(movRow).join('') || empty('🔎', S.movements.length ? 'Nada coincide con el filtro.' : 'Sin movimientos todavía.');
}

const NAV = [['inicio', '⌂', 'Inicio'], ['movimientos', '≡', 'Movimientos'], ['presupuestos', '◫', 'Presupuestos'], ['crecimiento', '↗', 'Crecimiento'], ['ajustes', '⚙︎', 'Ajustes']];
function render() {
  document.documentElement.dataset.theme = S.settings.theme;
  document.title = S.settings.appName;
  $('#app').innerHTML = `<main>${VIEWS[view]()}</main><button class="fab" data-act="newmov" aria-label="Registrar movimiento">+</button><nav>${NAV.map(([k, i, l]) => `<button class="${view === k ? 'on' : ''}" data-act="go:${k}"><span>${i}</span>${l}</button>`).join('')}</nav>`;
}

/* ---------- distribución ---------- */
function distForm(groupId) {
  const last = S.distributions.filter(d => d.groupId === groupId).at(-1);
  const rules = structuredClone(last?.rules || [{ label: '', mode: 'pct', value: 0, target: '' }]);
  let name = last?.name || '', period = last?.period || 'mensual';
  const targets = () => [['', 'Solo informativo'], ...pockets().slice(1)];
  const read = strict => {
    const f = $('#sheet form'); name = f.elements.dname.value.trim(); period = f.elements.period.value;
    rules.forEach((r, i) => {
      r.label = f.elements['l' + i].value.trim(); r.mode = f.elements['m' + i].value; r.target = f.elements['t' + i].value;
      const raw = f.elements['v' + i].value || '0';
      const n = r.mode === 'pct' ? Number(raw.replace(',', '.')) : F.parseAmount(raw, S.settings.currency);
      if (strict && (n === null || !(n >= 0))) throw new Error('Hay un valor no válido');
      r.value = n || 0;
    });
  };
  const draw = () => {
    sheet(`<form novalidate><h2>Distribución</h2><label>Nombre<input name="dname" value="${esc(name)}"></label><label>Frecuencia<select name="period">${['mensual', 'quincenal'].map(p => `<option ${p === period ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
    ${rules.map((r, i) => `<fieldset><input name="l${i}" placeholder="Concepto" value="${esc(r.label)}"><div class="filters"><select name="m${i}"><option value="pct" ${r.mode === 'pct' ? 'selected' : ''}>%</option><option value="fixed" ${r.mode === 'fixed' ? 'selected' : ''}>Monto</option></select><input name="v${i}" inputmode="decimal" placeholder="0" value="${r.value ? (r.mode === 'pct' ? r.value : toInput(r.value, S.settings.currency)) : ''}"></div><select name="t${i}">${targets().map(([k, l]) => `<option value="${k}" ${r.target === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select><button type="button" class="link" data-rm="${i}">Quitar</button></fieldset>`).join('')}
    <button type="button" class="ghost" id="addrule">+ Regla</button><button class="primary">Guardar ${last ? 'nueva versión' : ''}</button><button type="button" class="ghost" data-act="close">Cancelar</button></form>`);
    $('#addrule').onclick = () => { read(); rules.push({ label: '', mode: 'pct', value: 0, target: '' }); draw(); };
    $('#sheet form').querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { read(); rules.splice(+b.dataset.rm, 1); draw(); });
    $('#sheet form').onsubmit = e => { e.preventDefault(); guard(async () => {
      read(true);
      if (!name || !rules.length || rules.some(r => !r.label)) throw new Error('Pon nombre a la distribución y a cada regla');
      F.split(rules.filter(r => r.mode === 'fixed').reduce((a, r) => a + r.value, 0) * 100 + 100, rules.filter(r => r.mode === 'pct'));
      await apply(s => s.distributions.push({ id: uid(), groupId: groupId || uid(), name, period, rules: structuredClone(rules), createdAt: F.today() })); close();
    }); };
  };
  draw();
}
function calcDist(id) {
  const d = byId('distributions', id);
  form('Calcular reparto', [['amount', 'Monto a repartir', 'money', R], ['apply', 'Reservar en metas/sobres vinculados', 'check']], { apply: false }, async v => {
    const r = F.split(v.amount, d.rules);
    const lines = d.rules.map((x, i) => `${x.label}: ${money(r.parts[i])}`).concat(`Sin asignar: ${money(r.unassigned)}`);
    if (!v.apply) { alert(lines.join('\n')); return; }
    if (!confirm(lines.join('\n') + '\n\n¿Reservar ahora los montos vinculados?')) return;
    let next = S;
    d.rules.forEach((x, i) => { if (x.target && r.parts[i] > 0 && (byId('goals', x.target) || byId('envelopes', x.target))) next = F.saveMovement(next, { id: uid(), ts: Date.now() + i, type: 'save', amount: r.parts[i], date: F.today(), envelopeId: x.target, desc: d.name + ' · ' + x.label }); });
    await commit(next);
  });
}

/* ---------- archivos ---------- */
async function share(name, type, content) {
  const file = new File([content], name, { type });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };

/* ---------- acciones ---------- */
const ACT = {
  go: v => { view = v; close(); render(); scrollTo(0, 0); },
  sub: (k, v) => { sub[k] = v; view = k === 'pres' ? 'presupuestos' : 'crecimiento'; render(); },
  close, newmov: () => movementForm(), mov: id => movementForm({ id }),
  new: col => edit(col), edit: (col, id) => edit(col, id), capital: () => edit('envelopes', null, { kind: 'capital' }),
  pocket: (type, envelopeId) => movementForm({ type, envelopeId }),
  inv: (type, investmentId) => movementForm({ type, investmentId }),
  biz: (kind, businessId) => movementForm({ type: kind === 'income' ? 'income' : 'expense', businessId, isCapital: kind === 'capital' }),
  paydebt: id => { const d = byId('debts', id); movementForm({ type: 'debt', debtId: id, amount: Math.min(d.installment || Infinity, F.compute(S).debts[id].balance), desc: 'Pago ' + d.name }); },
  confirm: (id, date) => {
    const e = byId('events', id);
    const mark = s => { const x = s.events.find(y => y.id === id); x.done = [...(x.done || []), date]; };
    if (e.type === 'other' || !S.accounts.length) { if (confirm(`¿Marcar "${e.title}" como hecho?`)) guard(() => apply(mark)); return; }
    movementForm({ type: e.type === 'income' ? 'income' : 'expense', amount: e.amount || undefined, desc: e.title }, mark);
  },
  value: id => form('Valor actual', [['value', 'Cuánto vale hoy', 'money', R], ['date', 'Fecha', 'date', R]], { date: F.today() }, v => apply(s => s.investments.find(i => i.id === id).valuations = [...(byId('investments', id).valuations || []), { value: v.value, date: v.date, ts: Date.now() }])),
  history: (k, id) => sheet(`<h2>Historial</h2><section>${S.movements.filter(m => m[k] === id).sort((a, b) => b.date.localeCompare(a.date)).map(movRow).join('') || empty('🧾', 'Sin movimientos.')}</section><button class="ghost" data-act="close">Cerrar</button>`),
  dist: g => distForm(g), calc: id => calcDist(id),
  hist: g => sheet(`<h2>Versiones</h2>${S.distributions.filter(d => d.groupId === g).reverse().map(d => `<div class="card"><b>${fdate(d.createdAt)} · ${d.period}</b>${d.rules.map(r => `<small>${esc(r.label)}: ${r.mode === 'pct' ? r.value + '%' : money(r.value)}</small>`).join('')}</div>`).join('')}<button class="ghost" data-act="close">Cerrar</button>`),
  deldist: g => { if (confirm('¿Borrar esta distribución y sus versiones? Los movimientos no cambian.')) guard(() => apply(s => s.distributions = s.distributions.filter(d => d.groupId !== g))); },
  tip: (...t) => { document.querySelectorAll('.tip').forEach(p => p.textContent = t.join(':')); },
  cal: n => { stat.cal = F.addMonths(stat.cal + '-01', +n).slice(0, 7); render(); },
  period: p => { stat.period = p; render(); },
  general: () => form('General', [['appName', 'Nombre de la app', 'text', R], ['currency', 'Moneda', 'select', () => Object.keys(F.DECIMALS).map(c => [c, c])], ['dateFormat', 'Fecha', 'select', () => [['dmy', 'día/mes/año'], ['mdy', 'mes/día/año'], ['iso', 'año-mes-día']]], ['theme', 'Tema', 'select', () => [['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Oscuro']]], ['reminders', 'Mostrar recordatorios en Inicio', 'check']], S.settings, v => {
    const hasMoney = S.movements.length || S.accounts.some(a => a.initial);
    if (F.DECIMALS[v.currency] !== F.DECIMALS[S.settings.currency] && hasMoney) throw new Error('No se puede cambiar a una moneda con otros decimales cuando ya hay montos');
    return apply(s => s.settings = v);
  }),
  dash: () => { const items = [...CARDS, ['flows', 'Ingresos y gastos del mes'], ['chart', 'Evolución'], ['upcoming', 'Próximos pagos'], ['goals', 'Objetivos'], ['recent', 'Actividad reciente']];
    form('Mostrar en Inicio', items.map(([k, l]) => [k, l, 'check']), Object.fromEntries(items.map(([k]) => [k, !S.settings.hidden.includes(k)])), v => apply(s => s.settings.hidden = items.map(i => i[0]).filter(k => !v[k]))); },
  ics: () => { const f = F.calendarFile(S); if (!f.count) return toast('Primero agrega un pago, deuda o fecha'); return share('miplata-avisos.ics', 'text/calendar', f.text); },
  export: () => share(`miplata-respaldo-${F.today()}.json`, 'application/json', JSON.stringify(S)),
  csv: () => share(`miplata-movimientos-${F.today()}.csv`, 'text/csv', '\ufeff' + [['fecha', 'tipo', 'monto', 'descripcion', 'categoria', 'cuenta', 'destino', 'notas', 'etiquetas'].join(';'), ...S.movements.map(m => [m.date, F.TYPES[m.type], toInput(m.amount, S.settings.currency), m.desc, nameOf('categories', m.categoryId), nameOf('accounts', m.accountId), nameOf('accounts', m.toAccountId), m.notes, m.tags].map(csvCell).join(';'))].join('\r\n')),
  import: () => { const i = $('#file'); i.value = ''; i.onchange = () => guard(async () => {
    const data = F.validateBackup(JSON.parse(await i.files[0].text()));
    if (confirm(`Respaldo con ${data.accounts.length} cuentas y ${data.movements.length} movimientos.\nReemplazará lo actual (${S.accounts.length} y ${S.movements.length}). ¿Continuar?`)) { await commit(data); toast('Respaldo restaurado'); }
  }); i.click(); },
  snapshot: () => guard(async () => { if (confirm('¿Volver a la copia automática? Se pierden los cambios posteriores.')) { await Store.restoreSnapshot(); location.reload(); } }),
  pin: () => form('Cambiar PIN', [['a', 'PIN nuevo (6 o más)', 'password', R], ['b', 'Repítelo', 'password', R]], {}, async v => { if (v.a.length < 6 || v.a !== v.b) throw new Error('Debe tener 6 o más y coincidir'); await Store.create(v.a, S); toast('PIN cambiado'); }),
  lock: () => { Store.lock(); location.reload(); }
};

document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (!el || !S) return; const [a, ...args] = el.dataset.act.split(':'); ACT[a](...args); });
document.addEventListener('input', e => { if (e.target.id === 'q') { filters.q = e.target.value; $('#movlist').innerHTML = movList(); } });
document.addEventListener('change', e => {
  const { f, s } = e.target.dataset;
  if (f) { filters[f] = e.target.value; $('#movlist').innerHTML = movList(); }
  if (s) { stat[s] = e.target.value; render(); }
});

/* ---------- acceso ---------- */
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => { if (document.hidden) hiddenAt = Date.now(); else if (S && hiddenAt && Date.now() - hiddenAt > 120000) ACT.lock(); });
async function start() {
  const has = await Store.exists();
  $('#app').innerHTML = `<form class="lock"><div class="logo">$</div><h1>Mi Plata</h1><p>${has ? 'Escribe tu PIN' : 'Crea un PIN de 6 o más caracteres. No se puede recuperar.'}</p>
    <input type="password" name="pin" inputmode="numeric" autocomplete="${has ? 'current-password' : 'new-password'}" placeholder="PIN" required>
    ${has ? '' : '<input type="password" name="pin2" inputmode="numeric" autocomplete="new-password" placeholder="Repetir PIN" required>'}<button class="primary">${has ? 'Entrar' : 'Comenzar'}</button></form>`;
  const f = $('form.lock');
  f.onsubmit = e => { e.preventDefault(); const btn = f.querySelector('button'); btn.disabled = true; guard(async () => {
    const pin = f.elements.pin.value;
    if (has) S = F.validateBackup(await Store.unlock(pin));
    else {
      if (pin.length < 6 || pin !== f.elements.pin2.value) throw new Error('El PIN debe tener 6 o más y coincidir');
      const fresh = F.emptyState(); await Store.create(pin, fresh); S = fresh;
      navigator.storage?.persist?.();
    }
    render();
  }).finally(() => btn.disabled = false); };
}
if (!window.isSecureContext) $('#app').innerHTML = '<p class="note">Abre la app por HTTPS.</p>';
else start();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
