import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Meta de mentira
const sentToMeta = []; let metaFails = false;
const meta = http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => (b += d)).on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (metaFails) { res.statusCode = 400; return res.end('{"error":{"message":"recusado"}}'); }
    if (req.url.endsWith('/messages')) { sentToMeta.push(JSON.parse(b)); return res.end(JSON.stringify({ messages: [{ id: `wamid.${sentToMeta.length}` }] })); }
    res.end('{"display_phone_number":"+55 11","verified_name":"Loja"}');
  });
});
await new Promise((r) => meta.listen(0, r));
process.env.GRAPH_URL = `http://127.0.0.1:${meta.address().port}`;
process.env.TRUST_PROXY = 'cloudflare';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'prosa-'));
const { default: app } = await import('../server/app.js');
const { normPhone, inHours, tick } = await import('../server/engine.js');
const { isPublicIp, validHookUrl } = await import('../server/hooks.js');
const { run, get } = await import('../server/db.js');
const { backup, BACKUPS } = await import('../server/backup.js');
const srv = app.listen(0); await new Promise((r) => srv.on('listening', r));
const base = `http://127.0.0.1:${srv.address().port}`;
test.after(() => { srv.closeAllConnections(); srv.close(); meta.closeAllConnections(); meta.close(); });

const client = () => {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, { method, headers: { cookie, ...(body && { 'content-type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: r.status, data };
  };
};
const a = client(), b = client(), agent = client();
await a('POST', '/api/signup', { name: 'Ana', email: 'a@x.com', password: 'segredo123', company: 'A' });
await b('POST', '/api/signup', { name: 'Bia', email: 'b@x.com', password: 'segredo123', company: 'B' });
const me = async (c = a) => (await c('GET', '/api/me')).data;
const chan = (await me()).channels[0].id;
const say = (phone, body, name) => a('POST', '/api/simulate', { channelId: chan, phone, body, name });
const find = async (tab, phone) => (await a('GET', `/api/chats?tab=${tab}&q=${phone}`)).data.list[0];
const texts = async (id) => (await a('GET', `/api/chats/${id}`)).data.messages.map((m) => m.body);

test('telefones brasileiros viram um só formato', () => {
  assert.equal(normPhone('(11) 98888-7777'), '5511988887777');
  assert.equal(normPhone('551188887777'), '5511988887777');
  assert.equal(normPhone('+1 415 555 0100'), '14155550100');
  assert.equal(normPhone('1133334444'), '551133334444');
  assert.throws(() => normPhone('123'));
});
test('horário de atendimento usa o fuso de São Paulo', () => {
  const h = JSON.stringify(Array.from({ length: 7 }, (_, i) => ({ on: i === 1, from: '09:00', to: '18:00' })));
  assert.equal(inHours(h, new Date('2026-03-02T12:30:00Z')), true); // segunda, 9h30
  assert.equal(inHours(h, new Date('2026-03-02T11:30:00Z')), false);
  assert.equal(inHours(h, new Date('2026-03-01T15:00:00Z')), false);
});
test('robô, fila, resposta, encerramento e nota', async () => {
  await say('11911110001', 'oi');
  let c = await find('bot', '11911110001');
  assert.ok(c);
  await say('11911110001', 'vendas'); await say('11911110001', 'João Silva');
  c = await find('waiting', '11911110001');
  assert.equal(c.name, 'João Silva');
  assert.match((await texts(c.id)).join('|'), /Obrigado, João\./);
  assert.equal((await a('POST', `/api/chats/${c.id}/messages`, { body: 'Olá!' })).status, 201);
  assert.ok(await find('mine', '11911110001'));
  await a('POST', `/api/chats/${c.id}/close`);
  await say('11911110001', '5');
  assert.ok(await find('closed', '11911110001'), 'a nota não reabre a conversa');
  assert.equal((await a('GET', '/api/reports?days=7')).data.total.rating, 5);
  await say('11911110001', 'voltei');
  assert.ok(await find('bot', '11911110001'), 'mensagem nova abre outro atendimento');
});
test('robô desiste após três respostas inválidas', async () => {
  for (const t of ['oi', 'x', 'y', 'z']) await say('11911110002', t);
  assert.ok(await find('waiting', '11911110002'));
});
test('uma empresa não acessa dados da outra', async () => {
  const c = await find('waiting', '11911110002'), tag = (await me()).tags[0].id;
  for (const [m, p, body] of [['GET', `/api/chats/${c.id}`], ['POST', `/api/chats/${c.id}/messages`, { body: 'x' }], ['PUT', `/api/contacts/${c.contact_id}`, { name: 'x' }], ['DELETE', `/api/tags/${tag}`], ['DELETE', `/api/channels/${chan}`], ['POST', '/api/simulate', { channelId: chan, phone: '11911110009', body: 'x' }]])
    assert.equal((await b(m, p, body)).status, 404, `${m} ${p}`);
  assert.equal((await client()('GET', '/api/me')).status, 401);
});
test('atendente só vê seus setores e não administra', async () => {
  const s = (await me()).sectors, vendas = s.find((x) => x.name === 'Vendas').id, sup = s.find((x) => x.name === 'Suporte').id;
  await a('POST', '/api/users', { name: 'Caio', email: 'c@x.com', password: 'segredo123', sectors: [vendas] });
  await agent('POST', '/api/login', { email: 'c@x.com', password: 'segredo123' });
  await say('11911110003', 'oi'); await say('11911110003', '2');
  const c = await find('waiting', '11911110003');
  assert.equal(c.sector_id, sup);
  assert.equal((await agent('GET', `/api/chats/${c.id}`)).status, 404);
  await a('POST', `/api/chats/${c.id}/transfer`, { sectorId: vendas });
  assert.equal((await agent('GET', `/api/chats/${c.id}`)).status, 200);
  assert.equal((await agent('POST', '/api/tags', { name: 'x' })).status, 403);
  assert.equal((await agent('GET', '/api/me')).data.org.hookUrl, undefined);
});
test('plano limita usuários e a conta mantém um admin', async () => {
  await a('POST', '/api/users', { name: 'D', email: 'd@x.com', password: 'segredo123' });
  assert.equal((await a('POST', '/api/users', { name: 'E', email: 'e@x.com', password: 'segredo123' })).status, 402);
  const u = (await me()).user;
  assert.equal((await a('PUT', `/api/users/${u.id}`, { name: 'Ana', role: 'agent' })).status, 409);
});
test('campanha respeita quem saiu e envia uma vez só', async () => {
  await say('11911110004', 'oi'); await say('11911110004', '2');
  await a('POST', `/api/chats/${(await find('waiting', '11911110004')).id}/close`);
  await say('11911110004', 'SAIR');
  const n = (await a('GET', '/api/campaigns/audience')).data.total;
  await a('POST', '/api/campaigns', { name: 'Promo', body: 'Oi {nome}', channelId: chan });
  await Promise.all([tick(), tick()]); await tick();
  const [c] = (await a('GET', '/api/campaigns')).data;
  assert.deepEqual([c.status, c.total, c.sent], ['done', n, n]);
  assert.doesNotMatch((await texts((await find('closed', '11911110004')).id)).join('|'), /Oi /);
});
test('mensagem agendada sai na hora', async () => {
  const c = await find('waiting', '11911110003');
  await a('POST', `/api/chats/${c.id}/schedule`, { body: 'lembrete', sendAt: Date.now() + 36e5 });
  await tick(); assert.ok(!(await texts(c.id)).includes('lembrete'));
  run('UPDATE scheduled SET send_at = 0'); await tick(); await tick();
  assert.equal((await texts(c.id)).filter((t) => t === 'lembrete').length, 1);
});
test('WhatsApp: assinatura, duplicadas, status, janela de 24h e modelo', async () => {
  metaFails = true;
  const data = { name: 'WA', type: 'whatsapp', phone_number_id: '123', token: 'tok-secreto', secret: 'app-secreto' };
  assert.equal((await a('POST', '/api/channels', data)).status, 400);
  metaFails = false;
  assert.equal((await a('POST', '/api/channels', data)).status, 201);
  const raw = await a('GET', '/api/me'); assert.doesNotMatch(JSON.stringify(raw.data), /tok-secreto|app-secreto|token_enc/);
  const ch = raw.data.channels.find((c) => c.type === 'whatsapp'), url = `/webhooks/whatsapp/${ch.hook_key}`;
  const hook = (value, secret = 'app-secreto') => {
    const p = { entry: [{ changes: [{ value: { metadata: { phone_number_id: '123' }, ...value } }] }] };
    return client()('POST', url, p, { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(JSON.stringify(p)).digest('hex') });
  };
  assert.equal((await client()('GET', `${url}?hub.mode=subscribe&hub.verify_token=${ch.verify_token}&hub.challenge=42`)).data, 42);
  const msg = { contacts: [{ wa_id: '551188880000', profile: { name: 'Zeca' } }], messages: [{ id: 'm1', from: '551188880000', type: 'text', text: { body: 'olá' } }] };
  assert.equal((await hook(msg, 'errada')).status, 401);
  await hook(msg); await hook(msg);
  const c = await find('waiting', '5511988880000');
  assert.equal((await texts(c.id)).filter((t) => t === 'olá').length, 1);
  await a('POST', `/api/chats/${c.id}/messages`, { body: 'oi, Zeca' });
  assert.equal(sentToMeta.at(-1).text.body, 'oi, Zeca');
  await hook({ statuses: [{ id: 'wamid.1', status: 'read' }] }); await hook({ statuses: [{ id: 'wamid.1', status: 'delivered' }] });
  assert.equal(get("SELECT status FROM messages WHERE external_id = 'wamid.1'").status, 'read', 'status não volta atrás');
  run('UPDATE chats SET last_in_at = 1 WHERE id = ?', c.id);
  assert.equal((await a('POST', `/api/chats/${c.id}/messages`, { body: 'tarde' })).status, 409);
  await a('POST', `/api/chats/${c.id}/messages`, { body: 'Seu pedido', template: { name: 'pedido', params: ['Zeca'] } });
  assert.equal(sentToMeta.at(-1).template.name, 'pedido');
  assert.equal((await a('POST', '/api/campaigns', { name: 'x', body: 'x', channelId: ch.id })).status, 400);
});
test('API pública com chave', async () => {
  const { key } = (await a('POST', '/api/org/api-key')).data, h = { authorization: `Bearer ${key}` };
  assert.equal((await client()('POST', '/api/v1/messages', { channelId: chan, phone: '11911110005', text: 'via api' }, h)).status, 201);
  assert.equal((await client()('GET', '/api/v1/contacts', undefined, { authorization: 'Bearer x' })).status, 401);
});
test('webhooks de saída não alcançam a rede interna', () => {
  for (const ip of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '192.168.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1']) assert.equal(isPublicIp(ip), false, ip);
  assert.ok(isPublicIp('8.8.8.8'));
  assert.ok(!validHookUrl('http://x.com') && !validHookUrl('https://127.0.0.1/') && validHookUrl('https://x.com/a'));
});
test('arquivo perigoso é baixado, nunca aberto na página', async () => {
  const c = await find('waiting', '11911110003') || await find('mine', '11911110003');
  const r = await a('POST', `/api/chats/${c.id}/messages`, { file: { name: 'x.html', type: 'text/html', data: Buffer.from('<script>1</script>').toString('base64') } });
  const res = await fetch(`${base}/api/media/${r.data.id}`); assert.equal(res.status, 401);
  const m = await a('GET', `/api/media/${r.data.id}`); assert.equal(m.status, 200);
});
test('IP inventado no cabeçalho não engana o limite de tentativas', () => {
  const ip = (xff) => { const q = Object.create(app.request); q.app = app; q.headers = { 'x-forwarded-for': xff }; q.socket = q.connection = { remoteAddress: '10.0.0.5' }; return q.ip; };
  assert.equal(ip('1.2.3.4, 200.150.10.9, 172.68.1.1, 10.1.1.1'), '200.150.10.9');
  assert.equal(ip('200.150.10.9'), '200.150.10.9');
});
test('atrás de HTTPS o cookie é seguro, e a checagem de saúde responde', async () => {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https' }, body: JSON.stringify({ email: 'a@x.com', password: 'segredo123' }) });
  assert.match(r.headers.get('set-cookie'), /HttpOnly; Secure/);
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});
test('backup é um banco válido e guarda só os 7 últimos', () => {
  let f; for (let i = 1; i <= 9; i++) f = backup(new Date(Date.UTC(2026, 0, i)));
  const files = readdirSync(BACKUPS);
  assert.equal(files.length, 7); assert.ok(!files.includes('prosa-2026-01-02.db'));
  const b = new DatabaseSync(f, { readOnly: true });
  assert.equal(b.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(b.prepare('SELECT COUNT(*) n FROM messages').get().n, get('SELECT COUNT(*) n FROM messages').n); b.close();
});
