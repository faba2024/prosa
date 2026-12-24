// Cliente da WhatsApp Cloud API (oficial da Meta).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { decrypt, UPLOADS } from './db.js';

const BASE = process.env.GRAPH_URL || `https://graph.facebook.com/${process.env.GRAPH_VERSION || 'v24.0'}`;

async function call(channel, path, opts = {}) {
  const res = await fetch(path.startsWith('http') ? path : `${BASE}/${path}`, {
    ...opts, headers: { ...opts.headers, authorization: `Bearer ${decrypt(channel.token_enc)}` }, signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(e.error?.error_user_msg || e.error?.message || `WhatsApp respondeu ${res.status}`);
  }
  return res;
}

export async function sendWhatsApp(channel, phone, { body, media, template }) {
  let p;
  if (template) {
    p = { type: 'template', template: { name: template.name, language: { code: template.language || 'pt_BR' },
      ...(template.params?.length && { components: [{ type: 'body', parameters: template.params.map((text) => ({ type: 'text', text })) }] }) } };
  } else if (media) {
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('file', new Blob([readFileSync(join(UPLOADS, basename(media.file)))], { type: media.type }), media.name);
    const { id } = await (await call(channel, `${channel.phone_number_id}/media`, { method: 'POST', body: form })).json();
    const kind = /^image\/(jpeg|png)$/.test(media.type) ? 'image' : /^video\/mp4$/.test(media.type) ? 'video' : /^audio\/(mpeg|ogg|aac|mp4|amr)$/.test(media.type) ? 'audio' : 'document';
    p = { type: kind, [kind]: { id, ...(kind !== 'audio' && body && { caption: body }), ...(kind === 'document' && { filename: media.name }) } };
  } else p = { type: 'text', text: { body, preview_url: true } };
  const res = await call(channel, `${channel.phone_number_id}/messages`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: phone, ...p }),
  });
  return (await res.json()).messages[0].id;
}

export async function fetchMedia(channel, ref) {
  const meta = await (await call(channel, ref)).json();
  return Buffer.from(await (await call(channel, meta.url)).arrayBuffer());
}

export const testChannel = async (channel) => (await call(channel, `${channel.phone_number_id}?fields=display_phone_number,verified_name`)).json();

export function validSignature(channel, raw, header) {
  if (!channel.secret_enc || !raw || !header) return false;
  const want = Buffer.from('sha256=' + createHmac('sha256', decrypt(channel.secret_enc)).update(raw).digest('hex'));
  const got = Buffer.from(header);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Traduz o payload do webhook em eventos simples, só do número deste canal. */
export function parseWebhook(channel, payload) {
  const messages = [], statuses = [];
  for (const entry of payload?.entry || []) for (const { value: v } of entry.changes || []) {
    if (!v || v.metadata?.phone_number_id !== channel.phone_number_id) continue;
    for (const m of v.messages || []) {
      if (m.type === 'reaction') continue;
      const media = m[m.type]?.id && ['image', 'video', 'audio', 'document', 'sticker'].includes(m.type) ? m[m.type] : null;
      messages.push({
        phone: m.from, externalId: m.id, name: v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name,
        body: m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? media?.caption
          ?? (m.location ? `Localização: https://maps.google.com/?q=${m.location.latitude},${m.location.longitude}` : media ? '' : `[mensagem do tipo ${m.type}]`),
        media: media && { ref: media.id, type: media.mime_type?.split(';')[0], name: media.filename || m.type },
      });
    }
    for (const s of v.statuses || []) statuses.push({ externalId: s.id, status: s.status, error: s.errors?.[0]?.title });
  }
  return { messages, statuses };
}
