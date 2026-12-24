import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Search, Send, Paperclip, StickyNote, Clock, ArrowLeft, ArrowRightLeft, Check, CheckCheck, CircleAlert, PanelRight, Smartphone, X, File as FileIcon, Zap } from 'lucide-react';
import { api, useApp, useData, useAction, Avatar, Tag, TagPicker, Field, Empty, Modal, Status, time, when, dateTime, dayKey, dayLabel, phone, money } from '../lib.jsx';

const TABS = [['mine', 'Minhas'], ['waiting', 'Esperando'], ['team', 'Equipe'], ['bot', 'Robô'], ['closed', 'Finalizadas']];
const NONE = { mine: 'Pegue uma conversa em Esperando para começar.', waiting: 'Ninguém na fila. Mensagens novas aparecem aqui.', team: 'Nenhum colega em atendimento agora.', bot: 'O robô não está falando com ninguém.', closed: 'As conversas finalizadas ficam guardadas aqui.' };

export default function Inbox() {
  const { me, sub, go } = useApp();
  const [tab, setTab] = useState('mine'), [q, setQ] = useState(''), [sector, setSector] = useState(''), [tag, setTag] = useState('');
  const [phoneOpen, setPhoneOpen] = useState(false);
  const list = useData(`/chats?${new URLSearchParams({ tab, q, sector, tag })}`, ['chat', 'read', 'contact', 'org']);
  const test = me.channels.find((c) => c.type === 'teste');
  const filtered = q || sector || tag;
  return <div className="inbox">
    <section className="list" aria-label="Lista de conversas">
      <div className="list-head">
        <div className="between"><h1>Conversas</h1>{test && <button className="btn small" onClick={() => setPhoneOpen(true)}><Smartphone />Testar</button>}</div>
        <div className="search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, telefone ou mensagem" aria-label="Buscar conversas" /></div>
        <div className="row two">
          <select aria-label="Setor" value={sector} onChange={(e) => setSector(e.target.value)}><option value="">Todos os setores</option>{me.sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <select aria-label="Etiqueta" value={tag} onChange={(e) => setTag(e.target.value)}><option value="">Todas as etiquetas</option>{me.tags.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </div>
      </div>
      <div className="tabs">{TABS.map(([id, label]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}{list.data?.counts[id] > 0 && <b>{list.data.counts[id]}</b>}</button>)}</div>
      <Status q={list}>{list.data && <ul className={list.stale ? 'stale' : ''}>
        {list.data.list.map((c) => <li key={c.id}><button className="chat-item" aria-current={String(c.id) === sub || undefined} onClick={() => go(`conversas/${c.id}`)}>
          <Avatar name={c.name} />
          <span className="ci-main"><span className="between"><strong>{c.name}</strong><time>{when(c.last_at)}</time></span>
            <span className="between"><span className="ci-text">{c.last_text || 'Sem mensagens'}</span>{c.unread > 0 && <b className="badge" aria-label={`${c.unread} não lidas`}>{c.unread}</b>}</span>
            <span className="ci-meta">{[me.sectors.find((s) => s.id === c.sector_id)?.name, tab === 'team' && me.users.find((u) => u.id === c.user_id)?.name].filter(Boolean).join(' · ')}{c.tags.slice(0, 2).map((t) => <Tag key={t} id={t} />)}</span></span>
        </button></li>)}
        {!list.data.list.length && !list.stale && <Empty title={filtered ? 'Nada encontrado' : 'Tudo em dia'}>{filtered ? 'Tente outra busca ou limpe os filtros.' : NONE[tab]}</Empty>}
      </ul>}</Status>
    </section>
    {sub ? <Chat key={sub} id={sub} onTab={setTab} /> : <section className="thread none"><Empty title="Escolha uma conversa" action={test && <button className="btn" onClick={() => setPhoneOpen(true)}><Smartphone />Abrir celular de teste</button>}>{test ? 'Ou mande uma mensagem como se fosse um cliente, para ver tudo funcionando.' : 'As mensagens aparecem aqui.'}</Empty></section>}
    {phoneOpen && <TestPhone channel={test} onClose={() => setPhoneOpen(false)} />}
  </div>;
}

function Chat({ id, onTab }) {
  const { me, go, isAdmin } = useApp();
  const q = useData(`/chats/${id}`, ['chat', 'contact', 'deal', 'org']);
  const [older, setOlder] = useState([]), [hasMore, setHasMore] = useState(null);
  const [side, setSide] = useState(() => innerWidth > 1240), [transfer, setTransfer] = useState(false);
  const [act, busy] = useAction();
  const box = useRef(), stick = useRef(true), keep = useRef(null);
  const d = q.data;
  const fresh = d?.messages || [], msgs = [...older.filter((m) => !fresh.length || m.id < fresh[0].id), ...fresh];
  const lastId = fresh.at(-1)?.id;
  useLayoutEffect(() => {
    const b = box.current; if (!b) return;
    if (keep.current != null) { b.scrollTop = b.scrollHeight - keep.current; keep.current = null; } else if (stick.current) b.scrollTop = b.scrollHeight;
  }, [lastId, older.length, Boolean(d)]);
  useEffect(() => { if (d?.chat.unread && document.visibilityState === 'visible') api('POST', `/chats/${id}/read`).catch(() => {}); }, [id, d?.chat.unread]);
  if (!d) return <section className="thread none"><Status q={q} /></section>;
  const { chat, contact } = d, mine = chat.status === 'open' && chat.user_id === me.user.id;
  const owner = me.users.find((u) => u.id === chat.user_id);
  const state = { open: owner ? `Com ${mine ? 'você' : owner.name}` : 'Em atendimento', waiting: 'Esperando atendimento', bot: 'Falando com o robô', closed: 'Finalizada' }[chat.status];
  const loadOlder = () => act(async () => {
    const r = await api('GET', `/chats/${id}?before=${msgs[0].id}`);
    keep.current = box.current.scrollHeight - box.current.scrollTop; setOlder([...r.messages, ...older]); setHasMore(r.more);
  });
  let day;
  return <>
    <section className="thread" aria-label={`Conversa com ${contact.name}`}>
      <header className="thread-head">
        <button className="icon back" onClick={() => go('conversas')} aria-label="Voltar"><ArrowLeft /></button>
        <Avatar name={contact.name} />
        <div className="grow"><h2>{contact.name}</h2><p>{[state, me.sectors.find((s) => s.id === chat.sector_id)?.name].filter(Boolean).join(' · ')}</p></div>
        {!mine && (chat.status !== 'open' || isAdmin) && <button className="btn primary small" disabled={busy} onClick={async () => { if (await act(() => api('POST', `/chats/${id}/take`))) onTab('mine'); }}>{chat.status === 'closed' ? 'Reabrir' : 'Assumir'}</button>}
        {chat.status !== 'closed' && <><button className="icon" title="Transferir" aria-label="Transferir" onClick={() => setTransfer(true)}><ArrowRightLeft /></button>
          <button className="btn small" disabled={busy} onClick={() => act(() => api('POST', `/chats/${id}/close`), 'Conversa finalizada')}><Check />Finalizar</button></>}
        <button className="icon" aria-label="Dados do contato" title="Dados do contato" aria-pressed={side} onClick={() => setSide(!side)}><PanelRight /></button>
      </header>
      <div className="msgs" ref={box} onScroll={(e) => { const b = e.target; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80; }}>
        {(hasMore ?? d.more) && <button className="btn small center" disabled={busy} onClick={loadOlder}>Ver mensagens anteriores</button>}
        {msgs.map((m) => { const k = dayKey(m.created_at), sep = k !== day; day = k; return <Message key={m.id} m={m} sep={sep} />; })}
      </div>
      <Composer id={id} d={d} onSent={() => { stick.current = true; onTab('mine'); }} />
    </section>
    {side && <Side d={d} onClose={() => setSide(false)} />}
    {transfer && <Transfer chat={chat} onClose={() => setTransfer(false)} />}
  </>;
}

const TICK = { sending: [Clock, 'Enviando'], sent: [Check, 'Enviada'], delivered: [CheckCheck, 'Entregue'], read: [CheckCheck, 'Lida'], failed: [CircleAlert, 'Não enviada'] };
const linkify = (t) => t.split(/(https?:\/\/[^\s<>"]+)/g).map((p, i) => (i % 2 ? <a key={i} href={p} target="_blank" rel="noopener noreferrer">{p}</a> : p));
function Message({ m, sep }) {
  const [Icon, label] = TICK[m.status] || [], url = `/api/media/${m.id}`, t = m.media_type || '';
  return <>{sep && <div className="day">{dayLabel(m.created_at)}</div>}
    {m.kind === 'system' ? <div className="sys">{m.body} · {time(m.created_at)}</div> : <div className={`b ${m.kind}`}>
      {m.kind !== 'in' && <b>{m.kind === 'note' ? `Nota de ${m.author}` : m.author}</b>}
      {!!m.has_media && (/^image\/(png|jpe?g|gif|webp)/.test(t) ? <a href={url} target="_blank" rel="noopener"><img src={url} alt={m.media_name || 'Imagem'} loading="lazy" /></a> : t.startsWith('audio/') ? <audio controls preload="none" src={url} /> : t === 'video/mp4' ? <video controls preload="none" src={url} />
        : <a className="file" href={url} target="_blank" rel="noopener"><FileIcon />{m.media_name || 'Arquivo'}</a>)}
      {m.body && <span className="txt">{linkify(m.body)}</span>}
      <span className={`meta ${m.status || ''}`}>{time(m.created_at)}{Icon && <Icon role="img" aria-label={label} />}</span>
      {m.status === 'failed' && <span className="fail">Não enviada: {m.error}</span>}
    </div>}</>;
}

function Composer({ id, d, onSent }) {
  const { me, toast } = useApp();
  const draft = `rascunho:${id}`;
  const [text, setText] = useState(() => sessionStorage.getItem(draft) || ''), [note, setNote] = useState(false), [file, setFile] = useState(null);
  const [sched, setSched] = useState(false), [tpl, setTpl] = useState(false), [sel, setSel] = useState(0);
  const [act, busy] = useAction();
  const ta = useRef(), input = useRef();
  useEffect(() => { text ? sessionStorage.setItem(draft, text) : sessionStorage.removeItem(draft); const t = ta.current; if (t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 160) + 'px'; } }, [text, draft]);
  const m = /^\/(\S*)$/.exec(text), quick = m ? me.quick.filter((r) => r.shortcut.startsWith(m[1].toLowerCase())).slice(0, 6) : [];
  const first = d.contact.name.startsWith('+') ? '' : d.contact.name.split(' ')[0];
  const useQuick = (r) => { setText(r.body.replaceAll('{nome}', first)); setSel(0); ta.current.focus(); };
  const pick = (f) => { if (!f) return; if (f.size > 16e6) return toast('O arquivo deve ter até 16 MB.', true); setFile(f); };
  const send = async () => {
    const body = text.trim();
    if ((!body && !file) || (note && !body)) return;
    const ok = await act(async () => {
      let f;
      if (file && !note) f = { name: file.name, type: file.type, data: await new Promise((r, j) => { const x = new FileReader(); x.onload = () => r(x.result.split(',')[1]); x.onerror = () => j(new Error('Não deu para ler o arquivo.')); x.readAsDataURL(file); }) };
      await api('POST', `/chats/${id}/messages`, { body, note, file: f });
    });
    if (ok) { setText(''); if (!note) { setFile(null); onSent(); } setNote(false); }
    ta.current?.focus();
  };
  const key = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (quick.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return setSel((sel + (e.key === 'ArrowDown' ? 1 : quick.length - 1)) % quick.length); }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return useQuick(quick[Math.min(sel, quick.length - 1)]); }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  };
  const locked = !d.chat.canWrite && !note;
  return <footer className={`composer ${note ? 'note' : ''}`}>
    {d.scheduled.map((s) => <div className="strip" key={s.id}><Clock /><span className="grow">{dateTime(s.send_at)}: {s.body}</span><button className="link" onClick={() => act(() => api('DELETE', `/chats/${id}/schedule/${s.id}`), 'Agendamento cancelado')}>Cancelar</button></div>)}
    {file && <div className="strip"><FileIcon /><span className="grow">{file.name}</span><button className="icon" aria-label="Remover arquivo" onClick={() => setFile(null)}><X /></button></div>}
    {quick.length > 0 && <ul className="quick">{quick.map((r, i) => <li key={r.id}><button className={i === sel ? 'on' : ''} onClick={() => useQuick(r)}><b>/{r.shortcut}</b> {r.body}</button></li>)}</ul>}
    {locked ? <div className="locked"><p>O cliente não escreve há mais de 24 horas. O WhatsApp só aceita um modelo aprovado.</p><button className="btn primary small" onClick={() => setTpl(true)}>Enviar modelo</button><button className="btn small" onClick={() => setNote(true)}>Escrever nota</button></div> : <>
      <textarea ref={ta} rows={1} value={text} maxLength={4000} onChange={(e) => { setText(e.target.value); setSel(0); }} onKeyDown={key} onPaste={(e) => { const f = e.clipboardData.files[0]; if (f && !note) { e.preventDefault(); pick(f); } }}
        aria-label={note ? 'Nota interna' : 'Mensagem'} placeholder={note ? 'Nota interna, o cliente não vê' : 'Escreva uma mensagem'} />
      <div className="tools">
        <button className="icon" title="Anexar arquivo" aria-label="Anexar arquivo" disabled={note} onClick={() => input.current.click()}><Paperclip /></button>
        <input ref={input} type="file" hidden onChange={(e) => { pick(e.target.files[0]); e.target.value = ''; }} />
        <button className="icon" title="Respostas rápidas" aria-label="Respostas rápidas" onClick={() => { setText('/'); ta.current.focus(); }}><Zap /></button>
        <button className="icon" title="Nota interna" aria-label="Nota interna" aria-pressed={note} onClick={() => { setNote(!note); ta.current?.focus(); }}><StickyNote /></button>
        <button className="icon" title="Agendar mensagem" aria-label="Agendar mensagem" onClick={() => setSched(true)}><Clock /></button>
        <span className="grow" />
        <button className="btn primary" disabled={busy || (!text.trim() && !file)} onClick={send}><Send />{note ? 'Salvar nota' : 'Enviar'}</button>
      </div></>}
    {sched && <Schedule id={id} body={text} onClose={(ok) => { setSched(false); if (ok) setText(''); }} />}
    {tpl && <Template id={id} onClose={() => setTpl(false)} />}
  </footer>;
}
export const localInput = (t) => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
function Schedule({ id, body, onClose }) {
  const [act, busy] = useAction();
  return <Modal title="Agendar mensagem" onClose={() => onClose()}><form onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.target); if (await act(() => api('POST', `/chats/${id}/schedule`, { body: f.get('body'), sendAt: new Date(f.get('at')).getTime() }), 'Mensagem agendada')) onClose(true); }}>
    <Field label="Mensagem"><textarea name="body" rows={4} required maxLength={4000} defaultValue={body} /></Field>
    <Field label="Enviar em"><input name="at" type="datetime-local" required min={localInput(Date.now())} defaultValue={localInput(Date.now() + 36e5)} /></Field>
    <div className="actions"><button className="btn primary" disabled={busy}>Agendar</button></div></form></Modal>;
}
function Template({ id, onClose }) {
  const [act, busy] = useAction();
  return <Modal title="Enviar modelo aprovado" onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.target);
    if (await act(() => api('POST', `/chats/${id}/messages`, { body: f.get('body'), template: { name: f.get('name'), language: f.get('language'), params: f.get('params').split('\n').map((x) => x.trim()).filter(Boolean) } }))) onClose(); }}>
    <Field label="Nome do modelo" hint="Igual ao cadastrado no Gerenciador do WhatsApp."><input name="name" required pattern="[a-z0-9_]+" /></Field>
    <Field label="Idioma"><input name="language" defaultValue="pt_BR" required /></Field>
    <Field label="Variáveis" hint="Uma por linha, na ordem do modelo. Deixe vazio se não houver."><textarea name="params" rows={3} /></Field>
    <Field label="Texto para o histórico" hint="O que sua equipe vai ver na conversa."><textarea name="body" rows={3} required /></Field>
    <div className="actions"><button className="btn primary" disabled={busy}>Enviar modelo</button></div></form></Modal>;
}
function Transfer({ chat, onClose }) {
  const { me } = useApp();
  const [s, setS] = useState(chat.sector_id || ''), [u, setU] = useState(''), [act, busy] = useAction();
  const people = me.users.filter((x) => x.active && (!s || x.role === 'admin' || x.sectors.includes(Number(s))));
  return <Modal title="Transferir conversa" onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('POST', `/chats/${chat.id}/transfer`, { sectorId: s || null, userId: u || null }), 'Conversa transferida')) onClose(); }}>
    <Field label="Setor"><select value={s} onChange={(e) => { setS(e.target.value); setU(''); }}><option value="">Sem setor</option>{me.sectors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
    <Field label="Pessoa"><select value={u} onChange={(e) => setU(e.target.value)}><option value="">Deixar na fila do setor</option>{people.map((x) => <option key={x.id} value={x.id}>{x.name}{x.online ? ' (online)' : ''}</option>)}</select></Field>
    <div className="actions"><button className="btn primary" disabled={busy || (!s && !u)}>Transferir</button></div></form></Modal>;
}
function Side({ d, onClose }) {
  const { me, go } = useApp(), k = d.contact, [act] = useAction();
  const save = (row, msg) => act(() => api('PUT', `/contacts/${k.id}`, row), msg);
  const blur = (f) => (e) => { const v = e.target.value.trim(); if (v !== (k[f] || '')) save({ [f]: v }, 'Contato atualizado'); };
  return <aside className="side" aria-label="Dados do contato">
    <div className="between"><h2>Contato</h2><button className="icon" aria-label="Fechar" onClick={onClose}><X /></button></div>
    <Field label="Nome"><input key={k.name} defaultValue={k.name} onBlur={blur('name')} /></Field>
    <Field label="E-mail"><input key={k.email} type="email" defaultValue={k.email || ''} onBlur={blur('email')} /></Field>
    <p className="kv"><span>Telefone</span>{phone(k.phone)}</p>
    <p className="kv"><span>Canal</span>{me.channels.find((c) => c.id === d.chat.channel_id)?.name}</p>
    <h3>Etiquetas</h3><TagPicker value={k.tags} onChange={(tags) => save({ tags })} />
    <h3>Anotações</h3><textarea key={k.notes} rows={4} aria-label="Anotações" defaultValue={k.notes || ''} onBlur={blur('notes')} placeholder="O que a equipe precisa saber" />
    <h3>Negócios</h3>{d.deals.map((x) => <p className="kv" key={x.id}><span>{me.stages.find((s) => s.id === x.stage_id)?.name}</span>{x.title}<br />{money(x.cents)}</p>)}
    <button className="btn small" onClick={() => go(`funil/novo-${k.id}`)}>Criar negócio</button>
  </aside>;
}
function TestPhone({ channel, onClose }) {
  const [id, setId] = useState({ name: 'Cliente Teste', phone: '11990001234' }), [text, setText] = useState(''), [act, busy] = useAction(), end = useRef();
  const okPhone = id.phone.replace(/\D/g, '').length >= 10;
  const q = useData(okPhone ? `/simulate?${new URLSearchParams({ channelId: channel.id, phone: id.phone })}` : null, ['chat']);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [q.data]);
  return <aside className="phone" aria-label="Celular de teste">
    <header><div className="between"><strong>Celular de teste</strong><button className="icon" aria-label="Fechar" onClick={onClose}><X /></button></div>
      <div className="row two"><input aria-label="Nome do cliente" value={id.name} onChange={(e) => setId({ ...id, name: e.target.value })} /><input aria-label="Telefone do cliente" value={id.phone} onChange={(e) => setId({ ...id, phone: e.target.value })} /></div></header>
    <div className="phone-body">{okPhone && q.data?.map((m) => <div key={m.id} className={`b ${m.kind === 'in' ? 'out' : 'in'}`}><span className="txt">{m.body || m.media_name}</span></div>)}
      {(!okPhone || !q.data?.length) && <p className="hint">Escreva como se fosse o cliente. A mensagem entra no canal de teste e o robô responde.</p>}<div ref={end} /></div>
    <form onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('POST', '/simulate', { channelId: channel.id, ...id, body: text }))) setText(''); }}>
      <input aria-label="Mensagem do cliente" value={text} onChange={(e) => setText(e.target.value)} placeholder="Mensagem do cliente" autoFocus /><button className="btn primary" aria-label="Enviar como cliente" disabled={busy || !text.trim() || !okPhone}><Send /></button></form>
  </aside>;
}
