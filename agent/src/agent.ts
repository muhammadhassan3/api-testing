import WebSocket from 'ws';

const AGENT_WS_URL = process.env.AGENT_WS_URL || 'ws://localhost:4000/ws/agent';
const NAME = process.env.AGENT_NAME || `agent-${Math.random().toString(16).slice(2, 8)}`;
const RECONNECT_MS = 2_000;

function log(...args: unknown[]) {
  console.log('[agent]', ...args);
}

function connect() {
  const ws = new WebSocket(AGENT_WS_URL, { headers: { 'x-agent-name': NAME } });

  ws.on('open', () => {
    log('connected to', AGENT_WS_URL);
  });

  ws.on('close', () => {
    log('disconnected, retrying in', RECONNECT_MS, 'ms');
    setTimeout(connect, RECONNECT_MS);
  });

  ws.on('error', (err) => {
    log('error', err);
  });

  ws.on('message', async (data) => {
    let requestId: string | undefined;
    try {
      const msg = JSON.parse(data.toString());
      requestId = msg?.requestId;
      if (msg?.type !== 'agent:request' || !requestId) return;
      const { url, method = 'GET', headers = {}, body } = msg.payload || {};
      if (!url) return;

      const res = await fetch(url, {
        method,
        headers,
        body: method.toUpperCase() === 'GET' ? undefined : body
      });

      const responseBody = await res.text();
      const responseHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        responseHeaders[k] = v;
      });

      const outbound = {
        type: 'agent:response',
        requestId,
        status: res.status,
        statusText: res.statusText,
        headers: responseHeaders,
        body: responseBody
      };

      ws.send(JSON.stringify(outbound));
    } catch (err) {
      const errorOutbound = {
        type: 'agent:response',
        requestId: requestId ?? 'unknown',
        status: 0,
        statusText: 'error',
        headers: {},
        body: '',
        error: err instanceof Error ? err.message : String(err)
      };
      ws.send(JSON.stringify(errorOutbound));
    }
  });
}

connect();
