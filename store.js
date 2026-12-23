// Persistencia en IndexedDB, cifrada con AES-GCM y clave derivada de tu PIN. Nada sale del teléfono.
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('miplata', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function tx(mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction('kv', mode), req = fn(t.objectStore('kv'));
    t.oncomplete = () => { db.close(); ok(req.result); };
    t.onerror = t.onabort = () => { db.close(); no(t.error); };
  });
}
const get = k => tx('readonly', s => s.get(k));
const put = (k, v) => tx('readwrite', s => s.put(v, k));

async function derive(pin, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
let key, salt, queue = Promise.resolve();

export const exists = async () => !!(await get('vault'));
export async function create(pin, state) {
  salt = crypto.getRandomValues(new Uint8Array(16)); key = await derive(pin, salt);
  await save(state);
  await put('snapshot', await get('vault')); // la copia automática queda con el PIN nuevo
}
export async function unlock(pin) {
  const v = await get('vault'), k = await derive(pin, v.salt);
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: v.iv }, k, v.data); }
  catch { throw new Error('PIN incorrecto'); }
  key = k; salt = v.salt;
  return JSON.parse(new TextDecoder().decode(plain));
}
export function save(state) {
  const json = JSON.stringify(state);
  const run = queue.then(async () => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(json));
    const prev = await get('vault');
    // copia automática: la versión anterior al primer cambio de cada día
    const day = new Date().toISOString().slice(0, 10);
    if (prev && (await get('snapshotDay')) !== day) { await put('snapshot', prev); await put('snapshotDay', day); }
    await put('vault', { salt, iv, data });
  });
  queue = run.catch(() => {});
  return run;
}
export const lock = () => { key = null; };
export async function restoreSnapshot() {
  const s = await get('snapshot');
  if (!s) throw new Error('Todavía no hay copia automática');
  await put('vault', s);
}
