import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export async function api(method, path, body) {
  let r;
  try { r = await fetch('/api' + path, { method, headers: body && { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); }
  catch { throw new Error('Sem conexão com o servidor. Verifique sua internet.'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && !['/login', '/me'].includes(path)) window.dispatchEvent(new Event('prosa:out'));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Algo deu errado. Tente de novo.'), { status: r.status });
  return d;
}

export const App = createContext(null);
export const useApp = () => useContext(App);

export function useLive(types, fn) {
  const ref = useRef(fn); ref.current = fn;
  const key = types.join();
  useEffect(() => {
    let t;
    const on = (e) => { if (e.detail.type === 'sync' || key.split(',').includes(e.detail.type)) { clearTimeout(t); t = setTimeout(() => ref.current(e.detail), 60); } };
    window.addEventListener('prosa', on);
    return () => { clearTimeout(t); window.removeEventListener('prosa', on); };
  }, [key]);
}
/** Busca, guarda e atualiza sozinho quando o servidor avisa. Respostas atrasadas são descartadas. */
export function useData(path, types = []) {
  const [s, set] = useState({ data: null, error: null, path: null });
  const n = useRef(0);
  const load = useCallback(async () => {
    const me = ++n.current;
    if (!path) return;
    try { const data = await api('GET', path); if (me === n.current) set({ data, error: null, path }); }
    catch (e) { if (me === n.current) set((o) => ({ data: o.path === path ? o.data : null, error: e, path })); }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  useLive(types, load);
  return { data: s.data, error: s.error, stale: s.path !== path, reload: load };
}
/** Executa uma ação mostrando erro em aviso e travando clique duplo. */
export function useAction() {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const act = async (fn, ok) => {
    if (busy) return false;
    setBusy(true);
    try { await fn(); if (ok) toast(ok); return true; } catch (e) { toast(e.message, true); return false; } finally { setBusy(false); }
  };
  return [act, busy];
}

const TZ = 'America/Sao_Paulo';
const df = (o) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, ...o });
const F = { time: df({ hour: '2-digit', minute: '2-digit' }), day: df({ day: '2-digit', month: '2-digit' }), full: df({ day: 'numeric', month: 'long' }), key: df({ dateStyle: 'short' }), dt: df({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) };
export const time = (t) => F.time.format(t);
export const dateTime = (t) => F.dt.format(t).replace(',', ' às');
export const dayKey = (t) => F.key.format(t);
export const when = (t) => (dayKey(t) === dayKey(Date.now()) ? time(t) : F.day.format(t));
export const dayLabel = (t) => (dayKey(t) === dayKey(Date.now()) ? 'Hoje' : dayKey(t) === dayKey(Date.now() - 864e5) ? 'Ontem' : F.full.format(t));
export const money = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const cents = (s) => Math.round(Number(String(s).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100) || 0;
export const phone = (p) => { const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(p); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : `+${p}`; };
export const plural = (n, a, b) => `${n.toLocaleString('pt-BR')} ${n === 1 ? a : b}`;

export const Avatar = ({ name }) => <span className="avatar" aria-hidden>{name.replace(/[^\p{L} ]/gu, '').trim().split(/\s+/).filter((_, i, a) => i === 0 || i === a.length - 1).map((w) => w[0]).join('').toUpperCase() || '#'}</span>;
export const Tag = ({ id }) => { const t = useApp().me.tags.find((x) => x.id === id); return t ? <span className="tag"><i style={{ background: t.color }} />{t.name}</span> : null; };
export const Field = ({ label, hint, children }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
export const Empty = ({ title, children, action }) => <div className="empty"><strong>{title}</strong><p>{children}</p>{action}</div>;
export const Status = ({ q, children }) => (q.error && !q.data ? <Empty title="Não deu para carregar" action={<button className="btn" onClick={q.reload}>Tentar de novo</button>}>{q.error.message}</Empty> : !q.data ? <p className="loading" role="status">Carregando…</p> : children);
export function Modal({ title, onClose, children, wide }) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog ref={ref} className={wide ? 'wide' : ''} onCancel={(e) => { e.preventDefault(); onClose(); }}>
    <header><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Fechar"><X /></button></header>{children}
  </dialog>;
}
export function TagPicker({ value, onChange }) {
  const { me } = useApp();
  if (!me.tags.length) return <small>Nenhuma etiqueta criada ainda.</small>;
  return <div className="chips">{me.tags.map((t) => { const on = value.includes(t.id);
    return <button type="button" key={t.id} className="chip" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== t.id) : [...value, t.id])}><i style={{ background: t.color }} />{t.name}</button>; })}</div>;
}
export const Page = ({ title, sub, actions, children }) => <main className="page"><header className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row">{actions}</div></header>{children}</main>;
