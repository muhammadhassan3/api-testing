# API Testing Lab

Fullstack starter to test HTTP and WebSocket flows. Frontend uses Vite + React (TypeScript). Backend uses Fastify with a simple echo API and WebSocket endpoint.

## Getting started

1. Install dependencies from the project root:

```sh
npm install
```

2. Run dev servers in two terminals (or split panes):

```sh
npm run dev:backend
npm run dev:frontend
```

- Backend: http://localhost:4000 (WS at ws://localhost:4000/ws/echo)
- Frontend: http://localhost:5173 (proxies /api and /ws to backend)

3. (Optional) Run local agent to proxy requests to your own localhost:

```sh
npm run dev:agent
```

- Agent connects to ws://localhost:4000/ws/agent by default. Override with `AGENT_WS_URL` if backend hosted elsewhere.
- In the UI, toggle “Local agent” before sending a request. The request will be routed through the agent so `http://localhost` targets your machine.

## Scripts

- Root: `npm run build` / `npm run lint` runs across workspaces.
- Frontend workspace: `npm run dev`, `npm run build`, `npm run preview`, `npm run lint`.
- Backend workspace: `npm run dev`, `npm run build`, `npm start`, `npm run lint`.
- Agent workspace: `npm run start` (or `npm run dev:agent` from root) to connect the local agent.

## API surfaces

- `GET /health` — health check.
- `POST /api/echo` — echoes body + headers.
- `GET /api/delay?ms=500` — delayed response (max 10s).
- `GET /ws/echo` (WebSocket) — echoes any message with metadata.
- `POST /api/agent/request` — forwards HTTP requests to a connected local agent and returns its response.

## Notes

- Frontend WebSocket URL defaults to `ws://localhost:4000/ws/echo`. Update in UI as needed.
- Vite dev server proxies `/api` and `/ws` to the backend when both dev servers run.
- Keep secrets out of the repo; add them via environment variables if needed.
