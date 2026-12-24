import express from 'express';
import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { all, get, run, insert, update, tx, now, encrypt, decrypt, sha, token, hashPass, checkPass, UPLOADS } from './db.js';
import * as E from './engine.js';
import { fetchMedia, testChannel, validSignature, parseWebhook } from './whatsapp.js';
import { validHookUrl } from './hooks.js';
import { PLANS } from './plans.js';

const { fail, emit } = E;
const app = express();
export default app;
app.disable('x-powered-by');
// Número de proxies, ou "cloudflare" para confiar na rede interna da hospedagem e nos IPs da Cloudflare
// (cloudflare.com/ips). Assim vale o IP real do visitante, e não um inventado por ele no cabeçalho.
const CLOUDFLARE = ['loopback', 'linklocal', 'uniquelocal', '100.64.0.0/10', '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32'];
const proxy = process.env.TRUST_PROXY;
if (proxy) app.set('trust proxy', proxy === 'cloudflare' ? CLOUDFLARE : Number(proxy) || false);
app.get('/healthz', (_req, res) => { get('SELECT 1 FROM orgs LIMIT 1'); res.set('cache-control', 'no-store').json({ ok: true }); });
app.use((req, res, next) => {
  res.set({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin',
    'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
  next();
});
app.use(express.json({ limit: '22mb', verify: (req, _res, buf) => { if (req.url.startsWith('/webhooks/')) req.raw = buf; } }));

// ---- validação ----
const str = (v, label, max = 200, optional) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s && !optional) throw fail(400, `Preencha: ${label}.`);
  if (s.length > max) throw fail(400, `${label}: no máximo ${max} caracteres.`);
  return s;
};
const emailOf = (v) => { const s = str(v, 'e-mail').toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(s)) throw fail(400, 'E-mail inválido.'); return s; };
const passOf = (v) => { if (typeof v !== 'string' || v.length < 8 || v.length > 200) throw fail(400, 'A senha precisa ter pelo menos 8 caracteres.'); return v; };
const own = (table, id, org) => {
  const r = Number.isInteger(Number(id)) && get(`SELECT * FROM ${table} WHERE id = ? AND org_id = ?`, Number(id), org);
  if (!r) throw fail(404, 'Registro não encontrado.');
  return r;
};
const ownOpt = (table, id, org) => (id ? own(table, id, org).id : null);
const future = (v) => { const t = Number(v); if (!Number.isFinite(t) || t < now() - 60000 || t > now() + 366 * 864e5) throw fail(400, 'Escolha uma data futura, em até um ano.'); return t; };
const ids = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number))];
const marks = (a) => a.map(() => '?').join();

// ---- limite de tentativas ----
const hits = new Map();
const limit = (key, max, ms) => {
  const h = hits.get(key), t = now();
  if (!h || h.until < t) hits.set(key, { n: 1, until: t + ms });
  else if (++h.n > max) throw fail(429, 'Muitas tentativas. Aguarde alguns minutos.');
};
setInterval(() => { for (const [k, h] of hits) if (h.until < now()) hits.delete(k); }, 60000).unref();

// ---- sessão ----
const cookieOf = (req) => /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
const cookieOpts = (req) => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' });
const login = (req, res, userId) => {
  const t = token(32), ms = 30 * 864e5;
  insert('sessions', { token_hash: sha(t), user_id: userId, expires_at: now() + ms });
  res.cookie('sid', t, { ...cookieOpts(req), maxAge: ms });
};
const DUMMY = hashPass('senha-que-ninguem-usa');

app.post('/api/signup', (req, res) => {
  limit(`signup:${req.ip}`, 10, 36e5);
  const b = req.body || {};
  const row = { name: str(b.name, 'seu nome', 80), email: emailOf(b.email), pass: hashPass(passOf(b.password)), role: 'admin' };
  const company = str(b.company, 'nome da empresa', 80);
  if (get('SELECT 1 FROM users WHERE email = ?', row.email)) throw fail(409, 'Este e-mail já tem conta. Entre com ele.');
  login(req, res, createOrg(company, row).userId);
  res.json({ ok: true });
});
export function createOrg(company, user) {
  return tx(() => {
    const org_id = insert('orgs', { name: company, created_at: now(), away_message: 'Olá! Recebemos sua mensagem fora do horário de atendimento. Respondemos assim que voltarmos.' });
    const userId = insert('users', { ...user, org_id });
    const [vendas, suporte] = ['Vendas', 'Suporte'].map((name) => {
      const id = insert('sectors', { org_id, name });
      insert('sector_users', { sector_id: id, user_id: userId });
      return id;
    });
    for (const [name, color] of [['Novo cliente', '#1f7a5c'], ['Aguardando pagamento', '#a15c00'], ['VIP', '#7048b6']]) insert('tags', { org_id, name, color });
    ['Primeiro contato', 'Proposta enviada', 'Negociação', 'Ganho', 'Perdido'].forEach((name, position) => insert('stages', { org_id, name, position }));
    insert('quick_replies', { org_id, shortcut: 'ola', body: 'Olá, {nome}! Como posso ajudar?' });
    const bot = insert('bots', { org_id, name: 'Recepção', steps: JSON.stringify([
      { id: 'a', type: 'menu', text: 'Olá! Você está falando com a ' + company + '. Com quem quer falar?', options: [{ label: 'Vendas', next: 'b' }, { label: 'Suporte', next: 'c' }] },
      { id: 'b', type: 'question', field: 'name', text: 'Ótimo! Qual é o seu nome?', next: 'd' },
      { id: 'c', type: 'transfer', text: 'Certo, já chamei o suporte. Enquanto isso, conte o que aconteceu.', sectorId: suporte },
      { id: 'd', type: 'transfer', text: 'Obrigado, {nome}. Alguém de vendas já vai falar com você.', sectorId: vendas },
    ]) });
    insert('channels', { org_id, name: 'Canal de teste', type: 'teste', bot_id: bot });
    return { orgId: org_id, userId };
  });
}
app.post('/api/login', (req, res) => {
  const email = str(req.body?.email, 'e-mail').toLowerCase(), pass = String(req.body?.password ?? '');
  limit(`ip:${req.ip}`, 50, 9e5); limit(`login:${req.ip}:${email}`, 8, 9e5);
  const u = get('SELECT * FROM users WHERE email = ?', email);
  if (!checkPass(pass.slice(0, 200), u?.pass || DUMMY) || !u?.active) throw fail(401, 'E-mail ou senha incorretos.');
  login(req, res, u.id);
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => {
  run('DELETE FROM sessions WHERE token_hash = ?', sha(cookieOf(req) || ''));
  res.clearCookie('sid', cookieOpts(req)).json({ ok: true });
});

// ---- webhook do WhatsApp ----
app.get('/webhooks/whatsapp/:key', (req, res) => {
  const c = get('SELECT * FROM channels WHERE hook_key = ?', req.params.key);
  if (!c || req.query['hub.mode'] !== 'subscribe' || req.query['hub.verify_token'] !== c.verify_token) return res.sendStatus(403);
  res.type('text/plain').send(String(req.query['hub.challenge']));
});
app.post('/webhooks/whatsapp/:key', (req, res) => {
  const c = get('SELECT * FROM channels WHERE hook_key = ?', req.params.key);
  if (!c || !validSignature(c, req.raw, req.get('x-hub-signature-256'))) return res.sendStatus(401);
  const { messages, statuses } = parseWebhook(c, req.body);
  update('channels', c.id, { last_event_at: now() });
  for (const m of messages) E.receive(c, m);
  for (const s of statuses) E.applyStatus(c.org_id, s);
  res.sendStatus(200);
});

// ---- API pública ----
const v1 = express.Router();
v1.use((req, _res, next) => {
  const k = /^Bearer (\S+)$/.exec(req.get('authorization') || '')?.[1];
  const org = k && get('SELECT * FROM orgs WHERE api_key_hash = ?', sha(k));
  if (!org) throw fail(401, 'Chave de API inválida.');
  limit(`api:${org.id}`, 120, 60000);
  req.org = org.id;
  next();
});
v1.post('/messages', async (req, res) => {
  const { phone, name, text, template, channelId } = req.body || {};
  const ch = own('channels', channelId, req.org);
  const body = str(text, 'text', 4000);
  if (template && (typeof template.name !== 'string' || (template.params && !Array.isArray(template.params)))) throw fail(400, 'template inválido.');
  const chat = E.ensureChat(E.ensureContact(req.org, phone, typeof name === 'string' ? name : ''), ch.id);
  const m = await E.send(chat, { body, author: 'API', template: template && { ...template, params: template.params?.map(String) } });
  res.status(m.status === 'failed' ? 502 : 201).json({ messageId: m.id, chatId: chat.id, status: m.status, error: m.error });
});
v1.get('/channels', (req, res) => res.json(all('SELECT id, name, type FROM channels WHERE org_id = ?', req.org)));
v1.get('/contacts', (req, res) => res.json(all('SELECT id, name, phone, email FROM contacts WHERE org_id = ? AND id > ? ORDER BY id LIMIT 100', req.org, Number(req.query.after) || 0)));
app.use('/api/v1', v1);

// ---- API do painel ----
const api = express.Router();
app.use('/api', api);
api.use((req, _res, next) => {
  const u = get(`SELECT u.id, u.org_id, u.name, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`, sha(cookieOf(req) || ''), now());
  if (!u) throw fail(401, 'Entre para continuar.');
  req.user = u; req.org = u.org_id;
  next();
});
const admin = (req, _res, next) => { if (req.user.role !== 'admin') throw fail(403, 'Só administradores podem fazer isso.'); next(); };
const planCheck = (org, what) => {
  const plan = PLANS[get('SELECT plan FROM orgs WHERE id = ?', org).plan];
  const n = get(`SELECT COUNT(*) n FROM ${what} WHERE org_id = ?${what === 'users' ? ' AND active = 1' : ''}`, org).n;
  if (n >= plan[what]) throw fail(402, `O plano ${plan.name} permite ${plan[what]} ${what === 'users' ? 'usuários' : 'canais'}. Mude de plano para adicionar mais.`);
};

api.get('/events', (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
  res.write('retry: 3000\n\n');
  const off = E.addClient({ orgId: req.org, userId: req.user.id, res });
  const ping = setInterval(() => res.write(':\n\n'), 25000);
  emit(req.org, 'team');
  req.on('close', () => { clearInterval(ping); off(); emit(req.org, 'team'); });
});

// Dados de apoio usados em todas as telas
api.get('/me', (req, res) => {
  const org = get('SELECT * FROM orgs WHERE id = ?', req.org), isAdmin = req.user.role === 'admin';
  const links = all('SELECT su.* FROM sector_users su JOIN sectors s ON s.id = su.sector_id WHERE s.org_id = ?', req.org);
  res.json({
    user: req.user,
    org: { id: org.id, name: org.name, plan: { ...PLANS[org.plan], id: org.plan }, askRating: !!org.ask_rating, hours: org.hours && JSON.parse(org.hours), awayMessage: org.away_message || '',
      ...(isAdmin && { hasApiKey: !!org.api_key_hash, hookUrl: org.hook_url || '' }) },
    users: all('SELECT id, name, role, active, email FROM users WHERE org_id = ? ORDER BY name', req.org).map((u) => ({ ...u, email: isAdmin ? u.email : undefined, active: !!u.active, online: E.isOnline(u.id), sectors: links.filter((l) => l.user_id === u.id).map((l) => l.sector_id) })),
    sectors: all('SELECT * FROM sectors WHERE org_id = ? ORDER BY name', req.org),
    tags: all('SELECT * FROM tags WHERE org_id = ? ORDER BY name', req.org),
    stages: all('SELECT * FROM stages WHERE org_id = ? ORDER BY position', req.org),
    quick: all('SELECT * FROM quick_replies WHERE org_id = ? ORDER BY shortcut', req.org),
    channels: all('SELECT id, name, type, bot_id, phone_number_id, last_event_at, hook_key, verify_token FROM channels WHERE org_id = ? ORDER BY id', req.org)
      .map(({ hook_key, verify_token, ...c }) => (isAdmin ? { ...c, hook_key, verify_token } : c)),
  });
});
api.put('/me/password', (req, res) => {
  limit(`pass:${req.user.id}`, 8, 9e5);
  if (!checkPass(String(req.body?.current ?? '').slice(0, 200), get('SELECT pass FROM users WHERE id = ?', req.user.id).pass)) throw fail(400, 'A senha atual está incorreta.');
  update('users', req.user.id, { pass: hashPass(passOf(req.body.password)) });
  run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', req.user.id, sha(cookieOf(req)));
  res.json({ ok: true });
});

// ---- conversas ----
// Atendente vê o que é dele, o que está sem setor e o que é dos seus setores. Admin vê tudo.
const SEE = `(? = 'admin' OR c.user_id = ? OR (c.user_id IS NULL AND c.sector_id IS NULL) OR c.sector_id IN (SELECT sector_id FROM sector_users WHERE user_id = ?))`;
const seeArgs = (req) => [req.user.role, req.user.id, req.user.id];
const chatFor = (req) => {
  const c = get(`SELECT c.* FROM chats c WHERE c.id = ? AND c.org_id = ? AND ${SEE}`, Number(req.params.id), req.org, ...seeArgs(req));
  if (!c) throw fail(404, 'Conversa não encontrada.');
  return c;
};
const TABS = { mine: "c.status = 'open' AND c.user_id = @me", waiting: "c.status = 'waiting'", team: "c.status = 'open' AND c.user_id <> @me", bot: "c.status = 'bot'", closed: "c.status = 'closed'" };
const tabSql = (t, me) => TABS[t].replace('@me', me);
api.get('/chats', (req, res) => {
  const tab = Object.hasOwn(TABS, req.query.tab) ? req.query.tab : 'mine';
  const q = `%${String(req.query.q || '').trim()}%`, sector = Number(req.query.sector) || 0, tag = Number(req.query.tag) || 0;
  const base = `FROM chats c JOIN contacts k ON k.id = c.contact_id WHERE c.org_id = ? AND ${SEE}`;
  const list = all(`SELECT c.id, c.status, c.unread, c.last_text, c.last_at, c.sector_id, c.user_id, c.channel_id, k.id contact_id, k.name, k.phone,
      (SELECT group_concat(tag_id) FROM contact_tags WHERE contact_id = k.id) tags ${base}
      AND ${tabSql(tab, req.user.id)} AND (k.name LIKE ? OR k.phone LIKE ? OR c.last_text LIKE ?) AND (? = 0 OR c.sector_id = ?)
      AND (? = 0 OR k.id IN (SELECT contact_id FROM contact_tags WHERE tag_id = ?)) ORDER BY c.last_at DESC LIMIT 100`,
  req.org, ...seeArgs(req), q, q, q, sector, sector, tag, tag).map((c) => ({ ...c, tags: c.tags ? c.tags.split(',').map(Number) : [] }));
  const counts = Object.fromEntries(['mine', 'waiting', 'team', 'bot'].map((t) => [t, get(`SELECT COUNT(*) n ${base} AND ${tabSql(t, req.user.id)}`, req.org, ...seeArgs(req)).n]));
  res.json({ list, counts });
});
const contactFull = (id) => ({ ...get('SELECT * FROM contacts WHERE id = ?', id), tags: all('SELECT tag_id FROM contact_tags WHERE contact_id = ?', id).map((t) => t.tag_id) });
api.get('/chats/:id', (req, res) => {
  const c = chatFor(req), before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const rows = all(`SELECT id, kind, author, body, media_type, media_name, (media_file IS NOT NULL OR media_ref IS NOT NULL) has_media, status, error, created_at
    FROM messages WHERE chat_id = ? AND id < ? ORDER BY id DESC LIMIT 61`, c.id, before);
  res.json({ chat: { ...c, bot_state: undefined, canWrite: E.windowOpen(c) }, contact: contactFull(c.contact_id), more: rows.length > 60, messages: rows.slice(0, 60).reverse(),
    scheduled: all("SELECT id, body, send_at FROM scheduled WHERE chat_id = ? AND status = 'pending' ORDER BY send_at", c.id),
    deals: all('SELECT * FROM deals WHERE contact_id = ? ORDER BY id DESC', c.contact_id) });
});
api.post('/chats', (req, res) => {
  const k = own('contacts', req.body?.contactId, req.org), ch = own('channels', req.body.channelId, req.org);
  const c = E.ensureChat(k, ch.id);
  if (c.status === 'closed') E.assign(c, { userId: req.user.id, sectorId: null }, `${req.user.name} iniciou a conversa`);
  else if (!get(`SELECT 1 FROM chats c WHERE c.id = ? AND ${SEE}`, c.id, ...seeArgs(req))) throw fail(409, 'Este contato já está em atendimento em outro setor.');
  res.json({ id: c.id });
});
api.post('/chats/:id/read', (req, res) => {
  const c = chatFor(req);
  if (c.unread) { update('chats', c.id, { unread: 0 }); emit(req.org, 'read', c.id); }
  res.json({ ok: true });
});

const SAFE_INLINE = /^(image\/(png|jpeg|gif|webp)|audio\/(mpeg|ogg|mp4|aac|amr|webm|wav)|video\/(mp4|webm)|application\/pdf)$/;
const saveFile = (buf) => { const f = token(18); writeFileSync(join(UPLOADS, f), buf, { mode: 0o600 }); return f; };
const upload = (f) => {
  if (!f) return undefined;
  const buf = Buffer.from(String(f.data || ''), 'base64');
  if (!buf.length || buf.length > 16e6) throw fail(400, 'O arquivo deve ter até 16 MB.');
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(f.type) ? f.type : 'application/octet-stream';
  return { type, name: str(f.name, 'nome do arquivo', 200).replace(/[\\/\r\n"]/g, '_'), file: saveFile(buf) };
};
api.post('/chats/:id/messages', async (req, res) => {
  let c = chatFor(req);
  const b = req.body || {}, body = str(b.body, 'mensagem', 4000, Boolean(b.file));
  if (b.note) {
    insert('messages', { org_id: req.org, chat_id: c.id, kind: 'note', author: req.user.name, user_id: req.user.id, body, created_at: now() });
    emit(req.org, 'chat', c.id);
    return res.status(201).json({ ok: true });
  }
  const template = b.template && { name: str(b.template.name, 'nome do modelo', 512), language: str(b.template.language || 'pt_BR', 'idioma', 10), params: (Array.isArray(b.template.params) ? b.template.params : []).map((p) => str(p, 'variável do modelo', 1000)) };
  if (!template && !E.windowOpen(c)) throw fail(409, 'O cliente não escreve há mais de 24 horas. Envie um modelo aprovado.');
  // Responder uma conversa sem dono é o mesmo que assumi-la.
  if (c.status !== 'open') { E.assign(c, { userId: req.user.id }, `${req.user.name} assumiu a conversa`); c = get('SELECT * FROM chats WHERE id = ?', c.id); }
  const m = await E.send(c, { body, user: req.user, media: upload(b.file), template });
  res.status(201).json({ id: m.id, status: m.status, error: m.error });
});
api.post('/chats/:id/take', (req, res) => {
  const c = chatFor(req);
  if (c.status === 'open' && c.user_id && c.user_id !== req.user.id && req.user.role !== 'admin') throw fail(409, 'Outra pessoa já assumiu esta conversa.');
  E.assign(c, { userId: req.user.id }, `${req.user.name} assumiu a conversa`);
  res.json({ ok: true });
});
api.post('/chats/:id/transfer', (req, res) => {
  const c = chatFor(req), sectorId = ownOpt('sectors', req.body?.sectorId, req.org);
  const u = req.body?.userId ? own('users', req.body.userId, req.org) : null;
  if (u && !u.active) throw fail(400, 'Esta pessoa está desativada.');
  if (!u && !sectorId) throw fail(400, 'Escolha um setor ou uma pessoa.');
  if (u) E.assign(c, { userId: u.id, sectorId }, `${req.user.name} transferiu para ${u.name}`);
  else { E.log(c, `${req.user.name} transferiu a conversa`); E.enqueue(c, sectorId); }
  res.json({ ok: true });
});
api.post('/chats/:id/close', async (req, res) => {
  const c = chatFor(req);
  if (c.status === 'closed') throw fail(409, 'Esta conversa já foi finalizada.');
  await E.closeChat(c, req.user.name);
  res.json({ ok: true });
});
api.post('/chats/:id/schedule', (req, res) => {
  const c = chatFor(req);
  insert('scheduled', { org_id: req.org, chat_id: c.id, user_id: req.user.id, body: str(req.body?.body, 'mensagem', 4000), send_at: future(req.body.sendAt) });
  emit(req.org, 'chat', c.id);
  res.status(201).json({ ok: true });
});
api.delete('/chats/:id/schedule/:sid', (req, res) => {
  run("DELETE FROM scheduled WHERE id = ? AND chat_id = ? AND status = 'pending'", Number(req.params.sid), chatFor(req).id);
  emit(req.org, 'chat', Number(req.params.id));
  res.json({ ok: true });
});
api.get('/media/:id', async (req, res) => {
  const m = own('messages', req.params.id, req.org);
  req.params.id = m.chat_id; chatFor(req);
  if (!m.media_file && !m.media_ref) throw fail(404, 'Arquivo não encontrado.');
  if (!m.media_file) {
    const ch = get('SELECT c.* FROM channels c JOIN chats t ON t.channel_id = c.id WHERE t.id = ?', m.chat_id);
    m.media_file = saveFile(await fetchMedia(ch, m.media_ref).catch((e) => { throw fail(502, `Não foi possível baixar o arquivo do WhatsApp: ${e.message}`); }));
    update('messages', m.id, { media_file: m.media_file });
  }
  const inline = SAFE_INLINE.test(m.media_type || '');
  res.set({ 'content-type': inline ? m.media_type : 'application/octet-stream', 'cache-control': 'private, max-age=86400',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(m.media_name || 'arquivo')}` });
  res.sendFile(join(UPLOADS, basename(m.media_file)));
});
// Faz o papel do cliente no canal de teste
api.post('/simulate', async (req, res) => {
  const ch = own('channels', req.body?.channelId, req.org);
  if (ch.type !== 'teste') throw fail(400, 'Só o canal de teste aceita mensagens simuladas.');
  await E.receive(ch, { phone: E.normPhone(req.body.phone), name: str(req.body.name, 'nome', 80, true), body: str(req.body.body, 'mensagem', 4000) });
  res.json({ ok: true });
});
api.get('/simulate', (req, res) => {
  const ch = own('channels', req.query.channelId, req.org);
  if (ch.type !== 'teste') throw fail(400, 'Canal inválido.');
  res.json(all(`SELECT m.id, m.kind, m.body, m.media_name, m.created_at FROM messages m JOIN chats c ON c.id = m.chat_id JOIN contacts k ON k.id = c.contact_id
    WHERE k.org_id = ? AND k.phone = ? AND c.channel_id = ? AND m.kind IN ('in','out') ORDER BY m.id DESC LIMIT 40`, req.org, E.normPhone(req.query.phone), ch.id).reverse());
});

// ---- contatos ----
const setTags = (id, tags, org) => { run('DELETE FROM contact_tags WHERE contact_id = ?', id); for (const t of ids(tags)) insert('contact_tags', { contact_id: id, tag_id: own('tags', t, org).id }); };
api.get('/contacts', (req, res) => {
  const q = `%${String(req.query.q || '').trim()}%`, tag = Number(req.query.tag) || 0, page = Math.max(0, Number(req.query.page) || 0);
  const w = 'FROM contacts k WHERE org_id = ? AND (name LIKE ? OR phone LIKE ? OR email LIKE ?) AND (? = 0 OR id IN (SELECT contact_id FROM contact_tags WHERE tag_id = ?))', a = [req.org, q, q, q, tag, tag];
  res.json({ total: get(`SELECT COUNT(*) n ${w}`, ...a).n, list: all(`SELECT k.*, (SELECT group_concat(tag_id) FROM contact_tags WHERE contact_id = k.id) tags ${w} ORDER BY name COLLATE NOCASE LIMIT 50 OFFSET ?`, ...a, page * 50)
    .map((c) => ({ ...c, tags: c.tags ? c.tags.split(',').map(Number) : [] })) });
});
const contactRow = (b) => ({ name: str(b.name, 'nome', 120), phone: E.normPhone(b.phone), email: b.email ? emailOf(b.email) : null, notes: str(b.notes, 'anotações', 4000, true), opt_out: b.opt_out ? 1 : 0 });
api.post('/contacts', (req, res) => {
  const row = contactRow(req.body || {});
  if (get('SELECT 1 FROM contacts WHERE org_id = ? AND phone = ?', req.org, row.phone)) throw fail(409, 'Já existe um contato com este telefone.');
  const id = tx(() => { const i = insert('contacts', { ...row, org_id: req.org, created_at: now() }); setTags(i, req.body.tags, req.org); return i; });
  res.status(201).json(contactFull(id));
});
api.put('/contacts/:id', (req, res) => {
  const c = own('contacts', req.params.id, req.org), row = contactRow({ ...c, ...req.body });
  if (get('SELECT 1 FROM contacts WHERE org_id = ? AND phone = ? AND id <> ?', req.org, row.phone, c.id)) throw fail(409, 'Já existe um contato com este telefone.');
  tx(() => { update('contacts', c.id, row); if (req.body.tags) setTags(c.id, req.body.tags, req.org); });
  emit(req.org, 'contact', c.id);
  res.json(contactFull(c.id));
});
api.delete('/contacts/:id', admin, (req, res) => { run('DELETE FROM contacts WHERE id = ?', own('contacts', req.params.id, req.org).id); emit(req.org, 'contact'); res.json({ ok: true }); });
api.post('/contacts/import', admin, (req, res) => {
  const rows = req.body?.rows;
  if (!Array.isArray(rows) || !rows.length || rows.length > 10000) throw fail(400, 'Envie de 1 a 10.000 contatos por vez.');
  const tagId = ownOpt('tags', req.body.tagId, req.org), out = { created: 0, updated: 0, invalid: [] };
  tx(() => rows.forEach((r, i) => {
    let phone; try { phone = E.normPhone(r?.phone); } catch { return void out.invalid.push(i + 2); }
    const name = String(r.name || '').trim().slice(0, 120), email = /^\S+@\S+\.\S+$/.test(r.email || '') ? r.email.toLowerCase() : null;
    const c = get('SELECT * FROM contacts WHERE org_id = ? AND phone = ?', req.org, phone);
    if (c) { update('contacts', c.id, { name: name || c.name, email: email || c.email }); out.updated++; }
    else out.created++;
    const id = c?.id || insert('contacts', { org_id: req.org, phone, name: name || `+${phone}`, email, created_at: now() });
    if (tagId) run('INSERT OR IGNORE INTO contact_tags VALUES (?, ?)', id, tagId);
  }));
  res.json(out);
});

// ---- funil ----
api.get('/deals', (req, res) => res.json(all('SELECT d.*, k.name contact_name, k.phone FROM deals d JOIN contacts k ON k.id = d.contact_id WHERE d.org_id = ? ORDER BY d.id DESC', req.org)));
const dealRow = (b, org) => {
  const cents = Math.round(Number(b.cents) || 0);
  if (cents < 0 || cents > 1e12) throw fail(400, 'Valor inválido.');
  return { title: str(b.title, 'título', 160), cents, stage_id: own('stages', b.stage_id, org).id, contact_id: own('contacts', b.contact_id, org).id };
};
api.post('/deals', (req, res) => { const id = insert('deals', { ...dealRow(req.body || {}, req.org), org_id: req.org, created_at: now() }); emit(req.org, 'deal'); res.status(201).json({ id }); });
api.put('/deals/:id', (req, res) => { const d = own('deals', req.params.id, req.org); update('deals', d.id, dealRow({ ...d, ...req.body }, req.org)); emit(req.org, 'deal'); res.json({ ok: true }); });
api.delete('/deals/:id', (req, res) => { run('DELETE FROM deals WHERE id = ?', own('deals', req.params.id, req.org).id); emit(req.org, 'deal'); res.json({ ok: true }); });
api.put('/stages', admin, (req, res) => {
  const list = req.body?.stages;
  if (!Array.isArray(list) || !list.length || list.length > 12) throw fail(400, 'O funil precisa ter de 1 a 12 etapas.');
  tx(() => {
    const keep = list.filter((s) => s.id).map((s) => own('stages', s.id, req.org).id);
    for (const s of all('SELECT * FROM stages WHERE org_id = ?', req.org)) if (!keep.includes(s.id)) {
      if (get('SELECT 1 FROM deals WHERE stage_id = ?', s.id)) throw fail(409, `Mova os negócios de "${s.name}" antes de excluir a etapa.`);
      run('DELETE FROM stages WHERE id = ?', s.id);
    }
    list.forEach((s, position) => { const row = { name: str(s.name, 'nome da etapa', 40), position }; s.id ? update('stages', s.id, row) : insert('stages', { ...row, org_id: req.org }); });
  });
  emit(req.org, 'org'); res.json({ ok: true });
});

// ---- campanhas ----
const audience = (org, tagIds) => {
  const t = ids(tagIds);
  return all(`SELECT id FROM contacts WHERE org_id = ? AND opt_out = 0 ${t.length ? `AND id IN (SELECT contact_id FROM contact_tags WHERE tag_id IN (${marks(t)}))` : ''}`, org, ...t);
};
api.get('/campaigns', admin, (req, res) => res.json(all(`SELECT c.*, h.name channel_name, COUNT(i.contact_id) total,
  SUM(i.status IN ('pending','sending')) pending, SUM(i.status = 'failed') failed, SUM(i.status = 'skipped') skipped, SUM(i.status = 'sent') sent,
  SUM(m.status IN ('delivered','read')) delivered, SUM(m.status = 'read') was_read
  FROM campaigns c JOIN channels h ON h.id = c.channel_id LEFT JOIN campaign_items i ON i.campaign_id = c.id LEFT JOIN messages m ON m.id = i.message_id
  WHERE c.org_id = ? GROUP BY c.id ORDER BY c.id DESC`, req.org)));
api.get('/campaigns/audience', admin, (req, res) => res.json({ total: audience(req.org, String(req.query.tags || '').split(',').filter(Boolean)).length }));
api.post('/campaigns', admin, (req, res) => {
  const b = req.body || {}, ch = own('channels', b.channelId, req.org), to = audience(req.org, b.tags);
  if (ch.type === 'whatsapp' && !b.template) throw fail(400, 'Campanhas no WhatsApp precisam de um modelo aprovado pela Meta.');
  if (!to.length) throw fail(400, 'Nenhum contato recebe esta campanha. Escolha outras etiquetas.');
  const id = tx(() => {
    const cid = insert('campaigns', { org_id: req.org, channel_id: ch.id, name: str(b.name, 'nome da campanha', 80), body: str(b.body, 'mensagem', 1024),
      template: str(b.template, 'modelo', 512, true) || null, language: str(b.language || 'pt_BR', 'idioma', 10), start_at: b.startAt ? future(b.startAt) : now(), created_at: now() });
    for (const c of to) insert('campaign_items', { campaign_id: cid, contact_id: c.id });
    return cid;
  });
  res.status(201).json({ id });
});
api.post('/campaigns/:id/:action', admin, (req, res) => {
  const c = own('campaigns', req.params.id, req.org), to = { pause: ['running', 'paused'], resume: ['paused', 'running'] }[req.params.action];
  if (!to || c.status !== to[0]) throw fail(409, 'A campanha já mudou de situação.');
  update('campaigns', c.id, { status: to[1] }); emit(req.org, 'campaign'); res.json({ ok: true });
});
api.get('/campaigns/:id/failures', admin, (req, res) => res.json(all(`SELECT k.name, k.phone, i.status, i.error FROM campaign_items i JOIN contacts k ON k.id = i.contact_id
  WHERE i.campaign_id = ? AND i.status IN ('failed','skipped') LIMIT 200`, own('campaigns', req.params.id, req.org).id)));

// ---- robôs ----
api.get('/bots', admin, (req, res) => res.json(all('SELECT * FROM bots WHERE org_id = ? ORDER BY id', req.org).map((b) => ({ ...b, steps: JSON.parse(b.steps), active: !!b.active }))));
const botRow = (b, org) => {
  if (!Array.isArray(b.steps) || !b.steps.length || b.steps.length > 60) throw fail(400, 'O robô precisa ter de 1 a 60 passos.');
  const known = new Set(b.steps.map((s) => s.id));
  if (known.size !== b.steps.length) throw fail(400, 'Há passos repetidos.');
  const next = (v) => { if (v && !known.has(v)) throw fail(400, 'Um passo aponta para outro que não existe.'); return v || ''; };
  const steps = b.steps.map((s, i) => {
    const n = `passo ${i + 1}`, o = { id: str(s.id, 'id', 40), type: s.type };
    if (s.type === 'message') return { ...o, text: str(s.text, `texto do ${n}`, 1500), next: next(s.next) };
    if (s.type === 'question') return { ...o, text: str(s.text, `texto do ${n}`, 1500), field: ['name', 'email'].includes(s.field) ? s.field : '', next: next(s.next) };
    if (s.type === 'transfer') return { ...o, text: str(s.text, `texto do ${n}`, 1500, true), sectorId: ownOpt('sectors', s.sectorId, org) };
    if (s.type === 'close') return { ...o, text: str(s.text, `texto do ${n}`, 1500, true) };
    if (s.type === 'menu' && Array.isArray(s.options) && s.options.length && s.options.length <= 10)
      return { ...o, text: str(s.text, `texto do ${n}`, 1500), options: s.options.map((x) => ({ label: str(x.label, `opção do ${n}`, 80), next: next(x.next) })) };
    throw fail(400, `O ${n} está incompleto.`);
  });
  return { name: str(b.name, 'nome do robô', 60), active: b.active === false ? 0 : 1, steps: JSON.stringify(steps) };
};
api.post('/bots', admin, (req, res) => res.status(201).json({ id: insert('bots', { ...botRow(req.body || {}, req.org), org_id: req.org }) }));
api.put('/bots/:id', admin, (req, res) => { update('bots', own('bots', req.params.id, req.org).id, botRow(req.body || {}, req.org)); res.json({ ok: true }); });
api.delete('/bots/:id', admin, (req, res) => { run('DELETE FROM bots WHERE id = ?', own('bots', req.params.id, req.org).id); emit(req.org, 'org'); res.json({ ok: true }); });

// ---- relatórios ----
api.get('/reports', admin, (req, res) => {
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
  const dayOf = (() => { const f = new Intl.DateTimeFormat('en-CA', { timeZone: E.TZ }); return (t) => f.format(t); })();
  const labels = [...new Set(Array.from({ length: days }, (_, i) => dayOf(now() - (days - 1 - i) * 864e5)))];
  const since = now() - (days + 1) * 864e5, inRange = (t) => t && dayOf(t) >= labels[0];
  const byDay = Object.fromEntries(labels.map((d) => [d, { day: d, in: 0, out: 0 }]));
  for (const m of all("SELECT kind, created_at / 3600000 h, COUNT(*) n FROM messages WHERE org_id = ? AND created_at > ? AND kind IN ('in','out') GROUP BY kind, h", req.org, since)) { const d = byDay[dayOf(m.h * 36e5)]; if (d) d[m.kind] += m.n; }
  const t = all('SELECT * FROM tickets WHERE org_id = ? AND opened_at > ?', req.org, since).filter((x) => inRange(x.opened_at));
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const sum = (l) => ({ total: l.length, closed: l.filter((x) => x.closed_at).length, firstReply: avg(l.filter((x) => x.first_reply_at).map((x) => x.first_reply_at - x.opened_at)),
    resolution: avg(l.filter((x) => x.closed_at).map((x) => x.closed_at - x.opened_at)), rating: avg(l.filter((x) => x.rating).map((x) => x.rating)), ratings: l.filter((x) => x.rating).length });
  const group = (rows, key) => rows.map((r) => ({ name: r.name, ...sum(t.filter((x) => x[key] === r.id)) })).filter((r) => r.total).sort((a, b) => b.total - a.total);
  res.json({ days: Object.values(byDay), total: sum(t), users: group(all('SELECT id, name FROM users WHERE org_id = ?', req.org), 'user_id'), sectors: group([...all('SELECT id, name FROM sectors WHERE org_id = ?', req.org), { id: null, name: 'Sem setor' }], 'sector_id') });
});

// ---- configurações ----
api.put('/org', admin, (req, res) => {
  const b = req.body || {}, row = {};
  if ('name' in b) row.name = str(b.name, 'nome da empresa', 80);
  if ('askRating' in b) row.ask_rating = b.askRating ? 1 : 0;
  if ('awayMessage' in b) row.away_message = str(b.awayMessage, 'mensagem de ausência', 1000, true);
  if ('hours' in b) {
    const ok = b.hours === null || (Array.isArray(b.hours) && b.hours.length === 7 && b.hours.every((d) => /^\d\d:\d\d$/.test(d?.from) && /^\d\d:\d\d$/.test(d?.to) && (!d.on || d.from < d.to)));
    if (!ok) throw fail(400, 'Confira os horários: o início precisa vir antes do fim.');
    row.hours = b.hours && JSON.stringify(b.hours.map((d) => ({ on: !!d.on, from: d.from, to: d.to })));
  }
  let hookSecret;
  if ('hookUrl' in b) {
    row.hook_url = str(b.hookUrl, 'URL', 500, true) || null;
    if (row.hook_url && !validHookUrl(row.hook_url)) throw fail(400, 'Use um endereço https:// público.');
    if (row.hook_url && row.hook_url !== get('SELECT hook_url FROM orgs WHERE id = ?', req.org).hook_url) row.hook_secret = encrypt((hookSecret = `whsec_${token()}`));
  }
  update('orgs', req.org, row); emit(req.org, 'org'); res.json({ ok: true, hookSecret });
});
api.post('/org/api-key', admin, (req, res) => { const k = `prosa_${token(30)}`; update('orgs', req.org, { api_key_hash: sha(k) }); emit(req.org, 'org'); res.json({ key: k }); });
api.delete('/org/api-key', admin, (req, res) => { update('orgs', req.org, { api_key_hash: null }); emit(req.org, 'org'); res.json({ ok: true }); });

const setSectors = (userId, list, org) => { run('DELETE FROM sector_users WHERE user_id = ?', userId); for (const s of ids(list)) insert('sector_users', { user_id: userId, sector_id: own('sectors', s, org).id }); };
api.post('/users', admin, (req, res) => {
  const b = req.body || {}, email = emailOf(b.email);
  planCheck(req.org, 'users');
  if (get('SELECT 1 FROM users WHERE email = ?', email)) throw fail(409, 'Este e-mail já está em uso.');
  tx(() => setSectors(insert('users', { org_id: req.org, name: str(b.name, 'nome', 80), email, pass: hashPass(passOf(b.password)), role: b.role === 'admin' ? 'admin' : 'agent' }), b.sectors, req.org));
  emit(req.org, 'org'); res.status(201).json({ ok: true });
});
api.put('/users/:id', admin, (req, res) => {
  const u = own('users', req.params.id, req.org), b = req.body || {};
  const role = b.role === 'admin' ? 'admin' : 'agent', active = b.active === false ? 0 : 1;
  if (u.role === 'admin' && u.active && (role !== 'admin' || !active) && get("SELECT COUNT(*) n FROM users WHERE org_id = ? AND role = 'admin' AND active = 1", req.org).n < 2) throw fail(409, 'A conta precisa de pelo menos um administrador ativo.');
  if (active && !u.active) planCheck(req.org, 'users');
  const pass = b.password ? hashPass(passOf(b.password)) : u.pass;
  tx(() => {
    update('users', u.id, { name: str(b.name, 'nome', 80), role, active, pass });
    setSectors(u.id, b.sectors, req.org);
    if (!active || (b.password && u.id !== req.user.id)) run('DELETE FROM sessions WHERE user_id = ?', u.id);
  });
  if (!active) {
    E.dropUser(u.id);
    for (const c of all("SELECT * FROM chats WHERE user_id = ? AND status = 'open'", u.id)) E.enqueue(c);
  }
  emit(req.org, 'org'); res.json({ ok: true });
});

const crud = (path, table, row) => {
  api.post(path, admin, (req, res) => { const id = insert(table, { ...row(req.body || {}, req.org), org_id: req.org }); emit(req.org, 'org'); res.status(201).json({ id }); });
  api.put(`${path}/:id`, admin, (req, res) => { update(table, own(table, req.params.id, req.org).id, row(req.body || {}, req.org)); emit(req.org, 'org'); res.json({ ok: true }); });
  api.delete(`${path}/:id`, admin, (req, res) => { run(`DELETE FROM ${table} WHERE id = ?`, own(table, req.params.id, req.org).id); emit(req.org, 'org'); res.json({ ok: true }); });
};
crud('/sectors', 'sectors', (b) => ({ name: str(b.name, 'nome do setor', 40), auto_assign: b.auto_assign ? 1 : 0 }));
crud('/tags', 'tags', (b) => ({ name: str(b.name, 'nome da etiqueta', 40), color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#4a5a52' }));
crud('/quick', 'quick_replies', (b) => ({ shortcut: str(b.shortcut, 'atalho', 30).replace(/^\//, '').replace(/\s+/g, '-').toLowerCase(), body: str(b.body, 'mensagem', 4000) }));

api.post('/channels', admin, async (req, res) => {
  const b = req.body || {}, row = { org_id: req.org, name: str(b.name, 'nome do canal', 60), type: b.type === 'whatsapp' ? 'whatsapp' : 'teste', bot_id: ownOpt('bots', b.bot_id, req.org) };
  planCheck(req.org, 'channels');
  let info;
  if (row.type === 'whatsapp') {
    row.phone_number_id = str(b.phone_number_id, 'ID do número', 40);
    if (!/^\d+$/.test(row.phone_number_id)) throw fail(400, 'O ID do número tem só dígitos. Não é o telefone.');
    Object.assign(row, { token_enc: encrypt(str(b.token, 'token de acesso', 1000)), secret_enc: encrypt(str(b.secret, 'chave secreta do app', 200)), hook_key: token(18), verify_token: token(12) });
    info = await testChannel(row).catch((e) => { throw fail(400, `A Meta recusou os dados: ${e.message}`); });
  }
  const id = insert('channels', row);
  emit(req.org, 'org'); res.status(201).json({ id, info });
});
api.put('/channels/:id', admin, async (req, res) => {
  const c = own('channels', req.params.id, req.org), b = req.body || {}, row = { name: str(b.name, 'nome do canal', 60), bot_id: ownOpt('bots', b.bot_id, req.org) };
  if (c.type === 'whatsapp') {
    if (b.token) row.token_enc = encrypt(str(b.token, 'token de acesso', 1000));
    if (b.secret) row.secret_enc = encrypt(str(b.secret, 'chave secreta do app', 200));
    if (b.token) await testChannel({ ...c, ...row }).catch((e) => { throw fail(400, `A Meta recusou os dados: ${e.message}`); });
  }
  update('channels', c.id, row); emit(req.org, 'org'); res.json({ ok: true });
});
api.delete('/channels/:id', admin, (req, res) => { run('DELETE FROM channels WHERE id = ?', own('channels', req.params.id, req.org).id); emit(req.org, 'org'); res.json({ ok: true }); });
api.use((_req, _res) => { throw fail(404, 'Rota não encontrada.'); });

// ---- interface ----
const dist = resolve(import.meta.dirname, '../web/dist');
app.use(express.static(dist, { index: false, setHeaders: (res, p) => { if (p.includes('assets')) res.set('cache-control', 'public, max-age=31536000, immutable'); } }));
app.get('/{*any}', (_req, res) => (existsSync(join(dist, 'index.html')) ? res.type('html').set('cache-control', 'no-cache').send(readFileSync(join(dist, 'index.html'))) : res.status(503).send('Rode "npm run build" primeiro.')));
app.use((err, _req, res, _next) => {
  if (res.headersSent) return res.end();
  if (/UNIQUE constraint/.test(err.message)) return res.status(409).json({ error: 'Já existe um item com esse nome.' });
  const status = err.status || 500;
  if (status >= 500 && status !== 502) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Algo deu errado no servidor. Tente de novo.' : status === 413 ? 'O arquivo deve ter até 16 MB.' : err.type?.startsWith('entity') ? 'Dados inválidos.' : err.message });
});
