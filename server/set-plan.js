// Uso: npm run plan -- cliente@empresa.com equipe
import { get, run } from './db.js';
import { PLANS } from './plans.js';
const [email, plan] = process.argv.slice(2);
const u = email && get('SELECT org_id FROM users WHERE email = ?', email.toLowerCase());
if (!u || !Object.hasOwn(PLANS, plan)) {
  console.error(`Uso: npm run plan -- <email> <${Object.keys(PLANS).join('|')}>`);
  process.exit(1);
}
run('UPDATE orgs SET plan = ? WHERE id = ?', plan, u.org_id);
console.log(`Empresa ${u.org_id} agora está no plano ${plan}.`);
