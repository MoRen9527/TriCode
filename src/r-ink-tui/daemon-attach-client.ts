// ── daemon-attach 客户端纯协议面（无 React，CLI 预检与 TUI hook 共用）──
export interface DaemonAttachOptions {
  seat: string;
  url: string;
  historyUrl: string;
  deliverUrl: string;
  token: string;
}

export type AttachOrigin = 'daemon' | 'tui' | 'system';
/** 中间过程态载荷（B10 四点修②·daemon SeatProgressInfo 透传形）。 */
export interface AttachProgressInfo {
  kind: 'text_delta' | 'tool_call' | 'tool_result';
  delta?: string;
  name?: string;
  summary?: string;
  isError?: boolean;
  turn?: number;
}
export interface DaemonAttachMessage {
  id: string;
  type: 'message' | 'session' | 'turn_end' | 'error' | 'progress';
  seat: string;
  at: string;
  origin: AttachOrigin;
  sessionId?: string;
  role?: 'user' | 'assistant' | 'system';
  content?: string;
  replyTo?: 'daemon' | 'tui';
  turnId?: string;
  ok?: boolean;
  error?: string;
  /** type='progress' 时的中间过程载荷（瞬态·不进历史不回放）。 */
  progress?: AttachProgressInfo;
}

export interface DaemonAttachAttached {
  type: 'attached';
  origin: 'system';
  seat: string;
  sessionId?: string;
  messages: DaemonAttachMessage[];
}

export function parseDaemonAttachFrame(data: unknown): DaemonAttachMessage | DaemonAttachAttached | null {
  if (typeof data !== 'string') return null;
  try {
    const value = JSON.parse(data) as { type?: unknown };
    return value && (value.type === 'attached' || value.type === 'message' || value.type === 'session'
      || value.type === 'turn_end' || value.type === 'error' || value.type === 'progress')
      ? value as DaemonAttachMessage | DaemonAttachAttached
      : null;
  } catch {
    return null;
  }
}

export async function probeDaemonAttach(options: DaemonAttachOptions, timeoutMs = 2500): Promise<boolean> {
  if (typeof WebSocket === 'undefined') return false;
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let ws: WebSocket | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws?.close(); } catch { /* already closed */ }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      const socket = new WebSocket(options.url);
      ws = socket;
      socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', token: options.token }));
      socket.onmessage = (event) => {
        const frame = parseDaemonAttachFrame(event.data);
        if (frame?.type === 'attached') finish(true);
      };
      socket.onerror = () => finish(false);
      socket.onclose = () => { if (!settled) finish(false); };
    } catch {
      finish(false);
    }
  });
}
