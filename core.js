// Lógica financiera pura. Montos SIEMPRE enteros en la unidad mínima de la moneda.
export const TYPES = {
  income: 'Ingreso', expense: 'Gasto', transfer: 'Transferencia', save: 'Aporte a ahorro',
  unsave: 'Retiro de ahorro', invest: 'Inversión', divest: 'Retiro de inversión', debt: 'Pago de deuda'
};
export const DECIMALS = { CLP: 0, USD: 2, EUR: 2, ARS: 2, PEN: 2, COP: 0, MXN: 2 };

export const emptyState = () => ({
  version: 1,
  settings: { appName: 'Mi Plata', currency: 'CLP', dateFormat: 'dmy', theme: 'auto', hidden: [], reminders: true },
  accounts: [], categories: [], envelopes: [], goals: [], investments: [], businesses: [], debts: [],
  events: [], distributions: [], movements: []
});

export function parseAmount(text, currency = 'CLP') {
  const d = DECIMALS[currency] ?? 2;
  let s = String(text).trim().replace(/[\s$]/g, '');
  // formato chileno: punto de miles, coma decimal
  if (!/^-?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(s)) return null;
  const [int, dec = ''] = s.replace(/\./g, '').split(',');
  if (dec.length > d) return null;
  const n = Number(int + dec.padEnd(d, '0'));
  return Number.isSafeInteger(n) ? n : null;
}

export function formatMoney(n, currency = 'CLP') {
  const d = DECIMALS[currency] ?? 2;
  const abs = Math.abs(n).toString().padStart(d + 1, '0');
  const int = abs.slice(0, abs.length - d).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (n < 0 ? '-' : '') + '$' + int + (d ? ',' + abs.slice(-d) : '');
}

export const today = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
export function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);

export function compute(state) {
  const accounts = Object.fromEntries(state.accounts.map(a => [a.id, a.initial]));
  const reserved = Object.fromEntries([...state.envelopes, ...state.goals].map(e => [e.id, 0]));
  const invested = Object.fromEntries(state.investments.map(i => [i.id, i.initial || 0]));
  const biz = Object.fromEntries(state.businesses.map(b => [b.id, { capital: 0, income: 0, costs: 0 }]));
  const debtPaid = Object.fromEntries(state.debts.map(d => [d.id, 0]));
  const debtCount = Object.fromEntries(state.debts.map(d => [d.id, 0]));
  const add = (map, k, v) => { if (k in map) map[k] += v; };

  for (const m of state.movements) {
    const a = m.amount;
    switch (m.type) {
      case 'income': add(accounts, m.accountId, a); if (biz[m.businessId]) biz[m.businessId].income += a; break;
      case 'expense':
        add(accounts, m.accountId, -a);
        if (m.envelopeId) add(reserved, m.envelopeId, -a);
        if (biz[m.businessId]) biz[m.businessId][m.isCapital ? 'capital' : 'costs'] += a;
        break;
      case 'transfer': add(accounts, m.accountId, -a); add(accounts, m.toAccountId, a); break;
      case 'save': add(reserved, m.envelopeId, a); break;
      case 'unsave': add(reserved, m.envelopeId, -a); break;
      case 'invest': add(accounts, m.accountId, -a); add(invested, m.investmentId, a); break;
      case 'divest': add(accounts, m.accountId, a); add(invested, m.investmentId, -a); break;
      case 'debt': add(accounts, m.accountId, -a); add(debtPaid, m.debtId, a); add(debtCount, m.debtId, 1); break;
    }
  }

  const investValue = {};
  for (const i of state.investments) {
    const v = i.valuations?.at(-1);
    if (!v) { investValue[i.id] = invested[i.id]; continue; }
    const after = state.movements.filter(m => m.investmentId === i.id && m.ts > v.ts);
    investValue[i.id] = v.value + sum(after, m => m.type === 'invest' ? m.amount : m.type === 'divest' ? -m.amount : 0);
  }
  const debts = Object.fromEntries(state.debts.map(d => [d.id, {
    balance: d.original - (d.paidBefore || 0) - debtPaid[d.id],
    paidCount: (d.paidCountBefore || 0) + debtCount[d.id]
  }]));

  const inAccounts = sum(Object.values(accounts), x => x);
  const totalReserved = sum(Object.values(reserved), x => x);
  const investments = sum(Object.values(investValue), x => x);
  const debtTotal = sum(Object.values(debts), d => d.balance);
  return {
    accounts, reserved, invested, investValue, biz, debts,
    inAccounts, totalReserved, available: inAccounts - totalReserved,
    savings: sum(state.goals, g => reserved[g.id]),
    investments, debtTotal,
    totalRegistered: inAccounts + investments,
    netWorth: inAccounts + investments - debtTotal
  };
}

export function problems(state) {
  const c = compute(state), out = [];
  for (const a of state.accounts)
    if (a.type !== 'credito' && c.accounts[a.id] < 0) out.push([a.id, `La cuenta "${a.name}" quedaría en negativo`]);
  for (const e of [...state.envelopes, ...state.goals])
    if (c.reserved[e.id] < 0) out.push([e.id, `"${e.name}" no tiene suficiente dinero reservado`]);
  for (const i of state.investments)
    if (c.invested[i.id] < 0) out.push([i.id, `Retiras más de lo aportado en "${i.name}" (registra la ganancia como ingreso)`]);
  for (const d of state.debts)
    if (c.debts[d.id].balance < 0) out.push([d.id, `El pago supera el saldo de "${d.name}"`]);
  if (c.available < 0) out.push(['available', 'Reservarías más dinero del que hay en tus cuentas']);
  return out;
}

const REQUIRED = {
  income: ['accountId'], expense: ['accountId'], transfer: ['accountId', 'toAccountId'],
  save: ['envelopeId'], unsave: ['envelopeId'], invest: ['accountId', 'investmentId'],
  divest: ['accountId', 'investmentId'], debt: ['accountId', 'debtId']
};

// Devuelve un estado NUEVO; lanza Error si el cambio dejaría las cuentas inconsistentes.
export function change(state, mutate) {
  const before = new Set(problems(state).map(p => p[0]));
  const next = structuredClone(state);
  mutate(next);
  const bad = problems(next).filter(p => !before.has(p[0]));
  if (bad.length) throw new Error(bad[0][1]);
  return next;
}

export function saveMovement(state, m) {
  if (!TYPES[m.type]) throw new Error('Tipo de movimiento desconocido');
  if (!Number.isSafeInteger(m.amount) || m.amount <= 0) throw new Error('La cantidad debe ser mayor que cero');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.date || '')) throw new Error('Falta la fecha');
  for (const k of REQUIRED[m.type]) if (!m[k]) throw new Error('Faltan datos del movimiento');
  if (m.type === 'transfer' && m.accountId === m.toAccountId) throw new Error('Elige dos cuentas distintas');
  return change(state, s => {
    const i = s.movements.findIndex(x => x.id === m.id);
    if (i >= 0) s.movements[i] = m; else s.movements.push(m);
  });
}

export const isDuplicate = (state, m) => state.movements.some(x => x.id !== m.id && x.type === m.type &&
  x.amount === m.amount && x.date === m.date && x.accountId === m.accountId && (x.desc || '') === (m.desc || '') &&
  x.debtId === m.debtId && x.envelopeId === m.envelopeId);

export function range(period, ref = today(), from, to) {
  const [y, m, d] = ref.split('-').map(Number);
  const pad = n => String(n).padStart(2, '0');
  const monthEnd = `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
  if (period === 'semana') {
    const dow = (new Date(ref + 'T12:00:00Z').getUTCDay() + 6) % 7;
    return [addDays(ref, -dow), addDays(ref, 6 - dow)];
  }
  if (period === 'quincena') return d <= 15 ? [`${y}-${pad(m)}-01`, `${y}-${pad(m)}-15`] : [`${y}-${pad(m)}-16`, monthEnd];
  if (period === 'año') return [`${y}-01-01`, `${y}-12-31`];
  if (period === 'personal') return [from || '0000-01-01', to || '9999-12-31'];
  return [`${y}-${pad(m)}-01`, monthEnd];
}

// Ingresos y gastos PERSONALES: excluye transferencias, ahorros, inversiones y capital de negocios.
export function flows(state, [from, to]) {
  const list = state.movements.filter(m => m.date >= from && m.date <= to);
  const income = sum(list.filter(m => m.type === 'income'), m => m.amount);
  const expenses = list.filter(m => m.type === 'expense' && !m.isCapital);
  const byCategory = {};
  for (const m of expenses) byCategory[m.categoryId || ''] = (byCategory[m.categoryId || ''] || 0) + m.amount;
  return { income, expense: sum(expenses, m => m.amount), byCategory };
}

// Gasto de una categoría incluyendo sus subcategorías.
export function categorySpent(state, id, r) {
  const ids = new Set([id, ...state.categories.filter(c => c.parentId === id).map(c => c.id)]);
  return Object.entries(flows(state, r).byCategory).reduce((a, [k, v]) => ids.has(k) ? a + v : a, 0);
}

// Serie mensual: ingresos, gastos, patrimonio (sin valorizaciones pasadas) y ahorro acumulado al cierre.
export function series(state, months = 6, ref = today()) {
  const out = [];
  // no se dibujan meses anteriores al primer dato real
  const first = [...state.movements.map(m => m.date), ...state.accounts.map(a => a.createdAt)].filter(Boolean).sort()[0];
  for (let i = months - 1; i >= 0; i--) {
    const r = range('mes', addMonths(ref.slice(0, 8) + '01', -i));
    if (first && r[1] < first) continue;
    const upto = { ...state, movements: state.movements.filter(m => m.date <= r[1]),
      investments: state.investments.map(x => ({ ...x, valuations: (x.valuations || []).filter(v => v.date <= r[1]) })) };
    const c = compute(upto), f = flows(state, r);
    out.push({ month: r[0].slice(0, 7), income: f.income, expense: f.expense, netWorth: c.netWorth, savings: c.totalReserved, investments: c.investments });
  }
  return out;
}

export function goalEta(state, goal, ref = today()) {
  const saved = compute(state).reserved[goal.id] || 0, left = goal.target - saved;
  if (left <= 0) return { saved, left: 0, pct: 100, eta: null };
  const mine = state.movements.filter(m => m.envelopeId === goal.id && (m.type === 'save' || m.type === 'unsave'));
  let eta = null;
  if (mine.length >= 2) {
    const first = mine.map(m => m.date).sort()[0];
    const days = Math.round((new Date(ref) - new Date(first)) / 864e5);
    const net = sum(mine, m => m.type === 'save' ? m.amount : -m.amount);
    if (days >= 14 && net > 0) eta = addDays(ref, Math.ceil(left / (net / days)));
  }
  return { saved, left, pct: Math.floor(saved * 100 / goal.target), eta };
}

// Reparte un monto según reglas (fijas primero, luego % sobre el monto total). Nunca excede el monto.
export function split(amount, rules) {
  const pctSum = sum(rules.filter(r => r.mode === 'pct'), r => r.value);
  const fixed = sum(rules.filter(r => r.mode === 'fixed'), r => r.value);
  if (pctSum > 100) throw new Error(`Los porcentajes suman ${pctSum}% (máximo 100%)`);
  const raw = rules.map(r => r.mode === 'fixed' ? r.value : amount * r.value / 100);
  const parts = raw.map(Math.floor);
  if (fixed + Math.floor(amount * pctSum / 100) > amount) throw new Error('Las reglas superan el monto disponible');
  let rest = Math.floor(sum(raw, x => x) + 1e-6) - sum(parts, x => x);
  raw.map((x, i) => [x - parts[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rest > 0) { parts[i]++; rest--; } });
  return { parts, unassigned: amount - sum(parts, x => x) };
}

export function occurrences(ev, from, to) {
  const out = [];
  for (let i = 0; i < 600; i++) {
    const d = ev.repeat === 'weekly' ? addDays(ev.date, 7 * i) : ev.repeat === 'biweekly' ? addDays(ev.date, 14 * i)
      : ev.repeat === 'monthly' ? addMonths(ev.date, i) : ev.date;
    if (d > to) break;
    if (d >= from && !(ev.done || []).includes(d)) out.push(d);
    if (!ev.repeat || ev.repeat === 'none') break;
  }
  return out;
}

// Archivo .ics para que el Calendario del iPhone avise a las 9:00. Sin montos, por privacidad.
export function calendarFile(state, from = today()) {
  const to = addMonths(from, 12), c = compute(state), items = [];
  for (const e of state.events) for (const d of occurrences(e, from, to)) items.push([e.id, d, e.title]);
  for (const d of state.debts) {
    let left = c.debts[d.id].balance;
    const paid = state.movements.filter(m => m.debtId === d.id).length;
    for (let i = paid; d.nextDue && left > 0 && i < paid + 60; i++) {
      const due = d.frequency === 'semanal' ? addDays(d.nextDue, 7 * i) : d.frequency === 'quincenal' ? addDays(d.nextDue, 14 * i) : d.frequency === 'unica' ? d.nextDue : addMonths(d.nextDue, i);
      if (due > to) break;
      if (due >= from) items.push([d.id, due, 'Cuota ' + d.name]);
      if (d.frequency === 'unica') break;
      left -= d.installment || left;
    }
  }
  for (const g of state.goals) if (g.status === 'activa' && g.deadline >= from && g.deadline <= to) items.push([g.id, g.deadline, 'Plazo meta: ' + g.name]);
  const text = t => String(t).replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, ' ');
  const stamp = from.replace(/-/g, '') + 'T000000Z';
  const events = items.map(([id, date, title]) => ['BEGIN:VEVENT', `UID:${id}-${date}@miplata`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${date.replace(/-/g, '')}`, `SUMMARY:${text(title)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(title)}`, 'TRIGGER:PT9H', 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  return { count: items.length, text: ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mi Plata//ES', ...events, 'END:VCALENDAR', ''].join('\r\n') };
}

export function validateBackup(data) {
  const base = emptyState();
  if (!data || data.version !== 1 || typeof data.settings !== 'object') throw new Error('No es un respaldo de esta app');
  for (const k of Object.keys(base)) if (Array.isArray(base[k]) && !Array.isArray(data[k])) throw new Error(`Respaldo incompleto: falta ${k}`);
  for (const m of data.movements)
    if (!TYPES[m.type] || !Number.isSafeInteger(m.amount) || m.amount <= 0) throw new Error('El respaldo tiene movimientos inválidos');
  const ids = data.movements.map(m => m.id);
  if (new Set(ids).size !== ids.length) throw new Error('El respaldo tiene movimientos duplicados');
  return { ...base, ...data, settings: { ...base.settings, ...data.settings } };
}
