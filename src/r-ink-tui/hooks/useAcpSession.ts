// ── ACP session hook (D' 段 1) ──
// 对外接口形对齐 useChat (app.tsx L101 消费面全覆盖): messages/blocks + send +
// requestState + abort/error/tokens/... 另扩 todos (plan→TodoPanel)。
// session 生命周期 (架构稿裁决③): 启动 initialize → session/list{cwd} →
// 有段 resume 最新 / 无段 session/new; 卸载 close (P0' 实证 close 后仍 resumable)。
// 映射逻辑全在 session-mapping.ts 纯函数 —— 本文件只是 React state 绑定壳。
import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { AcpClient, AcpClientError, ACP_METHODS, ACP_RELAY_QUEUED_UPDATE, newMsgId } from '../acp/acp-client.js';
import type { AcpTransport, AcpSessionSummary } from '../acp/acp-client.js';
import { applySessionUpdate, buildPromptBlocks, normalizeRelayDshUpdate, replayHistoryUpdates, settleStreaming } from '../acp/session-mapping.js';
import type { AcpUpdate } from '../acp/session-mapping.js';
import type { Message } from './useChat.js';
import type { TodoTask } from '../components/TodoPanel.js';
import type { RequestState } from './useChat.js';

const CLIENT_INFO = { name: 'trirlc-tui', version: '0.9.0' };

/** app.tsx 消费面 (useChat 返回形) + ACP 扩展字段。 */
export interface AcpSessionApi {
  messages: Message[];
  send: (text: string) => void;
  isLoading: boolean;
  requestState: RequestState;
  error: string | null;
  abort: () => void;
  sessionId: () => string | null;
  loadSession: (sid: string) => Promise<{ messages: Message[]; sessionId: string } | null>;
  /** TUI 先行接通: 会话列表（acp-ssh 面 host 侧 session/list·②面手动切换用）。 */
  listSessions: () => Promise<Array<{ sessionId: string; cwd?: string; createdAt?: number }>>;
  clearMessages: () => void;
  addSystemMessage: (content: string) => void;
  inputTokens: number;
  outputTokens: number;
  model: string;
  setModel: (m: string) => void;
  // ── ACP 扩展 ──
  /** plan update → TodoPanel 形。 */
  todos: TodoTask[];
  /** 生命周期相位: booting=initialize/list 中; ready=可 send; closed/failed。 */
  phase: 'idle' | 'booting' | 'ready' | 'failed';
  /** CEO 18:44 口谕: 历史加载态（boot/load 链 replayHistory 在途=true·毕/降级=false）——
   *  渲染层加载态占位行消费（messages 空且 historyLoading=true→加载行·否则真零历史空态）。 */
  historyLoading: boolean;
  /** C7 状态条席位徽标（bodMode='常驻 BOD'·直连形 null）——W1 静态形·租约/席位名 W2 中继接线动态化。 */
  seatBadge: string | null;
  /** C9 只读跟随态标示（bodMode W1 形=静态 true 占位——无租约=只读·租约面 W2 接线动态化）。 */
  readOnlyFollow: boolean;
}

export function useAcpSession({ enabled, transport, bodMode, cwd: cwdOverride }: { enabled: boolean; transport?: AcpTransport; bodMode?: boolean; /** host 侧会话 cwd 覆盖（acp-ssh 跨机形——缺省 process.cwd()） */ cwd?: string }): AcpSessionApi {
  const [messages, setMessages] = useState<Message[]>([]);
  const [requestState, setRequestState] = useState<RequestState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [inputTokens, setInputTokens] = useState(0);
  const [outputTokens, setOutputTokens] = useState(0);
  const [todos, setTodos] = useState<TodoTask[]>([]);
  const [phase, setPhase] = useState<AcpSessionApi['phase']>('idle');
  // CEO 18:44 口谕+18:51 勘正: boot/load 链历史加载态——**初始即 true**（CEO 实测勘正:
  // 置位晚于 UI 挂载=先空后加载态误导窗仍在——第一帧起即占位·空界面任何时刻不出现）——
  // 归零点全谱: replayHistory finally（历史毕/降级/空历史探针毕=真零历史）+boot 失败面
  // （failed 态非加载态）+bodMode backfill 毕。渲染门=acpBackend（非 acp 后端零触）。
  const [historyLoading, setHistoryLoading] = useState(true);
  const clientRef = useRef<AcpClient | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const doneRef = useRef(false);
  const needsRebootRef = useRef(false);
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;

  // ── DEM-054 ③显示面: resume 接上后历史投影重放（boot 链与 loadSession 共用）──
  // session/history（dsh-acp 薄层 patch 面）→ replayHistoryUpdates 折叠 → 一次性 setMessages。
  // 服务端未 patch（-32601）→ 降级零历史零触（boot 链零炸·显示面候窗如实注零伪造）。
  // CEO 18:44 口谕: 加载期 historyLoading=true（调方置）·finally 无条件归 false——
  // 「零历史才是真零历史」：加载毕（含降级/空历史）态归零·空表即真零历史渲染。
  const replayHistory = useCallback(async (client: AcpClient, sid: string, cwd: string) => {
    setHistoryLoading(true);
    try {
      const res = await client.sessionHistory(sid, cwd);
      const updates = (res.updates ?? []) as AcpUpdate[];
      if (updates.length === 0) return;
      const replayed = replayHistoryUpdates(updates);
      if (clientRef.current !== client) return; // 实例一致性缝（unmount/换实例零 setState）
      setMessages(replayed.messages);
      if (replayed.inputTokens !== null) setInputTokens(replayed.inputTokens);
      if (replayed.outputTokens !== null) setOutputTokens(replayed.outputTokens);
    } catch {
      // 降级: 服务端零 session/history 面（未 patch/旧版）——零历史接上（不伪装不炸链）。
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  // ── 通知/exit 处理器挂载（boot 与 abort 后 reboot 共用）──
  const attachClientHandlers = useCallback((client: AcpClient) => {    client.onNotification(({ update }) => {
      // C9 入队回执（W1 fixture 判别形·中继 W2 发此判别）：「排队中·前面 N 件」（E2 ≤5s 渲染面）。
      if (update.sessionUpdate === ACP_RELAY_QUEUED_UPDATE) {
        setMessages((prev) => [...prev, { role: 'assistant', content: `—— 排队中（前面 ${String(update.position ?? 0)} 件）`, isStreaming: false }]);
        return;
      }
      setMessages((prev) => {
        // B10 --bod：relay 现役扇出=dsh headless 原始 type:text/thinking/final；
        // 归一为 ACP update 后再走共用 reducer。final 仅在无 text 流时兜底，防双写。
        const streaming = bodMode
          ? [...prev].reverse().find((m) => m.role === 'assistant' && m.isStreaming)
          : undefined;
        const normalized = bodMode
          ? normalizeRelayDshUpdate(update, Boolean(streaming?.content))
          : update;
        if (!normalized) return prev;
        const res = applySessionUpdate(prev, normalized as never);
        if (res.inputTokens !== null) setInputTokens(res.inputTokens);
        if (res.outputTokens !== null) setOutputTokens(res.outputTokens);
        // C7: bodMode=TodoPanel 隐藏形（ACP 缺失展示面在 BOD 侧缺失属预期差异·UX1/UX2 豁免形）
        if (res.todos.length > 0 && !bodMode) setTodos(res.todos);
        return res.messages;
      });
    });
    client.onExit((code) => {
      // 诊断面: stderrTail 拼面（255 族 ssh 面/远端 serve 面 stderr 诊断——零内容面·协议级摘要）
      const tail = client.stderrTailContent ?? '';
      setError((prev) => prev ?? `dsh process exited (code=${code})${tail ? ' :: ' + tail.slice(-300) : ''}`);
      setHistoryLoading(false); // 进程死=加载中断（failed 态非加载态）
      setPhase('failed');
      setRequestState('idle');
    });
  }, []);

  // ── boot 链（mount 与 abort 后 reboot 共用·C1 勘正形）──
  const bootSession = useCallback(async (client: AcpClient): Promise<boolean> => {
    // 返回 true=ready·false=失败（错误面已设）。resume 最新=「打开就聊」形
    // （直连形合法；--bod 中继面不 spawn 本地 dsh——C4 负路径在 TriRLC cli 断言层）。
    // 实例一致性缝：每 await 后 clientRef.current!==client（unmount/换实例）即中止零 setState。
    const stale = () => clientRef.current !== client;
    // ── bodMode（--bod 中继面·W1-3）boot 链：C5 backfill→渲染→subscribe live ──
    // 零 list/resume（中继面单会话·中继持会话态·禁种子 resume 语义=设计卷 §三/J9 裁②）。
    if (bodMode) {
      try {
        client.start();
        await client.initialize({ protocolVersion: 1, clientInfo: CLIENT_INFO });
        if (stale()) return false;
        const backfill = await client.backfillTurns().catch(() => ({ turns: [] as import('../acp/acp-client.js').AcpBackfillTurn[] }));
        if (stale()) return false;
        setMessages(backfill.turns.map((t) => ({
          role: t.role === 'user' ? 'user' as const : 'assistant' as const,
          // M-7 重投标记随行渲染（requeue 面·与 F-N2 去重区分）
          content: t.text + (t.interruptedRetry ? '（重投·上次被打断后重入队）' : ''),
          isStreaming: false,
        })));
        await client.subscribeLive();
        if (stale()) return false;
        sessionIdRef.current = 'bod-relay';
        setSessionId('bod-relay');
        setRequestState('idle');
        setPhase('ready');
        return true;
        await client.subscribeLive();
        if (stale()) return false;
        sessionIdRef.current = 'bod-relay';
        setSessionId('bod-relay');
        setRequestState('idle');
        setHistoryLoading(false); // 18:51 勘正: backfill 毕归零（加载态=backfill 在途窗）
        setPhase('ready');
        return true;
      } catch (err) {
        if (stale()) return false;
        const e = err as AcpClientError;
        setError(e.stderrTail ? `${e.message} :: ${e.stderrTail.slice(-400)}` : e.message);
        setHistoryLoading(false); // failed 态非加载态
        setPhase('failed');
        setRequestState('idle');
        return false;
      }
    }
    try {
      client.start();
      await client.initialize({ protocolVersion: 1, clientInfo: CLIENT_INFO });
      if (stale()) return false;
      // cwd=host 侧会话路径（acp-ssh 跨机形=host 侧 /srv/fleet 缺省——本机 process.cwd() 是
      // Windows 客户端路径，TOS 侧 session/new 校验绝对路径拒（CEO 实连 -32602 实锚修）。
      const cwd = cwdOverride ?? process.cwd();
      const list = await client.listSessions(cwd).catch((): { sessions?: AcpSessionSummary[] } => ({ sessions: [] }));
      if (stale()) return false;
      const sessions = [...(list.sessions ?? [])].sort((a, b) =>
        String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')),
      );
      let sid: string | null = null;
      if (sessions.length > 0 && sessions[0]!.sessionId) {
        try {
          const resumed = await client.resumeSession(sessions[0]!.sessionId, cwd);
          sid = resumed.sessionId ?? sessions[0]!.sessionId;
        } catch {
          // 2026-12-19 勘修·-32603 根因族: resume 失败（already owned/跨席抢窗——
          // session.v4 桶 cwd 维度零 profile 键·多客户端窗 owner 冲突面实锚——
          // python 四段序 drive 面 resume 面 prompt 面全绿=TUI 码面零缺陷面定谳）→
          // 降级 new 新会话接上（dispatch-bridge 直 new 勘正同根因族——历史面零（降级
          // 如实·零伪造）——owner 冲突误导 Error 面消）。
          const created = await client.newSession(cwd);
          sid = created.sessionId ?? null;
        }
      } else {
        const created = await client.newSession(cwd);
        sid = created.sessionId ?? null;
      }
      if (stale()) return false;
      // ③显示面: resume 接上后历史投影（新会话零历史——sessionHistory 空 updates 零触形）。
      if (sid) await replayHistory(client, sid, cwd);
      if (stale()) return false;
      if (!sid) throw new AcpClientError('no sessionId from session/new', 'protocol');
      sessionIdRef.current = sid;
      setSessionId(sid);
      setRequestState('idle');
      setPhase('ready');
      return true;
    } catch (err) {
      if (stale()) return false;
      const e = err as AcpClientError;
      setError(e.stderrTail ? `${e.message} :: ${e.stderrTail.slice(-400)}` : e.message);
      setHistoryLoading(false); // failed 态非加载态（18:51 勘正·boot 失败归零）
      setPhase('failed');
      setRequestState('idle');
      return false;
    }
  }, []);

  // ── 生命周期: mount 启动 / unmount close ──
  useEffect(() => {
    if (!enabled) return;
    setPhase('booting');
    // D-46: 生产面 debug 静默 (TUI patchConsole=false, console 会污染画面);
    // 观察需要时临时注入 debug 收集器, 只记 method/sessionId/update 类型。
    // B10-③②（TOS 统一 TUI 部署实锚 2026-12-14）：注入 transport 必须达 AcpClient——
    // 旧形 new AcpClient({}) 丢 transport→恒 stdio 分支 spawn 本地 dsh（TOS ENOENT 实锚/
    // CEO 本机有 dsh 掩盖=直连本地 dsh 违 C4 红线）——W1-3 C3 传输层注入形在此断链。
    const debugOn = process.env.TUI_ACP_DEBUG === '1';
    const debugSink = debugOn ? (line: string) => console.error('[acp-dbg] ' + line) : undefined;
    const client = transport ? new AcpClient({ transport, debug: debugSink }) : new AcpClient({ debug: debugSink });
    clientRef.current = client;
    attachClientHandlers(client);

    void bootSession(client);

    return () => {
      const sid = sessionIdRef.current;
      const c = clientRef.current;
      clientRef.current = null;
      if (c) {
        // 裁决③: 正常退出 close (释放运行态不删历史) 后收进程。
        // bootSession 进行中 unmount 竞态=实例一致性缝收口（stale 检查零 setState）。
        const closeChain = (sid ? c.closeSession(sid) : Promise.resolve()).then(() => c.dispose());
        closeChain.catch(() => c.dispose());
      }
    };
  }, [enabled, attachClientHandlers, bootSession]);

  // prompt 派发面（send 主体与 reboot 链共用·settlement=stopReason 无 idle 猜测）。
  const dispatchRelayPrompt = useCallback((client: AcpClient, sid: string, text: string, msgId: string, interruptedRetry: boolean) => {
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: text, isStreaming: false },
      { role: 'assistant', content: '', isStreaming: true, toolCalls: [], blocks: [] },
    ]);
    setRequestState('waitingForFirstToken');
    client
      .relayPrompt(sid, buildPromptBlocks(text), msgId, interruptedRetry)
      .then(() => {
        if (doneRef.current) return;
        doneRef.current = true;
        setRequestState('idle');
        setMessages((prev) => settleStreaming(prev));
      })
      .catch((err: AcpClientError) => {
        if (doneRef.current) return;
        doneRef.current = true;
        setRequestState('idle');
        setError(err.stderrTail ? `${err.message} :: ${err.stderrTail.slice(-400)}` : err.message);
        setMessages((prev) => settleStreaming(prev, { errorText: err.message }));
      });
  }, []);
  const dispatchPrompt = useCallback((client: AcpClient, sid: string, text: string) => {
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: text, isStreaming: false },
      { role: 'assistant', content: '', isStreaming: true, toolCalls: [], blocks: [] },
    ]);
    setRequestState('waitingForFirstToken');
    client
      .prompt(sid, buildPromptBlocks(text))
      .then(() => {
        // settlement 走 response stopReason —— 无 idle 猜测。
        if (doneRef.current) return;
        doneRef.current = true;
        setRequestState('idle');
        setMessages((prev) => settleStreaming(prev));
      })
      .catch((err: AcpClientError) => {
        if (doneRef.current) return;
        doneRef.current = true;
        setRequestState('idle');
        setError(err.stderrTail ? `${err.message} :: ${err.stderrTail.slice(-400)}` : err.message);
        setMessages((prev) => settleStreaming(prev, { errorText: err.message }));
      });
  }, []);

  const send = useCallback((text: string) => {
    let client = clientRef.current;
    if (!text.trim() || requestState !== 'idle') return;
    if (!client || phase !== 'ready') {
      setError((prev) => prev ?? 'ACP session not ready');
      return;
    }
    doneRef.current = false;
    setError(null);
    // C1 勘正形 reboot 链：abort 进程终止后（needsReboot）下一条 send 透明重启
    // （新 client 实例·boot→resume 续接·会话段 dsh 侧 persist 不丢）。
    if (needsRebootRef.current) {
      needsRebootRef.current = false;
      setPhase('booting');
      const fresh = new AcpClient({});
      clientRef.current = fresh;
      attachClientHandlers(fresh);
      void (async () => {
        const ok = await bootSession(fresh);
        if (!ok || clientRef.current !== fresh) return;
        const sid = sessionIdRef.current;
        if (!sid) return;
        dispatchPrompt(fresh, sid, text);
      })();
      return;
    }
    const sid = sessionIdRef.current;
    if (!sid) return;
    // M-7: bodMode=relayPrompt（msg_id 客户端生成·中继不重造·重投带标记面 W2）
    if (bodMode) {
      dispatchRelayPrompt(client, sid, text, newMsgId(), false);
      return;
    }
    dispatchPrompt(client, sid, text);
  }, [requestState, phase, attachClientHandlers, bootSession, dispatchPrompt, dispatchRelayPrompt, bodMode]);

  const abort = useCallback(() => {
    // C1 勘正形（M-1 终形 §二 3·W0-1 契约套③实锚 dsh session/cancel -32601 零支持）:
    // abort=进程级终止（AcpClient.abortSession）—— 零协议 cancel 请求发送。
    // exit 事件=ack 等价 —— resolve 才置 idle（「收到 ack 才置 idle」保留）。
    // 流面即时 settle（终止后零新 update）+system 标记（W1-3 续跑标记渲染面）。
    // 中继场景（--bod·W1-3）: 打断经中继队列面排（同 msg_id 重入队·M-7）—— 客户端面语义同本形。
    const client = clientRef.current;
    doneRef.current = true;
    setMessages((prev) => settleStreaming(prev));
    setMessages((prev) => [...prev, { role: 'assistant', content: '—— 已打断（turn 终止·下一条消息自动续接会话）', isStreaming: false }]);
    if (client && client.running) {
      client.abortSession().then(() => {
        needsRebootRef.current = true;
        setRequestState('idle');
        setPhase('idle');
      });
    } else {
      setRequestState('idle');
    }
  }, []);

  // ── useChat 形补齐 (ACP 面语义化 no-op / 轻实现) ──
  // ── ②面手动切换（CEO 口谕·f1f591b 后续小件）: loadSession 实装+listSessions 出 ──
  // 旧形零实现占位（_sid 忽略→null）=TUI 切换面真身零+「没接上」体感双根因同形实锚。
  const loadSession = useCallback(async (sid: string) => {
    const client = clientRef.current;
    if (!client) return null;
    const cwd = cwdOverride ?? process.cwd();
    // 同 serve 进程 sessionResume 帧切（re-derivation 重建会话态·零旧退新起）——限本席
    // 会话族（per-seat 边界=serve 进程/profile 层·跨席=新连接新 serve 规范形·架构边界定谳）。
    const resumed = await client.resumeSession(sid, cwd);
    const newSid = resumed.sessionId ?? sid;
    sessionIdRef.current = newSid;
    setSessionId(newSid);
    // ③显示面: resume 接上后历史投影重放（session/history → replayHistoryUpdates）——
    // 服务端未 patch 面降级零历史（空列表如实·零伪造注）。
    setMessages([]);
    await replayHistory(client, newSid, cwd);
    return { messages: messagesRef.current, sessionId: newSid };
  }, [cwdOverride, replayHistory]);
  const listSessions = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return [];
    const cwd = cwdOverride ?? process.cwd();
    const list = await client.listSessions(cwd).catch(() => ({ sessions: [] }));
    return list.sessions ?? [];
  }, [cwdOverride]);
  const clearMessages = useCallback(() => {
    setMessages([]); setTodos([]);
  }, []);
  const addSystemMessage = useCallback((content: string) => {
    setMessages((prev) => [...prev, { role: 'assistant', content, isStreaming: false }]);
  }, []);
  const getSessionId = useCallback(() => sessionId, [sessionId]);
  const setModel = useCallback((_m: string) => { /* model 由 dsh 侧定 (裁决: 零本地干预) */ }, []);

  return useMemo(() => ({
    messages, send, isLoading: requestState !== 'idle', requestState, error, abort,
    sessionId: getSessionId, loadSession, listSessions, clearMessages, addSystemMessage,
    inputTokens, outputTokens, model: 'acp', setModel, todos, phase, historyLoading,
    seatBadge: bodMode ? '常驻 BOD' : null,
    readOnlyFollow: Boolean(bodMode),
  }), [messages, send, requestState, error, abort, getSessionId, loadSession, clearMessages, addSystemMessage, inputTokens, outputTokens, setModel, todos, phase, historyLoading, bodMode]);
}

// ACP_METHODS 引用保持 (re-export 面: 段 2 联调时 hook 级调用免再 import)。
export { ACP_METHODS };
