// ── daemon 常驻席 attach 前端：daemon 唯一持有，TUI 只订阅+经 deliver 输入 ──
// B10 四点修（2026-12-14 CEO 22:14 实测反馈）：
// ② 中间过程态——WS progress 帧（text_delta/tool_call/tool_result）渲染过程流：
//    token 增量并稿 100ms 刷成 streaming 草稿卡（对齐 CC TUI 流式形），工具行
//    ⏺/⎿ 即出；草稿瞬态不进历史（daemon 侧不落 sidecar）。
// ③ 排队观感——seat_busy 409 携 busyTurnSeq/busyStartedAt 读数，排队态实时显
//    「在跑第 N 轮·已等 Xs」；等待超上限（默认 180s·env 可调）明示拒投，不再无限静默。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Message, RequestState } from './useChat.js';
import {
  parseDaemonAttachFrame,
  type DaemonAttachMessage,
  type DaemonAttachOptions,
} from '../daemon-attach-client.js';

export const SEAT_BUSY_NOTICE = '席忙·排队中（holder 在途；本地自动重试）';

/** ③排队超时上限：env TRICODE_TUI_BUSY_TIMEOUT_MS 显式配置优先（≥10s 才采信·
 * 兜底三律：代码缺省不覆盖显式配置），缺省 180s。 */
export const ATTACH_BUSY_TIMEOUT_MS = readBusyTimeoutMs();
function readBusyTimeoutMs(): number {
  const raw = Number(process.env.TRICODE_TUI_BUSY_TIMEOUT_MS);
  return Number.isFinite(raw) && raw >= 10_000 ? raw : 180_000;
}

/** 排队态进度文案（纯函数可测）：席忙·排队中·在跑第 N 轮·已等 Xs。 */
export function busyProgressNotice(busyTurnSeq?: number, waitedSec?: number): string {
  const s = typeof waitedSec === 'number' && Number.isFinite(waitedSec) && waitedSec >= 0
    ? Math.floor(waitedSec) : null;
  const n = typeof busyTurnSeq === 'number' && Number.isFinite(busyTurnSeq) && busyTurnSeq > 0
    ? Math.floor(busyTurnSeq) : null;
  if (n !== null && s !== null) return `席忙·排队中·在跑第 ${n} 轮·已等 ${s}s（自动重试）`;
  if (s !== null) return `席忙·排队中·已等 ${s}s（自动重试）`;
  return SEAT_BUSY_NOTICE;
}

/** 排队超时拒投文案（纯函数可测）：超上限明示拒，不静默。 */
export function busyTimeoutNotice(waitedSec: number, timeoutMs: number): string {
  return `席忙排队超时（已等 ${Math.floor(Math.max(0, waitedSec))}s > 上限 ${Math.round(timeoutMs / 1000)}s）·本条未投出，请稍后重试`;
}

/**
 * A8-5（DEM-055 增补二十六读数③b·CTO 归窗修形）：错误帧格式化。
 * 错误结果行降级 ASCII（⎿/✗ 在部分中文 Windows 控制台字体缺字形=□□ tofu）；
 * body 为 JSON error 载荷时提取可读 message（防裸 English JSON 直吐）。
 */
export function formatErrorBody(body: string): string {
  const raw = body.trim();
  if (!raw.startsWith('{')) return raw;
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; message?: unknown };
    const msg = parsed.error;
    const text = typeof msg === 'string' ? msg : typeof parsed.message === 'string' ? parsed.message : (msg && typeof msg === 'object' && typeof (msg as { message?: unknown }).message === 'string' ? (msg as { message: string }).message : null);
    return text ? text.slice(0, 200) : raw;
  } catch {
    return raw;
  }
}

/** 工具行文案（②·CC TUI 对齐形）：⏺ 调用行 / ⎿ 结果行。 */
export function attachToolLine(kind: 'tool_call' | 'tool_result', name?: string, summary?: string, isError?: boolean): string | null {
  if (kind === 'tool_call') {
    if (!name) return null;
    const args = summary && summary.trim() ? `(${summary.trim().slice(0, 120)})` : '';
    return `⏺ ${name}${args}`;
  }
  if (isError) {
    // A8-5：错误行 ASCII 形（tofu 免疫）+ JSON error 载荷美化
    const body = summary && summary.trim() ? formatErrorBody(summary.trim()).slice(0, 160) : '(error)';
    return `  - x ${body}`;
  }
  const body = summary && summary.trim() ? summary.trim().slice(0, 160) : '(done)';
  return `  ⎿ ${body}`;
}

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

const DRAFT_FLUSH_MS = 100;
const draftId = (turnId: string): string => `attach-draft-${turnId}`;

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
  // ②过程态：token 增量草稿缓冲（100ms 并稿刷）——per-turn 一张 streaming 草稿卡。
  const draftRef = useRef<{ turnId: string | null; text: string }>({ turnId: null, text: '' });
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // ③排队观感：本地首见 409 时刻（daemon 读数缺失时的等待秒兜底源）。
  const busyWaitStartRef = useRef<number | null>(null);

  const clearDraftTimer = useCallback(() => {
    if (draftTimerRef.current) { clearTimeout(draftTimerRef.current); draftTimerRef.current = null; }
  }, []);

  const dropDraft = useCallback((turnId: string) => {
    clearDraftTimer();
    if (draftRef.current.turnId === turnId) draftRef.current = { turnId: null, text: '' };
    const id = draftId(turnId);
    setMessages((prev) => prev.some((m) => m.id === id) ? prev.filter((m) => m.id !== id) : prev);
  }, [clearDraftTimer]);

  const flushDraft = useCallback(() => {
    draftTimerRef.current = null;
    const { turnId, text } = draftRef.current;
    if (!turnId || !text) return;
    const id = draftId(turnId);
    setMessages((prev) => {
      const exists = prev.some((m) => m.id === id);
      return exists
        ? prev.map((m) => (m.id === id ? { ...m, content: text } : m))
        : [...prev, { id, role: 'assistant' as const, origin: 'system' as const, content: text, isStreaming: true }];
    });
  }, []);

  const handleProgress = useCallback((frame: DaemonAttachMessage) => {
    const progress = frame.progress;
    if (!progress) return;
    const turnId = frame.turnId ?? 'unknown-turn';
    if (progress.kind === 'text_delta' && progress.delta) {
      if (draftRef.current.turnId !== turnId) draftRef.current = { turnId, text: draftRef.current.turnId === turnId ? draftRef.current.text : '' };
      draftRef.current.text += progress.delta;
      if (!draftTimerRef.current) draftTimerRef.current = setTimeout(flushDraft, DRAFT_FLUSH_MS);
      return;
    }
    if (progress.kind === 'tool_call' || progress.kind === 'tool_result') {
      const line = attachToolLine(progress.kind, progress.name, progress.summary, progress.isError);
      if (!line) return;
      // 工具行插入前只撤挂起的 flush 定时（草稿 buffer 文本仍在累积，不丢）
      clearDraftTimer();
      setMessages((prev) => [...prev, {
        id: frame.id, role: 'assistant' as const, origin: 'system' as const,
        content: line, isStreaming: false,
      }]);
    }
  }, [flushDraft, clearDraftTimer]);

  useEffect(() => {
    if (!enabled || !attach) return;
    mountedRef.current = true;
    seenIdsRef.current = new Set();
    draftRef.current = { turnId: null, text: '' };
    busyWaitStartRef.current = null;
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
      if (frame.type === 'progress') {
        if (frame.id && seenIdsRef.current.has(frame.id)) return;
        if (frame.id) seenIdsRef.current.add(frame.id);
        handleProgress(frame);
        return;
      }
      if (frame.type === 'turn_end') {
        setRemoteBusy(false);
        if (frame.turnId) dropDraft(frame.turnId);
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
        // ②终态 message 抵达=该轮草稿卡功成身退（防草稿与正文重影）
        if (frame.role === 'assistant' && frame.turnId) dropDraft(frame.turnId);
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
      clearDraftTimer();
      try { ws.close(); } catch { /* already closed */ }
      wsRef.current = null;
    };
  }, [enabled, attach?.url, handleProgress, dropDraft, clearDraftTimer]);

  const send = useCallback((text: string) => {
    if (!enabled || !attach || !text.trim() || requestState !== 'idle') return;
    if (phase !== 'ready') { setError('daemon attach 尚未就绪'); return; }
    const content = text.trim();
    setError(null);
    setRequestState('waitingForFirstToken');
    busyWaitStartRef.current = null;
    const noticeId = `local-seat-busy-${Date.now()}`;
    const upsertNotice = (content: string): void => {
      setMessages((prev) => {
        const existing = prev.find((message) => message.id === noticeId);
        if (existing) {
          return existing.content === content
            ? prev
            : prev.map((message) => (message.id === noticeId ? { ...message, content } : message));
        }
        return [...prev, { id: noticeId, role: 'assistant' as const, origin: 'system' as const, content, isStreaming: false }];
      });
    };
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
        const body = await response.json().catch(() => ({})) as {
          ok?: boolean; error?: string; busyTurnSeq?: number; busyStartedAt?: string;
        };
        if (response.status === 409 && body.error === 'seat_busy') {
          const now = Date.now();
          if (busyWaitStartRef.current === null) busyWaitStartRef.current = now;
          // ③等待秒：daemon busyStartedAt 权威源优先（跨 TUI 重开也准），本地首见 409 兜底
          const daemonStart = body.busyStartedAt && Number.isFinite(Date.parse(body.busyStartedAt))
            ? Date.parse(body.busyStartedAt) : null;
          const waitedMs = (daemonStart ?? busyWaitStartRef.current) !== null
            ? now - (daemonStart ?? busyWaitStartRef.current)! : 0;
          const waitedSec = Math.max(0, waitedMs / 1000);
          // ③超上限=明示拒投（不再无限静默重试）；输入态释放
          if (waitedMs >= ATTACH_BUSY_TIMEOUT_MS) {
            upsertNotice(busyTimeoutNotice(waitedSec, ATTACH_BUSY_TIMEOUT_MS));
            busyWaitStartRef.current = null;
            setRequestState('idle');
            return;
          }
          upsertNotice(busyProgressNotice(body.busyTurnSeq, waitedSec));
          retryTimerRef.current = setTimeout(() => { void attempt(); }, 1000);
          return;
        }
        if (!response.ok || !body.ok) throw new Error(body.error ?? `daemon deliver HTTP ${response.status}`);
        if (busyWaitStartRef.current !== null) {
          upsertNotice('席忙·排队中 → 已投出');
          busyWaitStartRef.current = null;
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
    busyWaitStartRef.current = null;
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
