import { useState } from 'react';
import { Plus, Pencil, Trash2, Copy } from 'lucide-react';
import { api, useApp, useData, useAction, Field, Modal, Page, dateTime, plural } from '../lib.jsx';

const SECTIONS = [['canais', 'Canais', Channels], ['equipe', 'Equipe', Team], ['setores', 'Setores', Sectors], ['etiquetas', 'Etiquetas', Tags], ['respostas', 'Respostas rápidas', Quick], ['horario', 'Horário e avaliação', Hours], ['integracoes', 'Integrações', Integrations], ['plano', 'Empresa e plano', Plan]];
export default function Settings() {
  const { isAdmin, sub, go } = useApp(), all = [...(isAdmin ? SECTIONS : []), ['senha', 'Minha senha', Password]];
  const cur = all.find((s) => s[0] === sub) || all[0], View = cur[2];
  return <Page title="Ajustes"><div className="settings"><nav aria-label="Ajustes">{all.map(([id, l]) => <button key={id} aria-current={id === cur[0] || undefined} onClick={() => go(`ajustes/${id}`)}>{l}</button>)}</nav><section className="card"><View key={cur[0]} /></section></div></Page>;
}
const form = (e) => { e.preventDefault(); return Object.fromEntries(new FormData(e.target)); };
const Head = ({ title, sub, onAdd, add }) => <div className="between"><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>{onAdd && <button className="btn primary small" onClick={onAdd}><Plus />{add}</button>}</div>;
const CopyBox = ({ label, value }) => { const { toast } = useApp(); return <Field label={label}><span className="copy"><input readOnly value={value} onFocus={(e) => e.target.select()} /><button type="button" className="icon" aria-label={`Copiar ${label}`} onClick={() => navigator.clipboard?.writeText(value).then(() => toast('Copiado'), () => toast('Não deu para copiar. Selecione o texto.', true))}><Copy /></button></span></Field>; };

/** Lista com criar, editar e excluir, usada por setores, etiquetas e respostas. */
function Crud({ title, sub, add, path, items, row, fields, parse = (f) => f, name, warn }) {
  const { refresh } = useApp(), [edit, setEdit] = useState(null), [act, busy] = useAction();
  return <><Head title={title} sub={sub} add={add} onAdd={() => setEdit({})} />
    {items.length ? <ul className="rows">{items.map((x) => <li key={x.id}><div className="grow">{row(x)}</div><button className="icon" aria-label={`Editar ${name(x)}`} onClick={() => setEdit(x)}><Pencil /></button><button className="icon" aria-label={`Excluir ${name(x)}`} onClick={() => confirm(`Excluir ${name(x)}? ${warn || ''}`) && act(async () => { await api('DELETE', `${path}/${x.id}`); await refresh(); }, 'Excluído')}><Trash2 /></button></li>)}</ul> : <p>Nada cadastrado ainda.</p>}
    {edit && <Modal title={edit.id ? `Editar ${name(edit)}` : add} onClose={() => setEdit(null)}><form onSubmit={async (e) => { const f = parse(form(e)); if (await act(async () => { await api(edit.id ? 'PUT' : 'POST', edit.id ? `${path}/${edit.id}` : path, f); await refresh(); }, 'Salvo')) setEdit(null); }}>{fields(edit)}<div className="actions"><button className="btn primary" disabled={busy}>Salvar</button></div></form></Modal>}</>;
}
function Sectors() {
  const { me } = useApp();
  return <Crud title="Setores" sub="Cada atendente só vê as conversas dos próprios setores." add="Novo setor" path="/sectors" items={me.sectors} name={(x) => x.name} warn="As conversas dele voltam para a fila geral."
    row={(x) => <><strong>{x.name}</strong><p>{plural(me.users.filter((u) => u.active && u.sectors.includes(x.id)).length, 'pessoa', 'pessoas')} · {x.auto_assign ? 'distribui sozinho' : 'a equipe pega da fila'}</p></>} parse={(f) => ({ ...f, auto_assign: !!f.auto_assign })}
    fields={(x) => <><Field label="Nome"><input name="name" required maxLength={40} defaultValue={x.name} /></Field><label className="check"><input type="checkbox" name="auto_assign" defaultChecked={!!x.auto_assign} />Entregar conversas a quem está online com menos atendimentos</label></>} />;
}
function Tags() {
  const { me } = useApp();
  return <Crud title="Etiquetas" sub="Organize contatos e escolha quem recebe cada campanha." add="Nova etiqueta" path="/tags" items={me.tags} name={(x) => x.name} warn="Ela sai de todos os contatos." row={(x) => <span className="tag big"><i style={{ background: x.color }} />{x.name}</span>}
    fields={(x) => <><Field label="Nome"><input name="name" required maxLength={40} defaultValue={x.name} /></Field><Field label="Cor"><input type="color" name="color" defaultValue={x.color || '#1f7a5c'} /></Field></>} />;
}
function Quick() {
  const { me } = useApp();
  return <Crud title="Respostas rápidas" sub="Na conversa, digite / para escolher." add="Nova resposta" path="/quick" items={me.quick} name={(x) => `/${x.shortcut}`} row={(x) => <><strong>/{x.shortcut}</strong><p>{x.body}</p></>}
    fields={(x) => <><Field label="Atalho"><input name="shortcut" required maxLength={30} defaultValue={x.shortcut} placeholder="frete" /></Field><Field label="Mensagem" hint="{nome} vira o primeiro nome do cliente."><textarea name="body" rows={5} required maxLength={4000} defaultValue={x.body} /></Field></>} />;
}
function Channels() {
  const { me, refresh } = useApp(), bots = useData('/bots').data || [], [edit, setEdit] = useState(null), [act, busy] = useAction();
  const save = async (e) => { const f = form(e); let r; if (await act(async () => { r = await api(edit.id ? 'PUT' : 'POST', edit.id ? `/channels/${edit.id}` : '/channels', { ...f, bot_id: Number(f.bot_id) || null }); await refresh(); }, 'Canal salvo')) setEdit(r?.id && edit.type === 'whatsapp' ? { hook: r.id } : null); };
  const hook = edit?.hook && me.channels.find((c) => c.id === edit.hook);
  const Hook = ({ c }) => <><CopyBox label="URL de callback" value={`${location.origin}/webhooks/whatsapp/${c.hook_key}`} /><CopyBox label="Token de verificação" value={c.verify_token} /></>;
  return <><Head title="Canais" sub="Os números por onde sua equipe atende." add="Conectar WhatsApp" onAdd={() => setEdit({ type: 'whatsapp' })} />
    <ul className="rows">{me.channels.map((c) => <li key={c.id}><div className="grow"><strong>{c.name}</strong><p>{c.type === 'teste' ? 'Canal de teste, sem envio real' : c.last_event_at ? `WhatsApp, último evento em ${dateTime(c.last_event_at)}` : 'WhatsApp, falta configurar o webhook na Meta'} · {bots.find((b) => b.id === c.bot_id)?.name || 'sem robô'}</p></div><button className="icon" aria-label={`Editar ${c.name}`} onClick={() => setEdit(c)}><Pencil /></button><button className="icon" aria-label={`Excluir ${c.name}`} onClick={() => confirm(`Excluir ${c.name} e todas as conversas dele? Isso não pode ser desfeito.`) && act(async () => { await api('DELETE', `/channels/${c.id}`); await refresh(); }, 'Canal excluído')}><Trash2 /></button></li>)}</ul>
    {!me.channels.some((c) => c.type === 'teste') && <button className="btn small" disabled={busy} onClick={() => act(async () => { await api('POST', '/channels', { name: 'Canal de teste', type: 'teste' }); await refresh(); })}><Plus />Criar canal de teste</button>}
    {hook && <Modal title="Falta um passo na Meta" onClose={() => setEdit(null)}><p>No painel do seu app, abra WhatsApp, Configuração, e cole estes dados. Depois assine o campo <code>messages</code>.</p><Hook c={hook} /><div className="actions"><button className="btn primary" onClick={() => setEdit(null)}>Pronto</button></div></Modal>}
    {edit && !edit.hook && <Modal title={edit.id ? edit.name : 'Conectar WhatsApp'} onClose={() => setEdit(null)}><form onSubmit={save}><input type="hidden" name="type" value={edit.type} />
      {!edit.id && <p>Usa a API oficial. Você encontra os dados em <a href="https://developers.facebook.com/apps" target="_blank" rel="noopener noreferrer">developers.facebook.com</a>, no seu app com o produto WhatsApp.</p>}
      <Field label="Nome do canal"><input name="name" required maxLength={60} defaultValue={edit.name} placeholder="Loja centro" /></Field>
      {edit.type === 'whatsapp' && <>{!edit.id && <Field label="ID do número de telefone" hint="Um código só de dígitos, diferente do telefone."><input name="phone_number_id" required inputMode="numeric" /></Field>}
        <Field label="Token de acesso permanente" hint={edit.id ? 'Deixe vazio para manter o atual.' : 'De um usuário do sistema com permissão whatsapp_business_messaging.'}><input name="token" type="password" autoComplete="off" required={!edit.id} /></Field>
        <Field label="Chave secreta do app" hint={edit.id ? 'Deixe vazio para manter a atual.' : 'Em Configurações do app, Básico.'}><input name="secret" type="password" autoComplete="off" required={!edit.id} /></Field>{edit.id && <Hook c={edit} />}</>}
      <Field label="Robô"><select name="bot_id" key={bots.length} defaultValue={edit.bot_id || ''}><option value="">Sem robô, direto para a fila</option>{bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      <div className="actions"><button className="btn primary" disabled={busy}>{edit.id ? 'Salvar' : 'Conectar'}</button></div></form></Modal>}</>;
}
function Team() {
  const { me, refresh } = useApp(), [edit, setEdit] = useState(null), [secs, setSecs] = useState([]), [act, busy] = useAction();
  const open = (u) => { setSecs(u.sectors || []); setEdit(u); };
  return <><Head title="Equipe" sub={`${me.users.filter((u) => u.active).length} de ${me.org.plan.users} usuários do plano ${me.org.plan.name}`} add="Nova pessoa" onAdd={() => open({ active: true })} />
    <ul className="rows">{me.users.map((u) => <li key={u.id}><div className="grow"><strong>{u.name}</strong><p>{u.email}<br />{[u.role === 'admin' ? 'Administrador' : 'Atendente', u.active ? (u.online ? 'online' : 'offline') : 'desativado', me.sectors.filter((s) => u.sectors.includes(s.id)).map((s) => s.name).join(', ')].filter(Boolean).join(' · ')}</p></div><button className="icon" aria-label={`Editar ${u.name}`} onClick={() => open(u)}><Pencil /></button></li>)}</ul>
    {edit && <Modal title={edit.id ? edit.name : 'Nova pessoa'} onClose={() => setEdit(null)}><form onSubmit={async (e) => { const f = form(e); if (await act(async () => { await api(edit.id ? 'PUT' : 'POST', edit.id ? `/users/${edit.id}` : '/users', { ...f, active: edit.id ? !!f.active : true, sectors: secs }); await refresh(); }, 'Salvo')) setEdit(null); }}>
      <Field label="Nome"><input name="name" required maxLength={80} defaultValue={edit.name} /></Field>
      {!edit.id && <Field label="E-mail"><input name="email" type="email" required /></Field>}
      <Field label={edit.id ? 'Nova senha' : 'Senha inicial'} hint={edit.id ? 'Deixe vazio para manter a atual.' : 'Passe para a pessoa. Ela pode trocar em Ajustes.'}><input name="password" type="password" minLength={8} required={!edit.id} autoComplete="new-password" /></Field>
      <Field label="Função"><select name="role" defaultValue={edit.role || 'agent'}><option value="agent">Atendente</option><option value="admin">Administrador</option></select></Field>
      <div className="field"><span>Setores</span><div className="chips">{me.sectors.map((s) => { const on = secs.includes(s.id); return <button type="button" key={s.id} className="chip" aria-pressed={on} onClick={() => setSecs(on ? secs.filter((x) => x !== s.id) : [...secs, s.id])}>{s.name}</button>; })}</div></div>
      {edit.id && <label className="check"><input type="checkbox" name="active" defaultChecked={edit.active} />Pode entrar no sistema</label>}
      <div className="actions"><button className="btn primary" disabled={busy}>Salvar</button></div></form></Modal>}</>;
}
const DAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
function Hours() {
  const { me, refresh } = useApp(), [h, setH] = useState(me.org.hours || DAYS.map((_, i) => ({ on: i > 0 && i < 6, from: '09:00', to: '18:00' }))), [on, setOn] = useState(!!me.org.hours), [act, busy] = useAction();
  const set = (i, p) => setH(h.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return <form onSubmit={(e) => { const f = form(e); act(async () => { await api('PUT', '/org', { hours: on ? h : null, awayMessage: f.away, askRating: !!f.rating }); await refresh(); }, 'Salvo'); }}>
    <Head title="Horário e avaliação" sub="Horário de Brasília." /><label className="check"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />Avisar quem escreve fora do horário</label>
    {on && <div className="hours">{h.map((d, i) => <div key={i}><label className="check"><input type="checkbox" checked={d.on} onChange={(e) => set(i, { on: e.target.checked })} />{DAYS[i]}</label>{d.on ? <span className="row"><input type="time" required aria-label={`${DAYS[i]}, início`} value={d.from} onChange={(e) => set(i, { from: e.target.value })} />às<input type="time" required aria-label={`${DAYS[i]}, fim`} value={d.to} onChange={(e) => set(i, { to: e.target.value })} /></span> : <span>Fechado</span>}</div>)}</div>}
    <div hidden={!on}><Field label="Mensagem fora do horário"><textarea name="away" rows={3} maxLength={1000} defaultValue={me.org.awayMessage} /></Field></div>
    <label className="check"><input type="checkbox" name="rating" defaultChecked={me.org.askRating} />Pedir uma nota de 1 a 5 ao finalizar</label><div className="actions"><button className="btn primary" disabled={busy}>Salvar</button></div></form>;
}
function Integrations() {
  const { me, refresh } = useApp(), [key, setKey] = useState(''), [secret, setSecret] = useState(''), [act, busy] = useAction();
  return <><Head title="API" sub="Envie mensagens a partir do seu site ou sistema." />
    {key ? <CopyBox label="Sua chave. Ela não aparece de novo." value={key} /> : <div className="row"><button className="btn" disabled={busy} onClick={() => (!me.org.hasApiKey || confirm('A chave atual para de funcionar na hora. Continuar?')) && act(async () => { setKey((await api('POST', '/org/api-key')).key); await refresh(); })}>{me.org.hasApiKey ? 'Trocar chave' : 'Gerar chave'}</button>{me.org.hasApiKey && <button className="btn danger" disabled={busy} onClick={() => confirm('Desligar a API?') && act(async () => { await api('DELETE', '/org/api-key'); await refresh(); }, 'API desligada')}>Desligar</button>}</div>}
    <pre>{`curl -X POST ${location.origin}/api/v1/messages \\\n  -H "Authorization: Bearer SUA_CHAVE" \\\n  -H "Content-Type: application/json" \\\n  -d '{"channelId": ${me.channels[0]?.id || 1}, "phone": "11987654321", "text": "Seu pedido saiu!"}'`}</pre>
    <hr /><Head title="Webhook" sub="Avisamos este endereço quando chega ou sai uma mensagem e quando uma conversa termina." />
    <form onSubmit={(e) => { const f = form(e); act(async () => { const r = await api('PUT', '/org', { hookUrl: f.url }); setSecret(r.hookSecret || ''); await refresh(); }, 'Salvo'); }}><Field label="Endereço" hint="Precisa começar com https://. Deixe vazio para desligar."><input name="url" type="url" defaultValue={me.org.hookUrl} placeholder="https://seusistema.com.br/prosa" /></Field>
      {secret && <CopyBox label="Segredo da assinatura. Ele não aparece de novo." value={secret} />}<div className="actions"><button className="btn primary" disabled={busy}>Salvar</button></div></form></>;
}
function Plan() {
  const { me, refresh } = useApp(), [act, busy] = useAction(), p = me.org.plan;
  return <><form onSubmit={(e) => { const f = form(e); act(async () => { await api('PUT', '/org', f); await refresh(); }, 'Salvo'); }}><Head title="Empresa" /><Field label="Nome"><input name="name" required maxLength={80} defaultValue={me.org.name} /></Field><div className="actions"><button className="btn primary" disabled={busy}>Salvar</button></div></form><hr />
    <Head title={`Plano ${p.name}`} sub="Para mudar de plano, fale com o suporte." />{[['Usuários', me.users.filter((u) => u.active).length, p.users], ['Canais', me.channels.length, p.channels]].map(([l, n, max]) => <div className="usage" key={l}><span>{l}</span><progress value={n} max={max} aria-label={l} /><b>{n} de {max}</b></div>)}</>;
}
function Password() {
  const [act, busy] = useAction();
  return <form onSubmit={async (e) => { const el = e.target, f = form(e); if (await act(() => api('PUT', '/me/password', f), 'Senha trocada. Os outros aparelhos foram desconectados.')) el.reset(); }}><Head title="Minha senha" /><Field label="Senha atual"><input name="current" type="password" required autoComplete="current-password" /></Field><Field label="Nova senha" hint="Pelo menos 8 caracteres."><input name="password" type="password" required minLength={8} autoComplete="new-password" /></Field><div className="actions"><button className="btn primary" disabled={busy}>Trocar senha</button></div></form>;
}
