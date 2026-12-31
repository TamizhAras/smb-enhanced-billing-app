import http from 'node:http';
import { createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';

const upstream = process.env.POS_QA_UPSTREAM || 'http://127.0.0.1:4000';
const port = Number(process.env.POS_QA_PROXY_PORT || 45441);
const eventsPath = process.env.POS_QA_EVENTS || './lost-response-events.json';
let dropped = false;
const events = [];

function save() {
  writeFileSync(eventsPath, JSON.stringify(events, null, 2), 'utf8');
}

const server = http.createServer(async (incoming, outgoing) => {
  try {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const response = await fetch(upstream + incoming.url, {
      method: incoming.method,
      headers: {
        'Content-Type': incoming.headers['content-type'] || 'application/json',
        ...(incoming.headers.authorization ? { Authorization: incoming.headers.authorization } : {})
      },
      body: ['GET', 'HEAD'].includes(incoming.method) ? undefined : body
    });
    const reply = await response.text();
    const sale = incoming.method === 'POST' && incoming.url === '/api/pos/register/sales';
    if (sale) {
      let payload;
      try { payload = JSON.parse(body.toString('utf8')); } catch { payload = {}; }
      const event = {
        time: new Date().toISOString(),
        saleId: payload.id,
        upstreamStatus: response.status,
        payloadHash: createHash('sha256').update(body).digest('hex'),
        outcome: (() => { try { return JSON.parse(reply); } catch { return reply; } })(),
        droppedAfterUpstreamAcknowledgement: !dropped && response.ok
      };
      events.push(event);
      save();
      if (event.droppedAfterUpstreamAcknowledgement) {
        dropped = true;
        outgoing.destroy();
        return;
      }
    }
    outgoing.writeHead(response.status, { 'Content-Type': response.headers.get('content-type') || 'application/json' });
    outgoing.end(reply);
  } catch (error) {
    events.push({ time: new Date().toISOString(), proxyError: error.message });
    save();
    if (!outgoing.destroyed) {
      outgoing.writeHead(502, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify({ error: 'QA proxy upstream unavailable' }));
    }
  }
});

server.listen(port, '127.0.0.1', () => {
  appendFileSync(process.stdout.fd, `Lost-response proxy listening on 127.0.0.1:${port}\n`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
