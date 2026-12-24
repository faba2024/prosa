import { useState } from 'react';
import { useData, Page, Status, Empty, plural } from '../lib.jsx';

const dur = (ms) => { if (ms == null) return 'Sem dados'; const m = Math.round(ms / 6e4); return m < 1 ? 'Menos de 1 min' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${(m / 1440).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} dias`; };
const note = (r) => (r.rating == null ? 'Sem notas' : r.rating.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const dm = (d) => d.slice(8) + '/' + d.slice(5, 7);
const SERIES = [['in', 'Recebidas', '#1b6fc2'], ['out', 'Enviadas', '#c47600']];

export default function Reports() {
  const [days, setDays] = useState(30), q = useData(`/reports?days=${days}`), d = q.data;
  return <Page title="Relatórios">
    <div className="tabs left">{[7, 30, 90].map((n) => <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>{n} dias</button>)}</div>
    <Status q={q}>{d && <div className={`stack ${q.stale ? 'stale' : ''}`}>
      <dl className="stats">{[['Atendimentos', d.total.total.toLocaleString('pt-BR'), plural(d.total.closed, 'finalizado', 'finalizados')], ['Primeira resposta', dur(d.total.firstReply), 'tempo médio'], ['Até finalizar', dur(d.total.resolution), 'tempo médio'], ['Nota dos clientes', note(d.total), `${plural(d.total.ratings, 'avaliação', 'avaliações')}, de 1 a 5`]].map(([k, v, s]) => <div key={k}><dt>{k}</dt><dd>{v}<small>{s}</small></dd></div>)}</dl>
      <section className="card"><div className="between"><h2>Mensagens por dia</h2><div className="legend">{SERIES.map(([k, l, c]) => <span key={k}><i style={{ background: c }} />{l}</span>)}</div></div>
        {d.days.some((x) => x.in || x.out) ? <Chart days={d.days} /> : <Empty title="Sem mensagens no período">Escolha um período maior.</Empty>}
        <details><summary>Ver em tabela</summary><div className="table-wrap"><table><thead><tr><th>Dia</th><th>Recebidas</th><th>Enviadas</th></tr></thead><tbody>{d.days.map((x) => <tr key={x.day}><td>{dm(x.day)}</td><td className="num">{x.in}</td><td className="num">{x.out}</td></tr>)}</tbody></table></div></details></section>
      <Table title="Por atendente" rows={d.users} /><Table title="Por setor" rows={d.sectors} />
    </div>}</Status></Page>;
}
const Table = ({ title, rows }) => <section className="card"><h2>{title}</h2>{rows.length ? <div className="table-wrap"><table><thead><tr><th>Nome</th><th>Atendimentos</th><th>Finalizados</th><th>Primeira resposta</th><th>Até finalizar</th><th>Nota</th></tr></thead><tbody>{rows.map((r) => <tr key={r.name}><td>{r.name}</td><td className="num">{r.total}</td><td className="num">{r.closed}</td><td className="num">{dur(r.firstReply)}</td><td className="num">{dur(r.resolution)}</td><td className="num">{note(r)}</td></tr>)}</tbody></table></div> : <p>Nenhum atendimento no período.</p>}</section>;
function Chart({ days }) {
  const [hover, setHover] = useState(null);
  const top = Math.max(4, ...days.flatMap((d) => [d.in, d.out])), unit = 10 ** Math.floor(Math.log10(top / 4)), step = Math.max(1, [1, 2, 5, 10].map((k) => k * unit).find((k) => k * 4 >= top)), max = step * 4;
  const every = Math.ceil(days.length / 8), h = hover != null && days[hover];
  return <div className="chart" onMouseLeave={() => setHover(null)}>
    <div className="grid" aria-hidden>{[4, 3, 2, 1, 0].map((i) => <span key={i} style={{ bottom: `${i * 25}%` }}><em>{step * i}</em></span>)}</div>
    <div className="bars">{days.map((d, i) => <div key={d.day} tabIndex={0} role="img" aria-label={`${dm(d.day)}: ${d.in} recebidas, ${d.out} enviadas`} className={hover === i ? 'on' : ''} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
      {SERIES.map(([k, , c]) => <i key={k} style={{ height: `${(d[k] / max) * 100}%`, background: c }} />)}{(days.length - 1 - i) % every === 0 && <time>{dm(d.day)}</time>}</div>)}</div>
    {h && <div className="tip" style={{ left: `${Math.min(88, Math.max(8, ((hover + 0.5) / days.length) * 100))}%` }}><small>{dm(h.day)}</small>{SERIES.map(([k, l, c]) => <span key={k}><i style={{ background: c }} /><b>{h[k]}</b> {l.toLowerCase()}</span>)}</div>}
  </div>;
}
