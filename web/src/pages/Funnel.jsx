import { useEffect, useState } from 'react';
import { Plus, Settings2, Trash2 } from 'lucide-react';
import { api, useApp, useData, useAction, Field, Modal, Page, Status, money, cents, phone, plural } from '../lib.jsx';

export default function Funnel() {
  const { me, sub, go, isAdmin } = useApp();
  const d = useData('/deals', ['deal', 'contact', 'org']);
  const [edit, setEdit] = useState(null), [cfg, setCfg] = useState(false), [over, setOver] = useState(null), [act] = useAction();
  useEffect(() => { const m = /^novo-(\d+)$/.exec(sub || ''); if (m) { setEdit({ contact_id: Number(m[1]) }); go('funil'); } }, [sub]);
  const move = (id, stage_id) => act(async () => { await api('PUT', `/deals/${id}`, { stage_id }); await d.reload(); });
  return <Page title="Funil" sub={d.data && `${plural(d.data.length, 'negócio', 'negócios')}, ${money(d.data.reduce((s, x) => s + x.cents, 0))} no total`} actions={<>{isAdmin && <button className="btn" onClick={() => setCfg(true)}><Settings2 />Etapas</button>}<button className="btn primary" onClick={() => setEdit({})}><Plus />Novo negócio</button></>}>
    <Status q={d}><div className="board">{me.stages.map((s) => { const list = (d.data || []).filter((x) => x.stage_id === s.id);
      return <section key={s.id} className={over === s.id ? 'over' : ''} aria-label={s.name} onDragOver={(e) => { e.preventDefault(); setOver(s.id); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null); }} onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/plain'); if (id) move(id, s.id); }}>
        <header><h2>{s.name}</h2><span>{list.length} · {money(list.reduce((a, x) => a + x.cents, 0))}</span></header>
        {list.map((x) => <button key={x.id} className="deal" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', x.id)} onClick={() => setEdit(x)}><strong>{x.title}</strong><span>{x.contact_name}</span><b>{money(x.cents)}</b></button>)}
      </section>; })}</div></Status>
    {edit && <Deal x={edit} onClose={() => { setEdit(null); d.reload(); }} />}{cfg && <Stages onClose={() => setCfg(false)} />}
  </Page>;
}
function Deal({ x, onClose }) {
  const { me } = useApp(), [act, busy] = useAction(), [q, setQ] = useState(''), [contact, setContact] = useState(x.contact_id || '');
  const c = useData(`/contacts?q=${encodeURIComponent(q)}`), known = useData(x.contact_id ? '/contacts?q=' : null);
  const list = [...(c.data?.list || [])];
  if (contact && !list.some((k) => k.id === contact)) list.unshift({ id: contact, name: x.contact_name || known.data?.list.find((k) => k.id === contact)?.name || 'Contato selecionado' });
  return <Modal title={x.id ? 'Negócio' : 'Novo negócio'} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.target);
    if (await act(() => api(x.id ? 'PUT' : 'POST', x.id ? `/deals/${x.id}` : '/deals', { title: f.get('title'), cents: cents(f.get('value')), stage_id: Number(f.get('stage')), contact_id: contact }), 'Negócio salvo')) onClose(); }}>
    <Field label="Título"><input name="title" required maxLength={160} defaultValue={x.title} placeholder="Mesa de jantar 6 lugares" /></Field>
    <Field label="Valor"><input name="value" inputMode="decimal" defaultValue={x.cents ? (x.cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : ''} placeholder="0,00" /></Field>
    <Field label="Etapa"><select name="stage" defaultValue={x.stage_id}>{me.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
    {!x.contact_id && <Field label="Buscar contato"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome ou telefone" /></Field>}
    <Field label="Contato"><select required value={contact} onChange={(e) => setContact(Number(e.target.value))}><option value="">Escolha</option>{list.map((k) => <option key={k.id} value={k.id}>{k.name}{k.phone ? `, ${phone(k.phone)}` : ''}</option>)}</select></Field>
    <div className="actions">{x.id && <button type="button" className="btn danger" onClick={async () => { if (confirm('Excluir este negócio?') && await act(() => api('DELETE', `/deals/${x.id}`), 'Negócio excluído')) onClose(); }}>Excluir</button>}<button className="btn primary" disabled={busy}>Salvar</button></div></form></Modal>;
}
function Stages({ onClose }) {
  const { me } = useApp(), [s, set] = useState(me.stages.map(({ id, name }) => ({ id, name }))), [act, busy] = useAction();
  return <Modal title="Etapas do funil" onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('PUT', '/stages', { stages: s }), 'Etapas salvas')) onClose(); }}>
    {s.map((x, i) => <div className="row" key={x.id || `n${i}`}><input className="grow" aria-label={`Etapa ${i + 1}`} required maxLength={40} value={x.name} onChange={(e) => set(s.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} /><button type="button" className="icon" aria-label={`Remover ${x.name}`} onClick={() => set(s.filter((_, j) => j !== i))}><Trash2 /></button></div>)}
    <button type="button" className="btn small" onClick={() => set([...s, { name: '' }])}><Plus />Adicionar etapa</button>
    <div className="actions"><button className="btn primary" disabled={busy}>Salvar</button></div></form></Modal>;
}
