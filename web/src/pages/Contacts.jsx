import { useState } from 'react';
import { Search, Upload, Plus } from 'lucide-react';
import { api, useApp, useData, useAction, Avatar, Tag, TagPicker, Field, Empty, Modal, Page, Status, phone, plural } from '../lib.jsx';

/** Lê CSV com vírgula ou ponto e vírgula, com ou sem aspas. */
export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const head = text.split('\n')[0], sep = head.split(';').length > head.split(',').length ? ';' : ',';
  const rows = [[]]; let cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  const [h, ...data] = rows.filter((r) => r.some((x) => x.trim()));
  if (!h) throw new Error('O arquivo está vazio.');
  const norm = h.map((x) => x.normalize('NFD').replace(/[^\w ]/g, '').toLowerCase().trim()), col = (...n) => norm.findIndex((x) => n.includes(x));
  const p = col('telefone', 'celular', 'whatsapp', 'phone', 'numero', 'fone'), n = col('nome', 'name'), e = col('email', 'e mail', 'mail');
  if (p < 0) throw new Error('Não achei a coluna "telefone" na primeira linha.');
  return data.map((r) => ({ phone: r[p], name: r[n] || '', email: (r[e] || '').trim() }));
}

export default function Contacts() {
  const { me, isAdmin } = useApp();
  const [q, setQ] = useState(''), [tag, setTag] = useState(''), [page, setPage] = useState(0), [edit, setEdit] = useState(null), [imp, setImp] = useState(false);
  const d = useData(`/contacts?${new URLSearchParams({ q, tag, page })}`, ['contact']);
  const pages = Math.ceil((d.data?.total || 0) / 50);
  return <Page title="Contatos" sub={d.data && plural(d.data.total, 'contato', 'contatos')} actions={<>{isAdmin && <button className="btn" onClick={() => setImp(true)}><Upload />Importar CSV</button>}<button className="btn primary" onClick={() => setEdit({ tags: [] })}><Plus />Novo contato</button></>}>
    <div className="filters"><div className="search"><Search /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder="Nome, telefone ou e-mail" aria-label="Buscar contatos" /></div>
      <select aria-label="Etiqueta" value={tag} onChange={(e) => { setTag(e.target.value); setPage(0); }}><option value="">Todas as etiquetas</option>{me.tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
    <Status q={d}>{d.data?.list.length ? <div className="table-wrap"><table><thead><tr><th>Nome</th><th>Telefone</th><th>E-mail</th><th>Etiquetas</th></tr></thead>
      <tbody>{d.data.list.map((c) => <tr key={c.id}><td><button className="cell-link" onClick={() => setEdit(c)}><Avatar name={c.name} />{c.name}</button></td><td className="num">{phone(c.phone)}</td><td>{c.email}</td><td><div className="chips">{c.tags.map((t) => <Tag key={t} id={t} />)}{!!c.opt_out && <span className="tag">Não recebe campanhas</span>}</div></td></tr>)}</tbody></table></div>
      : <Empty title={q || tag ? 'Nada encontrado' : 'Nenhum contato ainda'}>{q || tag ? 'Tente outra busca.' : 'Quem escreve para você entra aqui sozinho. Você também pode importar uma planilha CSV.'}</Empty>}</Status>
    {pages > 1 && <div className="pager"><button className="btn small" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button>Página {page + 1} de {pages}<button className="btn small" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Próxima</button></div>}
    {edit && <Edit c={edit} onClose={() => { setEdit(null); d.reload(); }} />}
    {imp && <Import onClose={() => { setImp(false); d.reload(); }} />}
  </Page>;
}
function Edit({ c, onClose }) {
  const { me, go, isAdmin } = useApp();
  const [tags, setTags] = useState(c.tags), [act, busy] = useAction(), [channel, setChannel] = useState(me.channels[0]?.id);
  return <Modal title={c.id ? c.name : 'Novo contato'} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); f.opt_out = !f.campaigns;
    if (await act(() => api(c.id ? 'PUT' : 'POST', c.id ? `/contacts/${c.id}` : '/contacts', { ...f, tags }), 'Contato salvo')) onClose(); }}>
    <Field label="Nome"><input name="name" required maxLength={120} defaultValue={c.name} /></Field>
    <Field label="Telefone" hint="DDD e número. Fora do Brasil, comece com + e o código do país."><input name="phone" type="tel" required defaultValue={c.phone && (c.phone.startsWith('55') ? phone(c.phone) : '+' + c.phone)} /></Field>
    <Field label="E-mail"><input name="email" type="email" defaultValue={c.email || ''} /></Field>
    <div className="field"><span>Etiquetas</span><TagPicker value={tags} onChange={setTags} /></div>
    <Field label="Anotações"><textarea name="notes" rows={3} defaultValue={c.notes || ''} /></Field>
    <label className="check"><input type="checkbox" name="campaigns" defaultChecked={!c.opt_out} />Pode receber campanhas</label>
    {c.id && me.channels.length > 0 && <div className="row"><select aria-label="Canal" value={channel} onChange={(e) => setChannel(e.target.value)}>{me.channels.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      <button type="button" className="btn" onClick={() => act(async () => { const r = await api('POST', '/chats', { contactId: c.id, channelId: channel }); go(`conversas/${r.id}`); })}>Conversar</button></div>}
    <div className="actions">{c.id && isAdmin && <button type="button" className="btn danger" onClick={async () => { if (confirm(`Excluir ${c.name} e todo o histórico de conversas? Isso não pode ser desfeito.`) && await act(() => api('DELETE', `/contacts/${c.id}`), 'Contato excluído')) onClose(); }}>Excluir</button>}<button className="btn primary" disabled={busy}>Salvar</button></div>
  </form></Modal>;
}
function Import({ onClose }) {
  const { me } = useApp();
  const [rows, setRows] = useState(null), [tag, setTag] = useState(''), [out, setOut] = useState(null), [act, busy] = useAction();
  if (out) return <Modal title="Importação concluída" onClose={onClose}><p>{plural(out.created, 'contato novo', 'contatos novos')} e {plural(out.updated, 'atualizado', 'atualizados')}.</p>
    {out.invalid.length > 0 && <p className="error">{plural(out.invalid.length, 'linha ficou de fora', 'linhas ficaram de fora')} por telefone inválido: {out.invalid.slice(0, 20).join(', ')}{out.invalid.length > 20 && '…'}</p>}<div className="actions"><button className="btn primary" onClick={onClose}>Fechar</button></div></Modal>;
  return <Modal title="Importar contatos" onClose={onClose}>
    <Field label="Arquivo CSV" hint="A primeira linha precisa ter as colunas nome e telefone. A coluna email é opcional."><input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files[0]; setRows(null); if (f) act(async () => { const b = await f.arrayBuffer(); let t; try { t = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { t = new TextDecoder('windows-1252').decode(b); } setRows(parseCsv(t)); }); }} /></Field>
    <Field label="Marcar todos com"><select value={tag} onChange={(e) => setTag(e.target.value)}><option value="">Nenhuma etiqueta</option>{me.tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
    <div className="actions"><button className="btn primary" disabled={busy || !rows?.length} onClick={() => act(async () => setOut(await api('POST', '/contacts/import', { rows, tagId: tag || null })))}>{rows ? `Importar ${plural(rows.length, 'linha', 'linhas')}` : 'Importar'}</button></div></Modal>;
}
