// Webhooks de saída: avisam o sistema do cliente. Só HTTPS e só endereços públicos.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { createHmac } from 'node:crypto';
import { get, decrypt } from './db.js';

const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(a, p, 'ipv4');
export const isPublicIp = (ip) => net.isIPv4(ip) ? !blocked.check(ip) : net.isIPv6(ip) && /^[23]/.test(ip) && !/^2002:/i.test(ip);

// A checagem é feita no IP que será usado de fato na conexão, então DNS trocado no meio não passa.
const safeLookup = (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (err, list) => {
  if (err) return cb(err);
  if (!list.length || list.some((x) => !isPublicIp(x.address))) return cb(new Error('Endereço não permitido'));
  opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
});

export function validHookUrl(s) {
  try {
    const u = new URL(s), h = u.hostname.replace(/^\[|\]$/g, '');
    return u.protocol === 'https:' && !u.username && (!net.isIP(h) || isPublicIp(h));
  } catch { return false; }
}

export function notify(orgId, event, data) {
  const org = get('SELECT hook_url, hook_secret FROM orgs WHERE id = ?', orgId);
  if (!org?.hook_url || !validHookUrl(org.hook_url)) return;
  const body = JSON.stringify({ event, data, sentAt: new Date().toISOString() });
  const sign = createHmac('sha256', decrypt(org.hook_secret)).update(body).digest('hex');
  const attempt = (n) => {
    const again = () => { if (n < 3) setTimeout(() => attempt(n + 1), 5000 * n ** 2).unref(); };
    const req = https.request(org.hook_url, { method: 'POST', lookup: safeLookup, timeout: 10000,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-prosa-signature': `sha256=${sign}` } },
    (res) => { res.resume(); if (res.statusCode >= 500) again(); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', again);
    req.end(body);
  };
  attempt(1);
}
