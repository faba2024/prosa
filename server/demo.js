// Cria uma empresa de demonstração com dados fictícios. Uso: npm run demo
import { get, all, insert, run, now, hashPass } from './db.js';
import { createOrg } from './app.js';
if (get("SELECT 1 FROM users WHERE email = 'demo@prosa.local'")) { console.log('A demonstração já existe.'); process.exit(); }
const H = 36e5, D = 24 * H, T = now(), pass = hashPass('demo12345');
const { orgId: org_id, userId: ana } = createOrg('Casa Jatobá Móveis', { name: 'Ana Prado', email: 'demo@prosa.local', pass, role: 'admin' });
run("UPDATE orgs SET plan = 'equipe' WHERE id = ?", org_id);
const [suporte, vendas] = all('SELECT id FROM sectors WHERE org_id = ? ORDER BY name', org_id).map((s) => s.id);
const mk = (name, email, s) => { const id = insert('users', { org_id, name, email, pass, role: 'agent' }); insert('sector_users', { user_id: id, sector_id: s }); return id; };
const bruno = mk('Bruno Tavares', 'bruno@prosa.local', vendas), carla = mk('Carla Nunes', 'carla@prosa.local', suporte);
const tag = Object.fromEntries(all('SELECT id, name FROM tags WHERE org_id = ?', org_id).map((t) => [t.name, t.id]));
const stages = all('SELECT id FROM stages WHERE org_id = ? ORDER BY position', org_id).map((s) => s.id);
const channel_id = get('SELECT id FROM channels WHERE org_id = ?', org_id).id;
insert('quick_replies', { org_id, shortcut: 'frete', body: 'Entregamos em toda a capital em até 5 dias úteis. Me passa o CEP que eu calculo o frete para você.' });
insert('quick_replies', { org_id, shortcut: 'pix', body: 'No Pix o pedido tem 5% de desconto. Quer que eu gere o código?' });
const people = [
  ['Marina Lopes', 'open', ana, vendas, 4, ['Novo cliente'], [['in', 'Oi! Vi a mesa de jantar Araucária no site. Tem para 6 lugares?'], ['out', 'Oi, Marina! Tem sim, em 1,80 m. Sai em peroba ou freijó.'], ['in', 'Freijó fica lindo. Qual o prazo?'], ['note', 'Quer entrega antes do dia 10, vai receber a família.'], ['out', 'Em freijó são 12 dias úteis. Consigo reservar a peça hoje.'], ['in', 'Pode reservar! Dá para parcelar?']]],
  ['Rogério Almeida', 'open', ana, vendas, 38, ['VIP'], [['in', 'Ana, chegou o orçamento das 14 cadeiras?'], ['out', 'Chegou! R$ 9.660 com frete incluso.'], ['in', 'Perfeito, vou aprovar com o sócio']]],
  ['Dona Célia', 'waiting', null, suporte, 11, [], [['in', 'Bom dia'], ['in', 'A porta do armário veio com um risco, como faço para trocar?']]],
  ['Thiago Ramos', 'waiting', null, vendas, 23, ['Novo cliente'], [['in', 'Vocês fazem estante sob medida?']]],
  ['Juliana Castro', 'open', bruno, vendas, 55, ['Aguardando pagamento'], [['out', 'Juliana, o boleto vence amanhã.'], ['in', 'Pago hoje à tarde, obrigada!']]],
  ['Paulo Henrique', 'open', carla, suporte, 80, [], [['in', 'O montador não apareceu'], ['out', 'Já falei com a equipe, Paulo. Ele chega às 15h.']]],
  ['Beatriz Moura', 'closed', null, vendas, 1500, ['VIP'], [['in', 'Amei o aparador!'], ['out', 'Que alegria, Beatriz!']]],
  ['Lucas Ferraz', 'closed', null, suporte, 2900, [], [['in', 'Resolvido, valeu'], ['out', 'Qualquer coisa é só chamar.']]],
];
const chats = people.map(([name, status, user_id, sector_id, min, tags, msgs], i) => {
  const contact_id = insert('contacts', { org_id, name, phone: `551190000${1010 + i}`, created_at: T - 20 * D });
  for (const t of tags) insert('contact_tags', { contact_id, tag_id: tag[t] });
  const last_at = T - min * 6e4, chat_id = insert('chats', { org_id, contact_id, channel_id, sector_id, user_id, status, unread: status === 'waiting' ? msgs.length : 0, last_text: msgs.at(-1)[1], last_at, last_in_at: last_at });
  msgs.forEach(([kind, body], n) => insert('messages', { org_id, chat_id, kind, body, author: kind === 'in' ? name : user_id === bruno ? 'Bruno Tavares' : user_id === carla ? 'Carla Nunes' : 'Ana Prado', status: kind === 'out' ? 'read' : null, created_at: last_at - (msgs.length - 1 - n) * 11e4 }));
  if (status !== 'closed') insert('tickets', { org_id, chat_id, user_id, sector_id, opened_at: last_at - 8e5, first_reply_at: user_id ? last_at - 6e5 : null });
  return { chat_id, contact_id };
});
// Histórico para os relatórios (gerador fixo, para os números não mudarem a cada execução)
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let d = 29; d >= 1; d--) for (let i = 0, n = Math.round(4 + rnd() * 8); i < n; i++) {
  const c = chats[6 + (i % 2)], u = [ana, bruno, carla][Math.floor(rnd() * 3)], opened_at = T - d * D - rnd() * 8 * H;
  const first = opened_at + (2 + rnd() * 25) * 6e4, closed_at = first + (10 + rnd() * 150) * 6e4;
  insert('tickets', { org_id, chat_id: c.chat_id, user_id: u, sector_id: u === carla ? suporte : vendas, opened_at, first_reply_at: first, closed_at, rating_asked: 1, rating: rnd() > 0.4 ? (rnd() > 0.25 ? 5 : 4) : null });
  for (let k = 0; k < 3; k++) insert('messages', { org_id, chat_id: c.chat_id, kind: k % 2 ? 'out' : 'in', author: 'Histórico', body: k % 2 ? 'Claro, já verifico para você.' : 'Oi, tudo bem?', status: k % 2 ? 'read' : null, created_at: Math.round(opened_at + k * 9e4) });
}
[['Mesa Araucária 6 lugares', 489000, 1, 0], ['14 cadeiras para restaurante', 966000, 2, 1], ['Estante sob medida', 320000, 0, 3], ['Aparador Ipê', 159000, 3, 6], ['Cama Jequitibá', 412000, 1, 4]].forEach(([title, cents, s, k]) => insert('deals', { org_id, title, cents, stage_id: stages[s], contact_id: chats[k].contact_id, created_at: T }));
console.log('Pronto. Entre com demo@prosa.local / demo12345 (dados fictícios).');
process.exit();
