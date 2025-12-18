import Fastify from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { randomUUID } from 'crypto';
import type WebSocket from 'ws';

const server = Fastify({
  logger: {
    transport: {
      target: 'pino-pretty',
      options: { colorize: true }
    }
  }
});

await server.register(cors, { origin: true });
await server.register(websocket);

server.get('/health', async () => ({ status: 'ok' }));

server.post('/api/echo', async (request, reply) => {
  const body = request.body ?? null;
  const headers = request.headers;
  return { body, headers, at: new Date().toISOString() };
});

server.get('/api/delay', async (request, reply) => {
  const msParam = Number((request.query as Record<string, string | undefined>).ms || 500);
  const ms = Number.isFinite(msParam) ? Math.min(msParam, 10_000) : 500;
  await new Promise((resolve) => setTimeout(resolve, ms));
  return { delayMs: ms, at: new Date().toISOString() };
});

type AgentResponsePayload = {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  error?: string;
  requestId: string;
};

type PendingAgentRequest = {
  resolve: (payload: AgentResponsePayload) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
};

const agentSockets = new Set<WebSocket>();
const pendingAgentRequests = new Map<string, PendingAgentRequest>();

function pickAgent(): WebSocket | null {
  const first = agentSockets.values().next();
  return first.done ? null : first.value;
}

server.get('/ws/agent', { websocket: true }, (connection) => {
  const socket = connection.socket;
  agentSockets.add(socket);

  socket.send(JSON.stringify({ type: 'agent:welcome', at: new Date().toISOString() }));

  socket.on('close', () => {
    agentSockets.delete(socket);
  });

  socket.on('message', (message) => {
    try {
      const payload = JSON.parse(typeof message === 'string' ? message : message.toString());
      if (payload?.type !== 'agent:response' || !payload.requestId) return;
      const pending = pendingAgentRequests.get(payload.requestId as string);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingAgentRequests.delete(payload.requestId as string);
      if (payload.error) {
        pending.reject(new Error(String(payload.error)));
      } else {
        pending.resolve(payload as AgentResponsePayload);
      }
    } catch (err) {
      server.log.warn({ err }, 'Failed to process agent response');
    }
  });
});

server.post('/api/agent/request', async (request, reply) => {
  const agent = pickAgent();
  if (!agent) {
    return reply.status(503).send({ error: 'No local agent connected' });
  }

  const { url, method = 'GET', headers = {}, body } = request.body as {
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
  };

  if (!url) {
    return reply.status(400).send({ error: 'url is required' });
  }

  const requestId = randomUUID();
  const outbound = {
    type: 'agent:request',
    requestId,
    payload: {
      url,
      method,
      headers,
      body
    }
  };

  const agentResponse = await new Promise<AgentResponsePayload>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingAgentRequests.delete(requestId);
      reject(new Error('Agent response timeout'));
    }, 15_000);

    pendingAgentRequests.set(requestId, { resolve, reject, timer });

    try {
      agent.send(JSON.stringify(outbound));
    } catch (err) {
      clearTimeout(timer);
      pendingAgentRequests.delete(requestId);
      reject(err as Error);
    }
  }).catch((err: Error) => {
    return reply.status(504).send({ error: err.message });
  });

  if (!agentResponse) return;

  if (agentResponse.error) {
    return reply.status(502).send({ error: agentResponse.error });
  }

  return {
    status: agentResponse.status,
    statusText: agentResponse.statusText,
    headers: agentResponse.headers,
    body: agentResponse.body
  };
});

server.get('/ws/echo', { websocket: true }, (connection, req) => {
  connection.socket.send(JSON.stringify({ hello: 'websocket', at: new Date().toISOString() }));

  connection.socket.on('message', (message) => {
    const payload = typeof message === 'string' ? message : message.toString();
    const envelope = {
      received: payload,
      length: payload.length,
      at: new Date().toISOString()
    };
    connection.socket.send(JSON.stringify(envelope));
  });
});

const port = Number(process.env.PORT || 4000);
const host = process.env.HOST || '0.0.0.0';

try {
  await server.listen({ port, host });
  server.log.info(`HTTP on http://${host}:${port}`);
  server.log.info(`WS on ws://${host}:${port}/ws/echo`);
  server.log.info(`Agent WS on ws://${host}:${port}/ws/agent`);
} catch (err) {
  server.log.error(err);
  process.exit(1);
}
