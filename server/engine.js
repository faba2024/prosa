// Regras do atendimento: entrada, saída, robô, distribuição e tarefas agendadas.
import { all, get, run, insert, update, tx, now } from './db.js';
import { sendWhatsApp } from './whatsapp.js';
import { notify } from './hooks.js';

export const TZ = process.env.TZ_NAME || 'America/Sao_Paulo';
export const fail = (status, message) => Object.assign(new Error(message), { status });
const DAY = 864e5;

// ---- tempo real (SSE) ----
const clients = new Set();
let stopping = false;
export const addClient = (c) => { clients.add(c); return () => clients.delete(c); };
export const isOnline = (userId) => [...clients].some((c) => c.userId === userId);
export const dropUser = (userId) => { for (const c of clients) if (c.userId === userId) c.res.end(); };
export const closeClients = () => { stopping = true; for (const c of clients) c.res.end(); };
export const emit = (orgId, type, id) => { for (const c of clients) if (c.orgId === orgId) c.res.write(`data: ${JSON.stringify({ type, id })}\n\n`); };

// ---- telefone ----
/** Guarda sempre com DDI. Celular brasileiro sem o nono dígito (o WhatsApp às vezes envia assim) ganha o 9. */
export function normPhone(v) {
  const raw = String(v ?? '').trim();
  let d = raw.replace(/\D/g, '');
  if (!raw.startsWith('+') && (d.length === 10 || d.length === 11)) d = '55' + d;
  if (/^55\d{2}[6-9]\d{7}$/.test(d)) d = d.slice(0, 4) + '9' + d.slice(4);
  if (d.length < 10 || d.length > 15) throw fail(400, 'Telefone inválido. Use DDD + número.');
  return d;
}

const chatById = (id) => get('SELECT * FROM chats WHERE id = ?', id);
const ticketOf = (chatId) => get('SELECT * FROM tickets WHERE chat_id = ? ORDER BY id DESC LIMIT 1', chatId);
const openTicket = (chatId) => get('SELECT * FROM tickets WHERE chat_id = ? AND closed_at IS NULL ORDER BY id DESC LIMIT 1', chatId);
const preview = (body, media) => (body || (media ? `Arquivo: ${media.name || 'mídia'}` : '')).slice(0, 140);

export function ensureContact(orgId, phone, name) {
  phone = normPhone(phone);
  return get('SELECT * FROM contacts WHERE org_id = ? AND phone = ?', orgId, phone)
    || get('SELECT * FROM contacts WHERE id = ?', insert('contacts', { org_id: orgId, phone, name: name?.trim().slice(0, 120) || `+${phone}`, created_at: now() }));
}
export function ensureChat(contact, channelId) {
  return get('SELECT * FROM chats WHERE contact_id = ? AND channel_id = ?', contact.id, channelId)
    || chatById(insert('chats', { org_id: contact.org_id, contact_id: contact.id, channel_id: channelId, status: 'closed', last_at: now() }));
}
export function log(chat, body) {
  insert('messages', { org_id: chat.org_id, chat_id: chat.id, kind: 'system', body, created_at: now() });
  emit(chat.org_id, 'chat', chat.id);
}
function ensureTicket(chat) {
  if (!openTicket(chat.id)) insert('tickets', { org_id: chat.org_id, chat_id: chat.id, user_id: chat.user_id, sector_id: chat.sector_id, opened_at: now() });
}

// ---- mudanças de estado ----
export function assign(chat, { userId = null, sectorId = chat.sector_id }, note) {
  ensureTicket(chat);
  update('chats', chat.id, { status: userId ? 'open' : 'waiting', user_id: userId, sector_id: sectorId, bot_state: null });
  update('tickets', openTicket(chat.id).id, { user_id: userId, sector_id: sectorId });
  if (note) log(chat, note); else emit(chat.org_id, 'chat', chat.id);
}
/** Coloca na fila do setor. Se o setor distribui sozinho, entrega a quem está online com menos conversas. */
export function enqueue(chat, sectorId = chat.sector_id) {
  const sector = sectorId && get('SELECT * FROM sectors WHERE id = ? AND org_id = ?', sectorId, chat.org_id);
  if (sector?.auto_assign) {
    const pick = all(`SELECT u.id, u.name, (SELECT COUNT(*) FROM chats c WHERE c.user_id = u.id AND c.status = 'open') n
      FROM users u JOIN sector_users s ON s.user_id = u.id WHERE s.sector_id = ? AND u.active = 1 ORDER BY n, u.id`, sector.id).find((u) => isOnline(u.id));
    if (pick) return assign(chat, { userId: pick.id, sectorId: sector.id }, `${pick.name} recebeu a conversa pela distribuição automática`);
  }
  assign(chat, { sectorId: sector?.id ?? null }, sector ? `Na fila de ${sector.name}` : 'Na fila de espera');
}
export async function closeChat(chat, by) {
  const t = openTicket(chat.id);
  const org = get('SELECT ask_rating FROM orgs WHERE id = ?', chat.org_id);
  const ask = Boolean(t?.user_id && org.ask_rating && windowOpen(chat));
  update('chats', chat.id, { status: 'closed', user_id: null, unread: 0, bot_state: null });
  if (t) update('tickets', t.id, { closed_at: now(), rating_asked: ask ? 1 : 0 });
  log(chat, `${by} finalizou a conversa`);
  notify(chat.org_id, 'chat.closed', { chatId: chat.id });
  if (ask) await send(chatById(chat.id), { body: 'Como foi o seu atendimento? Responda com uma nota de 1 (ruim) a 5 (ótimo).', author: 'Robô' });
}

// ---- saída ----
export const windowOpen = (chat) => {
  const ch = get('SELECT type FROM channels WHERE id = ?', chat.channel_id);
  return ch.type === 'teste' || Boolean(chat.last_in_at && now() - chat.last_in_at < DAY);
};
export async function send(chat, { body = '', user, author, media, template }) {
  const channel = get('SELECT * FROM channels WHERE id = ?', chat.channel_id);
  if (!template && !windowOpen(chat)) throw fail(409, 'O cliente não escreve há mais de 24 horas. O WhatsApp só aceita um modelo aprovado.');
  const id = insert('messages', { org_id: chat.org_id, chat_id: chat.id, kind: 'out', author: user?.name || author, user_id: user?.id, body,
    media_type: media?.type, media_name: media?.name, media_file: media?.file, status: 'sending', created_at: now() });
  update('chats', chat.id, { last_text: preview(body, media), last_at: now() });
  if (user) run('UPDATE tickets SET first_reply_at = ? WHERE chat_id = ? AND closed_at IS NULL AND first_reply_at IS NULL', now(), chat.id);
  emit(chat.org_id, 'chat', chat.id);
  try {
    if (channel.type === 'teste') update('messages', id, { status: 'delivered' });
    else {
      const { phone } = get('SELECT phone FROM contacts WHERE id = ?', chat.contact_id);
      const externalId = await sendWhatsApp(channel, phone, { body, media, template });
      update('messages', id, { status: 'sent', external_id: externalId });
    }
  } catch (e) { update('messages', id, { status: 'failed', error: e.message.slice(0, 300) }); }
  emit(chat.org_id, 'chat', chat.id);
  const msg = get('SELECT * FROM messages WHERE id = ?', id);
  notify(chat.org_id, 'message.sent', { chatId: chat.id, messageId: id, status: msg.status });
  return msg;
}
const RANK = { sending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
export function applyStatus(orgId, { externalId, status, error }) {
  const m = get('SELECT * FROM messages WHERE org_id = ? AND external_id = ?', orgId, externalId);
  if (!m || !(RANK[status] > RANK[m.status])) return;
  update('messages', m.id, { status, error });
  emit(orgId, 'chat', m.chat_id);
}

// ---- entrada ----
const locks = new Map();
const serial = (key, fn) => {
  const p = (locks.get(key) || Promise.resolve()).then(fn).catch((e) => console.error('[robô]', e));
  locks.set(key, p);
  p.then(() => { if (locks.get(key) === p) locks.delete(key); });
  return p;
};
export const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function inHours(hoursJson, date = new Date()) {
  if (!hoursJson) return true;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map((x) => [x.type, x.value]));
  const d = JSON.parse(hoursJson)[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)];
  const t = `${p.hour}:${p.minute}`;
  return Boolean(d?.on && t >= d.from && t < d.to);
}

/** A gravação é síncrona (não se perde mensagem); a promessa devolvida cobre só as respostas automáticas. */
export function receive(channel, { phone, name, body = '', media, externalId }) {
  const orgId = channel.org_id;
  if (externalId && get('SELECT 1 FROM messages WHERE org_id = ? AND external_id = ?', orgId, externalId)) return Promise.resolve();
  const r = tx(() => {
    const contact = ensureContact(orgId, phone, name);
    const chat = ensureChat(contact, channel.id);
    const messageId = insert('messages', { org_id: orgId, chat_id: chat.id, kind: 'in', author: contact.name, body: body.slice(0, 8000),
      media_type: media?.type, media_name: media?.name, media_file: media?.file, media_ref: media?.ref, external_id: externalId, created_at: now() });
    update('chats', chat.id, { last_text: preview(body, media), last_at: now(), last_in_at: now(), unread: chat.unread + 1 });
    if (chat.status === 'closed') {
      const last = ticketOf(chat.id), text = body.trim();
      if (last?.rating_asked && last.rating == null && now() - last.closed_at < DAY && /^[1-5]$/.test(text)) {
        update('tickets', last.id, { rating: Number(text) });
        update('chats', chat.id, { unread: 0 });
        return { chat, contact, messageId, action: 'rated' };
      }
      if (['sair', 'parar', 'descadastrar'].includes(plain(text))) {
        update('contacts', contact.id, { opt_out: 1 });
        update('chats', chat.id, { unread: 0 });
        return { chat, contact, messageId, action: 'optout' };
      }
      insert('tickets', { org_id: orgId, chat_id: chat.id, opened_at: now() });
      update('chats', chat.id, { status: 'waiting', sector_id: null, user_id: null, unread: 1 });
      return { chat, contact, messageId, action: 'new' };
    }
    return { chat, contact, messageId, action: chat.status === 'bot' ? 'bot' : null };
  });
  emit(orgId, 'chat', r.chat.id);
  notify(orgId, 'message.received', { chatId: r.chat.id, messageId: r.messageId, phone: r.contact.phone, name: r.contact.name, text: body });
  if (!r.action) return Promise.resolve();
  return serial(r.chat.id, async () => {
    const chat = chatById(r.chat.id);
    if (r.action === 'rated') return send(chat, { body: 'Obrigado pela avaliação!', author: 'Robô' });
    if (r.action === 'optout') return send(chat, { body: 'Pronto, você não vai mais receber nossas campanhas.', author: 'Robô' });
    if (r.action === 'new') {
      const org = get('SELECT * FROM orgs WHERE id = ?', orgId);
      if (!inHours(org.hours)) {
        if (org.away_message) await send(chat, { body: org.away_message, author: 'Robô' });
        return enqueue(chatById(chat.id));
      }
      const bot = get('SELECT * FROM bots WHERE id = ? AND active = 1', get('SELECT bot_id FROM channels WHERE id = ?', channel.id).bot_id);
      if (!bot || !JSON.parse(bot.steps).length || chat.status !== 'waiting') return chat.status === 'waiting' && enqueue(chat);
      update('chats', chat.id, { status: 'bot' });
      return runBot(chat.id, bot, JSON.parse(bot.steps)[0].id);
    }
    if (chat.status !== 'bot') return; // alguém assumiu enquanto a mensagem esperava a vez
    return answerBot(chat, body);
  });
}

// ---- robô ----
const fill = (text, contact) => text.replaceAll('{nome}', contact.name.startsWith('+') ? '' : contact.name.split(' ')[0]).replace(/ +([,!?.])/g, '$1');
const contactOf = (chat) => get('SELECT * FROM contacts WHERE id = ?', chat.contact_id);

async function runBot(chatId, bot, stepId) {
  const steps = JSON.parse(bot.steps);
  for (let i = 0; i < 25; i++) {
    const chat = chatById(chatId);
    if (chat.status !== 'bot') return;
    const s = steps.find((x) => x.id === stepId);
    if (!s) return enqueue(chat);
    let text = fill(s.text || '', contactOf(chat));
    if (s.type === 'menu') text += '\n\n' + s.options.map((o, n) => `${n + 1}. ${o.label}`).join('\n');
    if (text.trim()) await send(chat, { body: text, author: 'Robô' });
    const cur = chatById(chatId);
    if (cur.status !== 'bot') return;
    if (s.type === 'menu' || s.type === 'question') return update('chats', chatId, { bot_state: JSON.stringify({ bot: bot.id, step: s.id, tries: 0 }) });
    if (s.type === 'transfer') return enqueue(cur, s.sectorId || null);
    if (s.type === 'close') return closeChat(cur, 'Robô');
    stepId = s.next;
  }
  enqueue(chatById(chatId), null); // fluxo em círculo: melhor chamar uma pessoa
}

async function answerBot(chat, input) {
  const state = chat.bot_state && JSON.parse(chat.bot_state);
  const bot = state && get('SELECT * FROM bots WHERE id = ? AND active = 1', state.bot);
  const step = bot && JSON.parse(bot.steps).find((s) => s.id === state.step);
  if (!step) return enqueue(chat);
  if (step.type === 'question') {
    const v = input.trim();
    const ok = step.field === 'email' ? /^\S+@\S+\.\S+$/.test(v) : v.length > 0 && v.length <= 500;
    if (ok) {
      if (step.field === 'name') update('contacts', chat.contact_id, { name: v.slice(0, 120) });
      if (step.field === 'email') update('contacts', chat.contact_id, { email: v });
      return runBot(chat.id, bot, step.next);
    }
  } else if (step.type === 'menu') {
    const v = plain(input), o = step.options.find((x, i) => v === String(i + 1) || v === plain(x.label));
    if (o) return runBot(chat.id, bot, o.next);
  }
  if (state.tries >= 2) return enqueue(chat);
  update('chats', chat.id, { bot_state: JSON.stringify({ ...state, tries: state.tries + 1 }) });
  await send(chat, { body: step.type === 'menu' ? 'Não entendi. Responda com o número da opção.' : 'Não consegui ler essa resposta. Pode enviar de novo?', author: 'Robô' });
}

// ---- tarefas ----
let ticking = false;
export async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    for (const s of all("SELECT * FROM scheduled WHERE status = 'pending' AND send_at <= ? LIMIT 50", now())) {
      update('scheduled', s.id, { status: 'sending' });
      try {
        const m = await send(chatById(s.chat_id), { body: s.body, user: get('SELECT id, name FROM users WHERE id = ?', s.user_id) });
        update('scheduled', s.id, { status: m.status === 'failed' ? 'failed' : 'sent', error: m.error });
      } catch (e) { update('scheduled', s.id, { status: 'failed', error: e.message }); log(chatById(s.chat_id), `Mensagem agendada não enviada: ${e.message}`); }
    }
    for (const c of all("SELECT * FROM campaigns WHERE status = 'running' AND start_at <= ?", now())) {
      for (const it of all("SELECT * FROM campaign_items WHERE campaign_id = ? AND status = 'pending' LIMIT 20", c.id)) {
        if (stopping) return;
        if (get('SELECT status FROM campaigns WHERE id = ?', c.id)?.status !== 'running') break;
        const set = (status, error = null, mid = null) => run('UPDATE campaign_items SET status = ?, error = ?, message_id = ? WHERE campaign_id = ? AND contact_id = ?', status, error, mid, c.id, it.contact_id);
        const contact = get('SELECT * FROM contacts WHERE id = ?', it.contact_id);
        if (contact.opt_out) { set('skipped', 'Pediu para não receber'); continue; }
        set('sending');
        try {
          const text = fill(c.body, contact);
          const m = await send(ensureChat(contact, c.channel_id), { body: text, author: `Campanha ${c.name}`,
            template: c.template && { name: c.template, language: c.language, params: c.body.includes('{nome}') ? [contact.name.split(' ')[0]] : [] } });
          set(m.status === 'failed' ? 'failed' : 'sent', m.error, m.id);
        } catch (e) { set('failed', e.message); }
      }
      if (!get("SELECT 1 FROM campaign_items WHERE campaign_id = ? AND status = 'pending'", c.id)) run("UPDATE campaigns SET status = 'done' WHERE id = ? AND status = 'running'", c.id);
      emit(c.org_id, 'campaign', c.id);
    }
    run('DELETE FROM sessions WHERE expires_at < ?', now());
  } catch (e) { console.error('[tarefas]', e); } finally { ticking = false; }
}
/** Após uma queda não dá para saber se um envio saiu. Marca como falha em vez de arriscar mandar duas vezes. */
export function recover() {
  const e = 'Interrompido por reinício do servidor';
  run("UPDATE campaign_items SET status = 'failed', error = ? WHERE status = 'sending'", e);
  run("UPDATE scheduled SET status = 'failed', error = ? WHERE status = 'sending'", e);
  run("UPDATE messages SET status = 'failed', error = ? WHERE status = 'sending'", e);
}
