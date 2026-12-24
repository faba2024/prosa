import { useState } from 'react';
import { Plus, Pause, Play } from 'lucide-react';
import { api, useApp, useData, useAction, Field, Empty, Modal, Page, Status, TagPicker, dateTime, phone, plural } from '../lib.jsx';
import { localInput } from './Inbox.jsx';

export default function Campaigns() {
  const d = useData('/campaigns', ['campaign', 'chat']), [novo, setNovo] = useState(false), [fails, setFails] = useState(null), [act, busy] = useAction();
  const add = <button className="btn primary" onClick={() => setNovo(true)}><Plus />Nova campanha</button>;
  const label = (c) => (c.status === 'done' ? 'Concluída' : c.status === 'paused' ? 'Pausada' : c.start_at > Date.now() ? `Agendada para ${dateTime(c.start_at)}` : 'Enviando');
  return <Page title="Campanhas" sub="Uma mensagem para vários contatos de uma vez" actions={add}>
    <Status q={d}>{d.data?.length ? <div className="stack">{d.data.map((c) => <article className="card" key={c.id}>
      <div className="between"><div><h2>{c.name}</h2><p>{label(c)} · {c.channel_name}</p></div>
        {c.status !== 'done' && <button className="btn small" disabled={busy} onClick={() => act(async () => { await api('POST', `/campaigns/${c.id}/${c.status === 'running' ? 'pause' : 'resume'}`); await d.reload(); })}>{c.status === 'running' ? <><Pause />Pausar</> : <><Play />Continuar</>}</button>}</div>
      <p className="quote">{c.body}</p>
      <dl className="facts">{[['Contatos', c.total], ['Na fila', c.pending], ['Enviadas', c.sent], ['Entregues', c.delivered], ['Lidas', c.was_read], ['Falhas', c.failed], ['Ignoradas', c.skipped]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || 0}</dd></div>)}</dl>
      {c.failed + c.skipped > 0 && <button className="link" onClick={() => act(async () => setFails(await api('GET', `/campaigns/${c.id}/failures`)))}>Ver quem não recebeu</button>}
    </article>)}</div> : <Empty title="Nenhuma campanha ainda" action={add}>Avise sobre uma promoção ou um horário especial. Quem responde SAIR deixa de receber.</Empty>}</Status>
    {novo && <Novo onClose={() => { setNovo(false); d.reload(); }} />}
    {fails && <Modal title="Quem não recebeu" onClose={() => setFails(null)}><ul className="plain">{fails.map((f) => <li key={f.phone}><strong>{f.name}</strong>, {phone(f.phone)}<br /><small>{f.error}</small></li>)}</ul></Modal>}
  </Page>;
}
function Novo({ onClose }) {
  const { me } = useApp(), [tags, setTags] = useState([]), [ch, setCh] = useState(me.channels[0]?.id), [later, setLater] = useState(false), [act, busy] = useAction();
  const n = useData(`/campaigns/audience?tags=${tags}`).data?.total ?? 0, wa = me.channels.find((c) => c.id === Number(ch))?.type === 'whatsapp';
  return <Modal title="Nova campanha" onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    if (await act(() => api('POST', '/campaigns', { ...f, tags, channelId: ch, startAt: later ? new Date(f.at).getTime() : null }), later ? 'Campanha agendada' : 'Campanha iniciada')) onClose(); }}>
    <Field label="Nome"><input name="name" required maxLength={80} placeholder="Promoção de verão" /></Field>
    <Field label="Canal"><select value={ch} onChange={(e) => setCh(e.target.value)}>{me.channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
    <div className="field"><span>Quem recebe</span><TagPicker value={tags} onChange={setTags} /><small>{tags.length ? 'Contatos com pelo menos uma das etiquetas.' : 'Sem etiqueta marcada, todos recebem.'} {plural(n, 'contato', 'contatos')}.</small></div>
    {wa && <><Field label="Modelo aprovado" hint="O WhatsApp só aceita campanhas com modelo aprovado pela Meta."><input name="template" required pattern="[a-z0-9_]+" placeholder="promocao_verao" /></Field><Field label="Idioma do modelo"><input name="language" defaultValue="pt_BR" /></Field></>}
    <Field label={wa ? 'Texto do modelo' : 'Mensagem'} hint={wa ? 'Usado no histórico. Se tiver {nome}, o primeiro nome vai como a única variável do modelo.' : '{nome} vira o primeiro nome do contato.'}><textarea name="body" rows={5} required maxLength={1024} placeholder="Oi, {nome}! Neste sábado abrimos até as 18h." /></Field>
    <label className="check"><input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} />Agendar para depois</label>
    {later && <Field label="Enviar em"><input name="at" type="datetime-local" required min={localInput(Date.now())} defaultValue={localInput(Date.now() + 36e5)} /></Field>}
    <div className="actions"><button className="btn primary" disabled={busy || !n || !ch}>{later ? 'Agendar' : 'Enviar'} para {plural(n, 'contato', 'contatos')}</button></div></form></Modal>;
}
