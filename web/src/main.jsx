import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MessagesSquare, Users, Columns3, Megaphone, Bot, ChartColumn, Settings, LogOut } from 'lucide-react';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import './style.css';
import { App, api } from './lib.jsx';
import Auth from './pages/Auth.jsx';
import Inbox from './pages/Inbox.jsx';
import Contacts from './pages/Contacts.jsx';
import Funnel from './pages/Funnel.jsx';
import Campaigns from './pages/Campaigns.jsx';
import Bots from './pages/Bots.jsx';
import Reports from './pages/Reports.jsx';
import SettingsPage from './pages/Settings.jsx';

const PAGES = [
  ['conversas', 'Conversas', MessagesSquare, Inbox], ['contatos', 'Contatos', Users, Contacts], ['funil', 'Funil', Columns3, Funnel],
  ['campanhas', 'Campanhas', Megaphone, Campaigns, 1], ['robos', 'Robôs', Bot, Bots, 1], ['relatorios', 'Relatórios', ChartColumn, Reports, 1], ['ajustes', 'Ajustes', Settings, SettingsPage],
];
const read = () => location.pathname.split('/').filter(Boolean);

function Root() {
  const [me, setMe] = useState();
  const [err, setErr] = useState('');
  const [path, setPath] = useState(read);
  const [msg, setMsg] = useState(null);
  const go = useCallback((p) => { history.pushState(null, '', '/' + p); setPath(read()); }, []);
  const toast = useCallback((text, bad) => setMsg({ text, bad, k: Math.random() }), []);
  const refresh = useCallback(async () => {
    try { setMe(await api('GET', '/me')); setErr(''); } catch (e) { if (e.status === 401) setMe(null); else setErr(e.message); }
  }, []);
  useEffect(() => {
    refresh();
    const back = () => setPath(read()), out = () => setMe(null);
    window.addEventListener('popstate', back); window.addEventListener('prosa:out', out);
    return () => { window.removeEventListener('popstate', back); window.removeEventListener('prosa:out', out); };
  }, [refresh]);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), msg.bad ? 7000 : 3500); return () => clearTimeout(t); }, [msg]);
  const uid = me?.user.id;
  useEffect(() => {
    if (!uid) return;
    const es = new EventSource('/api/events'); let first = true;
    const fire = (detail) => window.dispatchEvent(new CustomEvent('prosa', { detail }));
    es.onopen = () => { if (!first) { fire({ type: 'sync' }); refresh(); } first = false; };
    es.onmessage = (e) => { const d = JSON.parse(e.data); if (d.type === 'org' || d.type === 'team') refresh(); fire(d); };
    return () => es.close();
  }, [uid, refresh]);

  if (me === undefined) return err ? <div className="empty"><strong>Não deu para carregar</strong><p>{err}</p><button className="btn" onClick={refresh}>Tentar de novo</button></div> : null;
  if (!me) return <Auth onDone={refresh} />;
  const pages = PAGES.filter((p) => !p[4] || me.user.role === 'admin');
  const cur = pages.find((p) => p[0] === path[0]) || pages[0], View = cur[3];
  return <App.Provider value={{ me, refresh, toast, go, sub: path[1], isAdmin: me.user.role === 'admin' }}>
    <div className={`shell ${cur[0] === 'conversas' && path[1] ? 'in-chat' : ''}`}>
      <nav className="nav" aria-label="Principal">
        <img src="/icon.svg" alt="Prosa" width="34" height="34" />
        {pages.map(([id, label, Icon]) => <a key={id} href={'/' + id} aria-current={cur[0] === id ? 'page' : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(id); }}><Icon /><span>{label}</span></a>)}
        <button className="out" title={`Sair da conta de ${me.user.name}`} onClick={async () => { await api('POST', '/logout').catch(() => {}); history.replaceState(null, '', '/'); setPath([]); setMe(null); }}><LogOut /><span>Sair</span></button>
      </nav>
      <View key={cur[0]} />
    </div>
    <div aria-live="polite" className="toasts">{msg && <div key={msg.k} className={`toast ${msg.bad ? 'bad' : ''}`}>{msg.text}</div>}</div>
  </App.Provider>;
}
createRoot(document.getElementById('root')).render(<Root />);
