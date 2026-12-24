import { useEffect, useState } from 'react';
import { Plus, Trash2, MessageSquare, ListOrdered, CircleHelp, ArrowRightLeft, CircleCheck } from 'lucide-react';
import { api, useApp, useData, useAction, Field, Empty, Page, Status } from '../lib.jsx';

const TYPES = { message: ['Mensagem', MessageSquare], menu: ['Menu de opções', ListOrdered], question: ['Pergunta', CircleHelp], transfer: ['Passar para a equipe', ArrowRightLeft], close: ['Finalizar', CircleCheck] };
const uid = () => Math.random().toString(36).slice(2, 9);
const blank = (type) => ({ id: uid(), type, text: '', ...(type === 'menu' && { options: [{ label: '', next: '' }] }), ...(type === 'question' && { field: 'name' }), ...(['message', 'question'].includes(type) && { next: '' }), ...(type === 'transfer' && { sectorId: null }) });

export default function Bots() {
  const { me } = useApp(), d = useData('/bots'), [sel, setSel] = useState(null), [bot, setBot] = useState(null), [act, busy] = useAction();
  useEffect(() => { if (d.data && sel === null && d.data[0]) setSel(d.data[0].id); }, [d.data]);
  useEffect(() => { const b = d.data?.find((x) => x.id === sel); if (b) setBot(structuredClone(b)); }, [sel, d.data]);
  const dirty = bot && JSON.stringify(bot) !== JSON.stringify(d.data?.find((x) => x.id === bot.id));
  const leave = () => !dirty || confirm('Descartar as mudanças que não foram salvas?');
  const step = (i, p) => setBot({ ...bot, steps: bot.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  const title = (s, i) => `${i + 1}. ${s.text.split('\n')[0].slice(0, 42) || TYPES[s.type][0]}`;
  const Next = ({ value, onChange, self, label }) => <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Ir para a fila de espera</option>{bot.steps.map((s, i) => s.id !== self && <option key={s.id} value={s.id}>{title(s, i)}</option>)}</select>;
  const remove = (id) => { const c = (v) => (v === id ? '' : v); setBot({ ...bot, steps: bot.steps.filter((s) => s.id !== id).map((s) => ({ ...s, ...('next' in s && { next: c(s.next) }), ...(s.options && { options: s.options.map((o) => ({ ...o, next: c(o.next) })) }) })) }); };
  const save = () => act(async () => { const r = await api(bot.id ? 'PUT' : 'POST', bot.id ? `/bots/${bot.id}` : '/bots', bot); await d.reload(); if (r.id) setSel(r.id); }, 'Robô salvo');
  const used = bot?.id && me.channels.filter((c) => c.bot_id === bot.id).map((c) => c.name);
  const create = () => { if (leave()) { setSel(0); setBot({ name: 'Novo robô', active: true, steps: [{ ...blank('message'), text: 'Olá, {nome}!' }] }); } };
  return <Page title="Robôs" sub="Recebem o cliente, fazem perguntas e entregam para o setor certo" actions={<><button className="btn" onClick={create}><Plus />Novo robô</button>{bot && <button className="btn primary" disabled={busy || !dirty} onClick={save}>Salvar</button>}</>}>
    <Status q={d}>{d.data?.length > 1 && <div className="tabs left">{d.data.map((b) => <button key={b.id} aria-pressed={sel === b.id} onClick={() => leave() && setSel(b.id)}>{b.name}</button>)}</div>}
      {!bot ? <Empty title="Nenhum robô ainda">Crie um para receber os clientes enquanto a equipe não responde.</Empty> : <div className="flow">
        <div className="card flow-head"><Field label="Nome do robô"><input value={bot.name} maxLength={60} onChange={(e) => setBot({ ...bot, name: e.target.value })} /></Field>
          <label className="check"><input type="checkbox" checked={bot.active} onChange={(e) => setBot({ ...bot, active: e.target.checked })} />Ligado</label>
          <p>{used?.length ? `Atende em: ${used.join(', ')}.` : 'Ainda não atende em nenhum canal. Escolha o robô em Ajustes, Canais.'} O fluxo começa no passo 1. <code>{'{nome}'}</code> vira o primeiro nome.</p></div>
        <ol>{bot.steps.map((s, i) => { const [label, Icon] = TYPES[s.type]; return <li key={s.id} className="step"><header><span className="step-n">{i + 1}</span><Icon /><h2>{label}</h2><span className="grow" /><button className="icon" aria-label={`Excluir passo ${i + 1}`} disabled={bot.steps.length === 1} onClick={() => remove(s.id)}><Trash2 /></button></header>
          <Field label={s.type === 'question' ? 'Pergunta' : ['transfer', 'close'].includes(s.type) ? 'Texto antes (opcional)' : 'Texto'}><textarea rows={2} maxLength={1500} value={s.text} onChange={(e) => step(i, { text: e.target.value })} /></Field>
          {s.type === 'question' && <Field label="Guardar a resposta em"><select value={s.field} onChange={(e) => step(i, { field: e.target.value })}><option value="name">Nome do contato</option><option value="email">E-mail do contato</option><option value="">Só no histórico da conversa</option></select></Field>}
          {s.type === 'menu' && <div className="opts">{s.options.map((o, n) => { const set = (p) => step(i, { options: s.options.map((y, m) => (m === n ? { ...y, ...p } : y)) }); return <div className="opt" key={n}><b>{n + 1}</b><input aria-label={`Opção ${n + 1}`} placeholder="Texto da opção" maxLength={80} value={o.label} onChange={(e) => set({ label: e.target.value })} />{Next({ value: o.next, self: s.id, label: `Destino da opção ${n + 1}`, onChange: (next) => set({ next }) })}<button className="icon" aria-label={`Excluir opção ${n + 1}`} disabled={s.options.length === 1} onClick={() => step(i, { options: s.options.filter((_, m) => m !== n) })}><Trash2 /></button></div>; })}
            {s.options.length < 10 && <button className="btn small" onClick={() => step(i, { options: [...s.options, { label: '', next: '' }] })}><Plus />Opção</button>}</div>}
          {'next' in s && <Field label="Depois">{Next({ value: s.next, self: s.id, label: 'Próximo passo', onChange: (next) => step(i, { next }) })}</Field>}
          {s.type === 'transfer' && <Field label="Setor"><select value={s.sectorId || ''} onChange={(e) => step(i, { sectorId: Number(e.target.value) || null })}><option value="">Fila geral</option>{me.sectors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
        </li>; })}</ol>
        <div className="add-step"><span>Adicionar passo</span>{Object.entries(TYPES).map(([t, [label, Icon]]) => <button key={t} className="btn small" onClick={() => setBot({ ...bot, steps: [...bot.steps, blank(t)] })}><Icon />{label}</button>)}</div>
        {bot.id && <button className="btn danger small" onClick={() => { if (confirm(`Excluir o robô ${bot.name}?`)) act(async () => { await api('DELETE', `/bots/${bot.id}`); setBot(null); setSel(null); await d.reload(); }, 'Robô excluído'); }}>Excluir robô</button>}
      </div>}</Status>
  </Page>;
}
