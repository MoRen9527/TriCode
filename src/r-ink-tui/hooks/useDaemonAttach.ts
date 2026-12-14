// ── daemon 常驻席 attach 前端：daemon 唯一持有，TUI 只订阅+经 deliver 输入 ──
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Message, RequestState } from './useChat.js';
import {
  parseDaemonAttachFrame,
  type DaemonAttachMessage,
  type DaemonAttachOptions,
} from '../daemon-attach-client.js';

export const SEAT_BUSY_NOTICE = '席忙·排队中（holder 在途；本地自动重试）';

export function daemonAttachMessageToChat(event: DaemonAttachMessage): Message | null {
  if (event.type !== 'message' || typeof event.content !== 'string') return null;
  if (event.role !== 'user' && event.role !== 'assistant' && event.role !== 'system') return null;
  return {
    id: event.id,
    role: event.role === 'user' ? 'user' : 'assistant',
    content: event.content,
    isStreaming: false,
    origin: event.origin,
    ...(event.replyTo ? { replyTo: event.replyTo } : {}),
  };
}

export function useDaemonAttach({ enabled, attach }: { enabled: boolean; attach?: DaemonAttachOptions }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [requestState, setRequestState] = useState<RequestState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [phase, setPhase] = useState<'idle' | 'booting' | 'ready' | 'failed'>('idle');
  const [remoteBusy, setRemoteBusy] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const mountedRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const httpAbortRef = useRef<AbortController | null>(null);
  const seenIdsRef = useRef(new Set<string>());

  useEffect(() => {
    if (!enabled || !attach) return;
    mountedRef.current = true;
    seenIdsRef.current = new Set();
    setPhase('booting');
    setError(null);
    const ws = new WebSocket(attach.url);
    wsRef.current = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: attach.token }));
    ws.onmessage = (event) => {
      const frame = parseDaemonAttachFrame(event.data);
      if (!frame) return;
      if (frame.type === 'attached') {
        if (frame.sessionId) setSessionId(frame.sessionId);
        const history = frame.messages.map(daemonAttachMessageToChat).filter((m): m is Message => !!m);
        for (const item of frame.messages) if (item.id) seenIdsRef.current.add(item.id);
        setMessages(history);
        setPhase('ready');
        setRequestState('idle');
        return;
      }
      if (frame.sessionId) setSessionId(frame.sessionId);
      if (frame.type === 'session') return;
      if (frame.type === 'turn_end') {
        setRemoteBusy(false);
        if (frame.replyTo === 'tui' && frame.ok === false && frame.error) setError(frame.error);
        return;
      }
      if (frame.type === 'error') {
        setError(frame.error ?? 'daemon attach error');
        setRemoteBusy(false);
        return;
      }
      if (frame.type === 'message') {
        if (frame.id && seenIdsRef.current.has(frame.id)) return;
        if (frame.id) seenIdsRef.current.add(frame.id);
        if (frame.role === 'user' && frame.origin === 'daemon') setRemoteBusy(true);
        const mapped = daemonAttachMessageToChat(frame);
        if (mapped) setMessages((prev) => [...prev, mapped]);
      }
    };
    ws.onerror = () => { /* close 统一收口 */ };
    ws.onclose = () => {
      if (!mountedRef.current) return;
      setPhase('failed');
      setRemoteBusy(false);
      setError((prev) => prev ?? 'attach 连接已关闭；常驻席仍由 daemon 持有');
    };
    return () => {
      mountedRef.current = false;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
      httpAbortRef.current?.abort();
      httpAbortRef.current = null;
      try { ws.close(); } catch { /* already closed */ }
      wsRef.current = null;
    };
  }, [enabled, attach?.url]);

  const send = useCallback((text: string) => {
    if (!enabled || !attach || !text.trim() || requestState !== 'idle') return;
    if (phase !== 'ready') { setError('daemon attach 尚未就绪'); return; }
    const content = text.trim();
    setError(null);
    setRequestState('waitingForFirstToken');
    let attempts = 0;
    let queued = false;
    const noticeId = `local-seat-busy-${Date.now()}`;
    const attempt = async (): Promise<void> => {
      if (!mountedRef.current) return;
      const controller = new AbortController();
      httpAbortRef.current = controller;
      try {
        const response = await fetch(attach.deliverUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-internal-token': attach.token },
          body: JSON.stringify({ message: content, timeoutMs: 300000 }),
          signal: controller.signal,
        });
        const body = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
        if (response.status === 409 && body.error === 'seat_busy') {
          attempts += 1;
          if (attempts > 300) throw new Error('席忙等待超过 300s；本条未投出，请稍后重试');
          if (!queued) {
            queued = true;
            setMessages((prev) => [...prev, {
              id: noticeId, role: 'assistant', origin: 'system',
              content: SEAT_BUSY_NOTICE, isStreaming: false,
            }]);
          }
          retryTimerRef.current = setTimeout(() => { void attempt(); }, 1000);
          return;
        }
        if (!response.ok || !body.ok) throw new Error(body.error ?? `daemon deliver HTTP ${response.status}`);
        if (queued) {
          setMessages((prev) => prev.map((message) => message.id === noticeId
            ? { ...message, content: '席忙·排队中 → 已投出' }
            : message));
        }
        setRequestState('idle');
      } catch (cause) {
        if (controller.signal.aborted || !mountedRef.current) return;
        setRequestState('idle');
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (httpAbortRef.current === controller) httpAbortRef.current = null;
      }
    };
    void attempt();
  }, [enabled, attach, requestState, phase]);

  const abort = useCallback(() => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    httpAbortRef.current?.abort();
    httpAbortRef.current = null;
    setRequestState('idle');
    if (enabled) {
      setMessages((prev) => [...prev, {
        role: 'assistant', origin: 'system', isStreaming: false,
        content: '已取消本地等待；常驻席仍由 daemon 持有，未杀席。',
      }]);
    }
  }, [enabled]);

  const loadSession = useCallback(async (_sid: string) => {
    if (!attach) return null;
    try {
      const response = await fetch(attach.historyUrl, { headers: { 'x-internal-token': attach.token } });
      if (!response.ok) return null;
      const body = await response.json() as { ok?: boolean; sessionId?: string; messages?: DaemonAttachMessage[] };
      if (!body.ok || !body.messages) return null;
      const loaded = body.messages.map(daemonAttachMessageToChat).filter((m): m is Message => !!m);
      setMessages(loaded);
      if (body.sessionId) setSessionId(body.sessionId);
      return { messages: loaded, sessionId: body.sessionId ?? _sid };
    } catch { return null; }
  }, [attach]);
  const clearMessages = useCallback(() => setMessages([]), []);
  const addSystemMessage = useCallback((content: string) => {
    setMessages((prev) => [...prev, { role: 'assistant', origin: 'system', content, isStreaming: false }]);
  }, []);
  const getSessionId = useCallback(() => sessionId, [sessionId]);
  const setModel = useCallback((_model: string) => { /* daemon 持有模型配置 */ }, []);

  return useMemo(() => ({
    messages, send, isLoading: requestState !== 'idle', requestState, error, abort,
    sessionId: getSessionId, loadSession, clearMessages, addSystemMessage,
    inputTokens: 0, outputTokens: 0, model: `attach:${attach?.seat ?? 'seat'}`, setModel,
    phase, remoteBusy, seatBadge: attach ? `常驻 ${attach.seat}` : null, readOnlyFollow: false,
  }), [messages, send, requestState, error, abort, getSessionId, loadSession, clearMessages,
    addSystemMessage, setModel, phase, remoteBusy, attach]);
}
