import { useEffect, useMemo, useRef, useState } from 'react';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

type MessageDirection = 'in' | 'out';

type AppTab = 'http' | 'ws';
type ResponseTab = 'headers' | 'body';

type HeaderEntry = { key: string; value: string };
type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

type MessageEntry = {
  direction: MessageDirection;
  body: string;
  timestamp: number;
};

const defaultHttpUrl = '/api/echo';
const defaultWsUrl = 'ws://localhost:4000/ws/echo';

function ensureHttpScheme(url: string): string {
  if (!url) return url;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('//')) return `http:${url}`;
  if (url.startsWith('/')) return url; // relative paths keep as-is for same-origin proxy
  return `http://${url}`;
}

function parseHeaders(text: string): Record<string, string> {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .reduce<Record<string, string>>((acc, line) => {
      const [key, ...rest] = line.split(':');
      if (!key || rest.length === 0) return acc;
      acc[key.trim()] = rest.join(':').trim();
      return acc;
    }, {});
}

function statusTone(code: number): 'success' | 'warn' | 'error' | 'info' {
  if (code >= 500) return 'error';
  if (code >= 400) return 'warn';
  if (code >= 200) return 'success';
  return 'info';
}

function JsonNode({ label, value, depth = 0 }: { label?: string; value: JsonValue; depth?: number }) {
  const [open, setOpen] = useState(depth < 1);
  const isObject = value !== null && typeof value === 'object' && !Array.isArray(value);
  const isArray = Array.isArray(value);
  const collapsible = isObject || isArray;
  const summary = isObject ? '{…}' : isArray ? `[${(value as JsonValue[]).length}]` : '';

  const renderPrimitive = () => {
    if (value === null) return <span className="json-null">null</span>;
    if (typeof value === 'string') return <span className="json-string">"{value}"</span>;
    if (typeof value === 'number') return <span className="json-number">{value}</span>;
    if (typeof value === 'boolean') return <span className="json-boolean">{String(value)}</span>;
    return <span className="json-unknown">{String(value)}</span>;
  };

  return (
    <div className="json-node" style={{ marginLeft: depth === 0 ? 0 : 12 }}>
      <div className="json-row">
        {collapsible ? (
          <button
            type="button"
            className="json-toggle"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? 'Collapse' : 'Expand'}
          >
            {open ? '▾' : '▸'}
          </button>
        ) : (
          <span className="json-spacer" />
        )}
        {label !== undefined && <span className="json-key">{label}: </span>}
        {collapsible ? <span className="json-summary">{summary}</span> : renderPrimitive()}
      </div>
      {open && collapsible && (
        <div className="json-children">
          {isObject
            ? Object.entries(value as Record<string, JsonValue>).map(([k, v]) => (
                <JsonNode key={`${depth}-${k}`} label={k} value={v} depth={depth + 1} />
              ))
            : (value as JsonValue[]).map((v, idx) => (
                <JsonNode key={`${depth}-${idx}`} label={String(idx)} value={v} depth={depth + 1} />
              ))}
        </div>
      )}
    </div>
  );
}

function toRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

export default function App() {
  const [httpUrl, setHttpUrl] = useState(defaultHttpUrl);
  const [httpMethod, setHttpMethod] = useState<HttpMethod>('POST');
  const [httpHeadersText, setHttpHeadersText] = useState('Content-Type: application/json');
  const [httpBody, setHttpBody] = useState('{"message":"hello"}');
  const [httpStatusLine, setHttpStatusLine] = useState<string>('');
  const [httpStatusCode, setHttpStatusCode] = useState<number | null>(null);
  const [httpResponseHeaders, setHttpResponseHeaders] = useState<string>('');
  const [httpResponseHeadersList, setHttpResponseHeadersList] = useState<HeaderEntry[]>([]);
  const [httpResponseBody, setHttpResponseBody] = useState<string>('');
  const [httpBodyIsJson, setHttpBodyIsJson] = useState<boolean>(false);
  const [httpResponseJson, setHttpResponseJson] = useState<JsonValue | null>(null);
  const [httpLoading, setHttpLoading] = useState(false);

  const [wsUrl, setWsUrl] = useState(defaultWsUrl);
  const [wsStatus, setWsStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [wsMessages, setWsMessages] = useState<MessageEntry[]>([]);
  const [wsSendBody, setWsSendBody] = useState('{"ping":"pong"}');
  const socketRef = useRef<WebSocket | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('http');
  const [httpResponseTab, setHttpResponseTab] = useState<ResponseTab>('headers');

  const sortedMessages = useMemo(
    () => [...wsMessages].sort((a, b) => a.timestamp - b.timestamp),
    [wsMessages]
  );

  function handleHttpResult(
    status: number,
    statusText: string,
    headersRecord: Record<string, string>,
    rawBody: string
  ) {
    setHttpStatusLine(`${status} ${statusText}`.trim());
    setHttpStatusCode(status || null);

    const headerEntries = Object.entries(headersRecord || {});
    setHttpResponseHeaders(headerEntries.map(([k, v]) => `${k}: ${v}`).join('\n'));
    setHttpResponseHeadersList(headerEntries.map(([key, value]) => ({ key, value })));

    const contentType = headersRecord['content-type'] || headersRecord['Content-Type'] || '';
    let parsedJson: JsonValue | null = null;
    let displayBody = rawBody;

    if (contentType.toLowerCase().includes('application/json')) {
      try {
        parsedJson = JSON.parse(rawBody);
        displayBody = JSON.stringify(parsedJson, null, 2);
      } catch {
        parsedJson = null;
        displayBody = rawBody;
      }
    } else {
      try {
        parsedJson = JSON.parse(rawBody);
        displayBody = JSON.stringify(parsedJson, null, 2);
      } catch {
        parsedJson = null;
        displayBody = rawBody;
      }
    }

    setHttpBodyIsJson(parsedJson !== null);
    setHttpResponseJson(parsedJson);
    setHttpResponseBody(displayBody);
  }

  async function sendHttp() {
    setHttpLoading(true);
    setHttpResponseBody('');
    setHttpResponseHeaders('');
    setHttpResponseHeadersList([]);
    setHttpStatusLine('');
    setHttpStatusCode(null);
    setHttpBodyIsJson(false);
    setHttpResponseJson(null);
    try {
      const headers = parseHeaders(httpHeadersText);
      const targetUrl = ensureHttpScheme(httpUrl);
      // Try agent first; on failure, fall back to direct fetch
      let handled = false;
      try {
        const payload = await (async () => {
          const agentRes = await fetch('/api/agent/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: targetUrl,
              method: httpMethod,
              headers,
              body: httpMethod === 'GET' ? undefined : httpBody
            })
          });

          if (!agentRes.ok) {
            throw new Error(`Agent unavailable (${agentRes.status})`);
          }

          const payloadJson = (await agentRes.json()) as {
            status?: number;
            statusText?: string;
            headers?: Record<string, string>;
            body?: string;
            error?: string;
          };

          if (payloadJson.error) throw new Error(payloadJson.error);
          return payloadJson;
        })();

        handleHttpResult(
          payload.status ?? 0,
          payload.statusText ?? '',
          payload.headers ?? {},
          payload.body ?? ''
        );
        handled = true;
      } catch (agentErr) {
        // fallback silently to direct fetch
        console.warn('Agent fetch failed, falling back to direct request', agentErr);
      }

      if (!handled) {
        const res = await fetch(targetUrl, {
          method: httpMethod,
          headers,
          body: httpMethod === 'GET' ? undefined : httpBody
        });
        const rawText = await res.text();
        handleHttpResult(res.status, res.statusText, toRecord(res.headers), rawText);
      }
    } catch (err) {
      setHttpStatusLine('Request failed');
      setHttpStatusCode(null);
      setHttpResponseHeaders('');
      setHttpResponseHeadersList([]);
      setHttpResponseBody(String(err));
      setHttpBodyIsJson(false);
      setHttpResponseJson(null);
    } finally {
      setHttpLoading(false);
    }
  }

  function connectWs() {
    setWsStatus('connecting');
    const ws = new WebSocket(wsUrl);
    socketRef.current = ws;

    ws.addEventListener('open', () => setWsStatus('connected'));
    ws.addEventListener('close', () => setWsStatus('disconnected'));
    ws.addEventListener('error', () => setWsStatus('disconnected'));
    ws.addEventListener('message', (event) => {
      setWsMessages((prev) => [
        ...prev,
        { direction: 'in', body: String(event.data), timestamp: Date.now() }
      ]);
    });
  }

  function disconnectWs() {
    socketRef.current?.close();
    socketRef.current = null;
    setWsStatus('disconnected');
  }

  function sendWs() {
    if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
      socketRef.current.send(wsSendBody);
      setWsMessages((prev) => [
        ...prev,
        { direction: 'out', body: wsSendBody, timestamp: Date.now() }
      ]);
    }
  }

  useEffect(() => {
    return () => {
      socketRef.current?.close();
    };
  }, []);

  return (
    <div className="page">
      <header className="hero">
        <div>
          <p className="eyebrow">API Lab</p>
          <h1>HTTP + WebSocket tester</h1>
          <p className="subhead">
            Kirim permintaan HTTP, buka koneksi WebSocket, dan amati respons dalam satu tempat.
          </p>
        </div>
        <div className="status">
          <span className={`pill ${wsStatus}`}>WS: {wsStatus}</span>
          <button type="button" onClick={wsStatus === 'connected' ? disconnectWs : connectWs}>
            {wsStatus === 'connected' ? 'Disconnect' : wsStatus === 'connecting' ? 'Connecting...' : 'Connect WS'}
          </button>
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label="API surface selector">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'http'}
          className={`tab ${activeTab === 'http' ? 'active' : ''}`}
          onClick={() => setActiveTab('http')}
        >
          HTTP
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ws'}
          className={`tab ${activeTab === 'ws' ? 'active' : ''}`}
          onClick={() => setActiveTab('ws')}
        >
          WebSocket
        </button>
      </div>

      <main className="grid">
        {activeTab === 'http' && (
          <section className="card" role="tabpanel" aria-label="HTTP">
          <div className="section-head">
            <h2>HTTP request</h2>
            <button type="button" onClick={sendHttp} disabled={httpLoading}>
              {httpLoading ? 'Sending...' : 'Send'}
            </button>
          </div>
          <div className="field-row">
            <label htmlFor="method">Method</label>
            <select
              id="method"
              value={httpMethod}
              onChange={(e) => setHttpMethod(e.target.value as HttpMethod)}
            >
              {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div className="field-row">
            <label htmlFor="url">URL</label>
            <input
              id="url"
              value={httpUrl}
              onChange={(e) => setHttpUrl(e.target.value)}
              placeholder="/api/echo"
            />
          </div>
          <div className="field">
            <label htmlFor="headers">Headers (key: value)</label>
            <textarea
              id="headers"
              value={httpHeadersText}
              onChange={(e) => setHttpHeadersText(e.target.value)}
              rows={3}
            />
          </div>
          {httpMethod !== 'GET' && (
            <div className="field">
              <label htmlFor="body">Body</label>
              <textarea
                id="body"
                value={httpBody}
                onChange={(e) => setHttpBody(e.target.value)}
                rows={6}
              />
            </div>
          )}
          <div className="field">
            <label>Response</label>
            <div className="response-shell">
              <div className="response-tabs" role="tablist" aria-label="HTTP response">
                <button
                  type="button"
                  role="tab"
                  aria-selected={httpResponseTab === 'headers'}
                  className={`response-tab ${httpResponseTab === 'headers' ? 'active' : ''}`}
                  onClick={() => setHttpResponseTab('headers')}
                >
                  Status & Headers
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={httpResponseTab === 'body'}
                  className={`response-tab ${httpResponseTab === 'body' ? 'active' : ''}`}
                  onClick={() => setHttpResponseTab('body')}
                >
                  Body
                </button>
              </div>
              <div className="response-panel" role="tabpanel">
                {httpResponseTab === 'headers' ? (
                  <div className="response-headers">
                    <div className="status-chip-row">
                      <span className={`status-chip ${httpStatusCode ? statusTone(httpStatusCode) : ''}`}>
                        {httpStatusLine || 'No response yet'}
                      </span>
                    </div>
                    <div className="headers-grid">
                      {httpResponseHeadersList.length === 0 ? (
                        <p className="muted">Tidak ada header.</p>
                      ) : (
                        httpResponseHeadersList.map((h) => (
                          <div key={`${h.key}:${h.value}`} className="header-row">
                            <span className="header-key">{h.key}</span>
                            <span className="header-value">{h.value}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : httpBodyIsJson && httpResponseJson !== null ? (
                  <div className="json-viewer">
                    <JsonNode value={httpResponseJson} depth={0} />
                  </div>
                ) : (
                  <pre className="response body-response">{httpResponseBody}</pre>
                )}
              </div>
            </div>
          </div>
        </section>
        )}

        {activeTab === 'ws' && (
          <section className="card" role="tabpanel" aria-label="WebSocket">
          <div className="section-head">
            <h2>WebSocket</h2>
            <div className="ws-controls">
              <input value={wsUrl} onChange={(e) => setWsUrl(e.target.value)} />
              <button type="button" onClick={wsStatus === 'connected' ? disconnectWs : connectWs}>
                {wsStatus === 'connected' ? 'Disconnect' : 'Connect'}
              </button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="ws-body">Message</label>
            <textarea
              id="ws-body"
              value={wsSendBody}
              onChange={(e) => setWsSendBody(e.target.value)}
              rows={4}
            />
            <button type="button" onClick={sendWs} disabled={wsStatus !== 'connected'}>
              Send message
            </button>
          </div>
          <div className="field">
            <label>Stream</label>
            <div className="timeline">
              {sortedMessages.map((entry, idx) => (
                <div key={idx} className={`bubble ${entry.direction}`}>
                  <div className="bubble-meta">
                    <span>{entry.direction === 'in' ? 'Received' : 'Sent'}</span>
                    <span>{new Date(entry.timestamp).toLocaleTimeString()}</span>
                  </div>
                  <pre>{entry.body}</pre>
                </div>
              ))}
              {sortedMessages.length === 0 && <p className="muted">Belum ada pesan.</p>}
            </div>
          </div>
        </section>
        )}
      </main>
    </div>
  );
}
