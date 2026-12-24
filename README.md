# Prosa

Atendimento em equipe pelo WhatsApp: várias empresas, vários atendentes, um só painel.

## Rodar

Precisa de Node 22.13 ou mais novo.

```bash
npm install
npm run build
npm run demo
npm start
```

Abra http://localhost:3000 e entre com `demo@prosa.local` / `demo12345`. Não rode `npm run demo` em produção: a senha é pública.
Para desenvolver, use `npm run dev`. Para testar, `npm test`.

## O que tem

- Conversas em tempo real com filas, setores, transferência, notas internas, anexos, respostas rápidas e mensagens agendadas
- Robô com menus, perguntas e encaminhamento por setor
- Contatos com etiquetas e importação CSV, funil de vendas, campanhas com descadastro
- Relatórios com tempo de resposta, volume e nota dos clientes
- API com chave e webhooks assinados
- Limites por plano (`server/plans.js`)

## Conectar um WhatsApp

1. Em developers.facebook.com, crie um app com o produto WhatsApp e cadastre o número.
2. Crie um usuário do sistema e gere um token permanente com `whatsapp_business_messaging` e `whatsapp_business_management`.
3. No Prosa, abra Ajustes, Canais, Conectar WhatsApp e informe o ID do número, o token e a chave secreta do app.
4. Copie a URL de callback e o token de verificação para a Meta e assine o campo `messages`.

O servidor precisa estar em HTTPS público. Fora da janela de 24 horas o WhatsApp só aceita modelos aprovados.

## Publicar no Render

1. Abra https://render.com/deploy?repo=https://github.com/faba2024/prosa e entre na sua conta.
2. Confira o valor mostrado (o disco exige plano pago) e confirme. O `render.yaml` configura o resto.
3. No fim, abra o endereço `https://...onrender.com` e crie a sua conta em **Criar conta**.

Cada push na `main` publica de novo, com uma breve interrupção. Para trocar o plano de um cliente, use a aba Shell do serviço: `node server/set-plan.js cliente@empresa.com equipe`.

**Não apague nem troque `APP_SECRET`:** sem ela, os tokens do WhatsApp precisam ser informados de novo. Guarde uma cópia.

### Backup

O servidor copia o banco todo dia para `/data/backups` e guarda as 7 últimas cópias. Elas ficam no mesmo disco: baixe uma de tempos em tempos.
A cópia não inclui os anexos, que ficam em `/data/uploads`. Para restaurar, pare o servidor, apague `prosa.db-wal` e `prosa.db-shm` e coloque a cópia no lugar de `prosa.db`.

## Publicar em outro servidor

```bash
docker build -t prosa .
docker run -d -p 3000:3000 -v prosa-dados:/data -e TRUST_PROXY=1 prosa
```

Coloque um proxy com HTTPS na frente. O banco é SQLite e as tarefas rodam no mesmo processo: use **uma única instância**, com disco persistente.
Hospedagem sem disco (Vercel, por exemplo) não serve.

## Cobrança

Os limites funcionam, mas não há pagamento integrado. Troque o plano de um cliente pelo terminal:

```bash
npm run plan -- cliente@empresa.com equipe
```

## API

`POST /api/v1/messages` com `{ channelId, phone, text, template? }`, `GET /api/v1/channels` e `GET /api/v1/contacts?after=ID`, com `Authorization: Bearer CHAVE`.
Webhooks enviam `message.received`, `message.sent` e `chat.closed`. Confira `X-Prosa-Signature`: `sha256=` + HMAC-SHA256 do corpo com o segredo.
