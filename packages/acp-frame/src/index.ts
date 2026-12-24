// ── @tricode/acp-frame（DEM-055 P2.5 三批·acp-client 抽包·CTO 划界卷 60fda5dfe）──// 原体自 TriCode src/r-ink-tui/acp/acp-client.ts 逐字迁（529 行·2026-12-24·零行为变更）——// A2 同形迁移纪律：溯源头注释+消费面改线+全量守门零回归+第二宿主冒烟。// 依赖方向裁（CTO）：主消费方=TriCode r-ink-tui 5 文件——仓边界=TriCode（拒底仓反向依赖上层仓）。// 职责分域：本包=ACP newline-delimited JSON-RPC 帧层（与 @tricompany/protocol-adapter wire 转换分域不混）。// ── ACP (Agent Client Protocol) stdio client · dsh --profile acp 子进程面 ──
// D' 段 1 (架构稿 docs/execution/dprime-tui-acp-architecture-20261020.md):
//  - 裁决①: 不引入 @agentclientprotocol/sdk —— newline-delimited JSON-RPC 帧层自写
//    (5 请求 + 1 通知 + session/close 附加, ~200 行)。
//  - 帧形: 请求 {jsonrpc:"2.0",id,method,params} / 响应 {jsonrpc,id,result|error}
//    / 通知 {jsonrpc,method,params} (无 id)。行分隔, 每行一帧。
//  - D-46: 本文件零 console 打印; debug 观察面由调用方注入 debug() 且只记
//    method + sessionId + update 类型, 零内容面零凭据面。
//  - 零模型调用 (段 1): 真实 dsh 联调属段 2, 本文件只管进程与帧。
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

/** ACP method 名集中定义 —— 段 2 对真 dsh 联调时如帧名有出入, 改这一处。 */
export const ACP_METHODS = {
  initialize: 'initialize',
  sessionList: 'session/list',
  sessionNew: 'session/new',
  sessionResume: 'session/resume',
  sessionPrompt: 'session/prompt',
  sessionClose: 'session/close',
  /** DEM-054 ③显示面: dsh-acp 扩展方法（薄层 patch 面·服务端未 patch 面 -32601 →调用方降级）。 */
  sessionHistory: 'session/history',
} as const;

/** 唯一通知 method: SessionNotification{sessionId, update{sessionUpdate 判别}}。 */
export const ACP_NOTIFICATION_METHOD = 'session/update';

// ── C5 历史回填协议（客户端端·W1-2 fixture 形对表·服务端环形缓冲=W2 中继面）──
// 接入时序: backfill_request → 中继返 {turns:[...]}（按轮计·N=200 轮 env 可配·v1.0 裁③
// 修正）→ 渲染毕 subscribe live（先回填后跟 live·UX6·D2 白屏消）。
export const ACP_RELAY_METHODS = {
  backfillRequest: 'backfill_request',
  subscribe: 'subscribe',
} as const;

export interface AcpBackfillTurn {
  msgId: string;
  role: string;
  text: string;
  at?: string;
  /** M-7 重投标记: 该轮曾被打断后重入队（requeue 面·与 F-N2 去重区分）。 */
  interruptedRetry?: boolean;
}

// ── C9 入队回执通知判别名（W1 fixture 形·中继 W2 按此发）──
// 中继收到 prompt（排队态）→ 先发 session/update{sessionUpdate:'relay_queued',
// position:N, msgId} → turn 开始 → 正常 update 流。
export const ACP_RELAY_QUEUED_UPDATE = 'relay_queued';

/** M-7 客户端面: msg_id 客户端生成·中继不重造（同 msg_id 异内容 409·重投带标记）。 */
export function newMsgId(): string {
  return randomUUID();
}

/** prompt 为长跑请求 (等 settlement), 硬超时给长窗; 其余请求走缺省。 */
export const ACP_PROMPT_TIMEOUT_MS = 15 * 60_000;
export const ACP_DEFAULT_TIMEOUT_MS = 60_000;

/** stderr 环形捕获上限 (架构稿: 4KB)。 */
export const ACP_STDERR_TAIL_BYTES = 4 * 1024;

export interface AcpClientOptions {
  /** 可执行名; 缺省 env DSH_BIN ?? 'dsh'。 */
  command?: string;
  /** 缺省 ['--profile', 'acp']。 */
  args?: string[];
  /** 子进程 cwd; 缺省 process.cwd() (TUI 默认操作用户 cwd, slug 天然隔离)。 */
  cwd?: string;
  /** 请求硬超时缺省值。 */
  requestTimeoutMs?: number;
  /** prompt 长跑硬超时 (缺省 ACP_PROMPT_TIMEOUT_MS); 可注入短值测试。 */
  promptTimeoutMs?: number;
  /** D-46 debug 观察面: 只应记 method/sessionId/update 类型。 */
  debug?: (line: string) => void;
  /** Windows 缺省 true（npm shim=.cmd·Node22 无 shell spawn 拒——经 cmd /c 解析）; 测试注入形传 false。 */
  shell?: boolean;
  /** C3（W1-3·B10-2 裁①）: 传输层注入形（socket 等）——缺省 null=stdio 现役形零行为变化。 */
  transport?: AcpTransport;
}

// ── C3 传输层抽象（W1-3·B10-2 裁① socket=WebSocket·127.0.0.1 同构）──
// stdio 现有实现保留（AcpClient 内建链·缺省零变化）；WebSocketTransport=中继面新实现
// （--bod·loopback 窄面+B1 token 门首帧注入点）。帧形=newline-delimited JSON-RPC 行
// （与 stdio 同构·writeLine 收已序列化行含 \n）。
export interface AcpTransport {
  start(handlers: {
    onLine: (line: string) => void;
    onExit: (code: number | null, err?: Error) => void;
  }): void;
  /** 写一行（调用方保证含尾 \n）。不活跃态=throw（client 层折 AcpClientError）。 */
  writeLine(line: string): void;
  /** 优雅收尾（宽限后强断）。 */
  dispose(graceMs: number): Promise<void>;
  /** C1 勘正形进程级/连接级 abort（exit=ack 等价·resolve 时 handlers.onExit 已可达）。 */
  abortSession(graceMs: number): Promise<void>;
  readonly running: boolean;
  /** 错误诊断尾（socket 面=空串）。 */
  readonly stderrTail: string;
}

interface PendingEntry {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class AcpClientError extends Error {
  /** 机器可读分类: 'timeout' | 'exited' | 'spawn' | 'protocol'。 */
  code: string;
  /** 进程 stderr 尾部 (≤4KB) —— 仅随 error 对象走 UI 展示, 不进日志。 */
  stderrTail?: string;
  constructor(message: string, code: string, stderrTail?: string) {
    super(message);
    this.name = 'AcpClientError';
    this.code = code;
    this.stderrTail = stderrTail;
  }
}

interface JsonRpcRequest { jsonrpc: '2.0'; id: number; method: string; params?: unknown }
interface JsonRpcResponse { jsonrpc: '2.0'; id: number; result?: unknown; error?: { code: number; message: string; data?: unknown } }
interface JsonRpcNotification { jsonrpc: '2.0'; method: string; params?: unknown }

type JsonRpcFrame = JsonRpcRequest | JsonRpcResponse | JsonRpcNotification;

/** 客户端请求形 (帧形锚·架构稿 §二): 五请求参数/result 投影。 */
export interface AcpInitializeParams { protocolVersion: number; clientInfo: { name: string; version: string } }
export interface AcpSessionSummary { sessionId: string; updatedAt?: string }
export interface AcpPromptContentBlock { type: 'text'; text: string }

export class AcpClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private readonly pending = new Map<number, PendingEntry>();
  private nextId = 1;
  private stderrTail = '';
  private exited = false;
  private started = false;
  private notificationHandler: ((params: { sessionId: string; update: Record<string, unknown> }) => void) | null = null;
  private exitHandler: ((code: number | null) => void) | null = null;

  readonly command: string;
  readonly args: string[];
  readonly cwd: string;
  private readonly requestTimeoutMs: number;
  private readonly promptTimeoutMs: number;
  private readonly shell: boolean;
  private readonly debug: (line: string) => void;
  private readonly extTransport: AcpTransport | null;

  constructor(opts: AcpClientOptions = {}) {
    this.command = opts.command ?? process.env.DSH_BIN ?? 'dsh';
    this.args = opts.args ?? ['--profile', 'acp'];
    this.cwd = opts.cwd ?? process.cwd();
    this.requestTimeoutMs = opts.requestTimeoutMs ?? ACP_DEFAULT_TIMEOUT_MS;
    this.promptTimeoutMs = opts.promptTimeoutMs ?? ACP_PROMPT_TIMEOUT_MS;
    this.shell = opts.shell ?? process.platform === 'win32';
    this.debug = opts.debug ?? (() => {});
    this.extTransport = opts.transport ?? null;
  }

  get running(): boolean {
    if (this.extTransport) return !this.exited;
    return this.child !== null && !this.exited && this.child.exitCode === null;
  }

  /** 进程 stderr 尾部 (≤4KB) —— 错误诊断面。 */
  get stderrTailContent(): string {
    if (this.extTransport) return this.extTransport.stderrTail;
    return this.stderrTail;
  }

  onNotification(fn: (params: { sessionId: string; update: Record<string, unknown> }) => void): void {
    this.notificationHandler = fn;
  }

  onExit(fn: (code: number | null) => void): void {
    this.exitHandler = fn;
  }

  /** spawn 子进程并接管 stdout 帧流 / stderr 尾部捕获 / exit 清理。 */
  start(): void {
    const transport = this.extTransport;
    if (transport) {
      // C3 注入形: 传输层启动（socket 等）——帧流经 onLine→handleLine·exit→handleExit。
      if (this.started) throw new AcpClientError('already started', 'protocol');
      this.started = true;
      this.exited = false;
      transport.start({
        onLine: (line) => this.handleLine(line),
        onExit: (code, err) => this.handleExit(code, err ? new AcpClientError(`transport error: ${err.message}`, 'spawn', transport.stderrTail) : undefined),
      });
      return;
    }
    if (this.child) throw new AcpClientError('already started', 'protocol');
    let child: ChildProcessWithoutNullStreams;
    try {
      // Windows: npm shim 是 .cmd——Node22 无 shell spawn 拒 .cmd（CVE-2024-27980）——缺省经 cmd /c 解析 shim（args 常量形无注入面·POSIX/测试注入形 shell=false 零行为变化）
      child = spawn(this.command, this.args, { cwd: this.cwd, stdio: ['pipe', 'pipe', 'pipe'], shell: this.shell });
    } catch (err) {
      throw new AcpClientError(`spawn failed: ${(err as Error).message}`, 'spawn');
    }
    child.on('error', (err) => {
      // spawn 失败 (ENOENT 等) 以 error 事件形态到达 —— 折进统一 fail 路径。
      this.handleExit(null, new AcpClientError(`spawn error: ${err.message}`, 'spawn'));
    });
    this.child = child;
    this.exited = false;

    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => this.handleLine(line));
    rl.on('close', () => { /* exit 事件统一收口 */ });

    child.stderr.on('data', (chunk: Buffer) => {
      // 环形尾部: 只保最后 4KB (架构稿 stderr 捕获 4KB 上限)。
      this.stderrTail = (this.stderrTail + chunk.toString('utf8')).slice(-ACP_STDERR_TAIL_BYTES);
    });

    child.on('exit', (code) => this.handleExit(code));
  }

  /** 载荷帧 → 传输行 (newline-delimited; 零内容面日志责任在调用方 debug)。 */
  private writeFrame(frame: JsonRpcFrame): void {
    if (this.extTransport) {
      if (this.exited) throw new AcpClientError('transport not running', 'exited', this.stderrTailContent);
      this.extTransport.writeLine(JSON.stringify(frame) + '\n');
      return;
    }
    const child = this.child;
    if (!child || this.exited) throw new AcpClientError('child process not running', 'exited', this.stderrTail);
    child.stdin.write(JSON.stringify(frame) + '\n');
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let frame: JsonRpcFrame;
    try {
      frame = JSON.parse(trimmed) as JsonRpcFrame;
    } catch {
      // 非 JSON 行 (横幅/日志混流) —— 静默忽略, 不进 pending 语义。
      return;
    }
    if (!frame || typeof frame !== 'object') return;

    if ('id' in frame && typeof (frame as JsonRpcResponse).id === 'number' && !('method' in frame)) {
      const res = frame as JsonRpcResponse;
      const entry = this.pending.get(res.id);
      if (!entry) return; // 未知 id (超时后迟到响应) —— 丢弃。
      this.pending.delete(res.id);
      clearTimeout(entry.timer);
      if (res.error) {
        entry.reject(new AcpClientError(`rpc error ${res.error.code}: ${res.error.message}`, 'protocol'));
      } else {
        entry.resolve(res.result);
      }
      return;
    }

    if ('method' in frame && !('id' in frame)) {
      const notif = frame as JsonRpcNotification;
      if (notif.method === ACP_NOTIFICATION_METHOD) {
        const params = (notif.params ?? {}) as { sessionId?: string; update?: Record<string, unknown> };
        const update = params.update ?? {};
        // D-46: 只出 update 类型判别, 零内容面。
        this.debug(`acp notify update=${String(update.sessionUpdate ?? 'unknown')} sessionId=${params.sessionId ?? ''}`);
        this.notificationHandler?.({ sessionId: params.sessionId ?? '', update });
      }
      // 其余通知 method: 忽略 (5 请求+1 通知形之外前向兼容)。
    }
  }

  private handleExit(code: number | null, spawnError?: AcpClientError): void {
    if (this.exited) return;
    this.exited = true;
    const err = spawnError ?? new AcpClientError(`child exited (code=${code})`, 'exited', this.stderrTail);
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
    this.exitHandler?.(code);
  }

  /**
   * JSON-RPC 请求 + 硬超时。timeoutMs=0 表示不限 (仍受 exit 清理保护)。
   * D-46: debug 只记 method。
   */
  async request<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    // C3: transport 注入形活性=未 exited（连接态由 writeLine 守卫）·stdio 形活性=child 在且未 exited。
    const active = this.extTransport ? !this.exited : Boolean(this.child) && !this.exited;
    if (!active) throw new AcpClientError('child process not running', 'exited', this.stderrTailContent);
    const id = this.nextId++;
    const frame: JsonRpcRequest = { jsonrpc: '2.0', id, method, params };
    const timeout = timeoutMs ?? this.requestTimeoutMs;
    this.debug(`acp request method=${method} id=${id}`);
    return new Promise<T>((resolve, reject) => {
      const entry: PendingEntry = { resolve: resolve as (v: unknown) => void, reject, timer: undefined as unknown as NodeJS.Timeout };
      if (timeout > 0) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new AcpClientError(`request timeout after ${timeout}ms: ${method}`, 'timeout', this.stderrTail));
        }, timeout);
      } else {
        // timeoutMs=0 仍占位一个 timer 形状 (永不触发), 简化 entry 生命周期。
        entry.timer = setTimeout(() => {}, 2 ** 31 - 1);
      }
      this.pending.set(id, entry);
      try {
        this.writeFrame(frame);
      } catch (err) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        reject(err as Error);
      }
    });
  }

  // ── 五请求薄封装 (帧形锚: 架构稿 §二) ──

  initialize(params: AcpInitializeParams): Promise<unknown> {
    return this.request(ACP_METHODS.initialize, params);
  }

  /** result 形: { sessions: AcpSessionSummary[] } (段 2 对真 dsh 校形)。 */
  listSessions(cwd: string): Promise<{ sessions?: AcpSessionSummary[] }> {
    return this.request(ACP_METHODS.sessionList, { cwd });
  }

  newSession(cwd: string): Promise<{ sessionId?: string }> {
    return this.request(ACP_METHODS.sessionNew, { cwd, mcpServers: [] });
  }

  resumeSession(sessionId: string, cwd: string): Promise<{ sessionId?: string }> {
    return this.request(ACP_METHODS.sessionResume, { sessionId, cwd, mcpServers: [] });
  }

  /** prompt: ContentBlock 数组载荷; settlement 走 response stopReason (无 idle 猜测)。
   *  超时=构造 promptTimeoutMs (缺省 15min 长窗), 不经此硬编码覆盖。 */
  prompt(sessionId: string, prompt: AcpPromptContentBlock[]): Promise<{ stopReason?: string }> {
    return this.request(ACP_METHODS.sessionPrompt, { sessionId, prompt }, this.promptTimeoutMs);
  }

  /** 裁决③: 正常退出 close —— P0' 实证 close 后段仍 resumable。 */
  closeSession(sessionId: string): Promise<unknown> {
    return this.request(ACP_METHODS.sessionClose, { sessionId }).catch(() => undefined);
  }

  /** DEM-054 ③显示面: 会话历史拉取（dsh-acp session/history 扩展·薄层 patch 链同族）。
   *  响应 updates=session/update params 判别族（live 通知同形·投影序=事件 seq 单调）;
   *  nextOffset=事件超页时分页游标（缺省 length=服务端 4096 事件页）。
   *  服务端未 patch 面=-32601 method not found → 调用方降级零历史（boot 链零炸）。 */
  sessionHistory(sessionId: string, cwd?: string, offset?: number): Promise<{ updates?: Array<Record<string, unknown>>; nextOffset?: number }> {
    return this.request(ACP_METHODS.sessionHistory, {
      sessionId,
      ...(cwd !== undefined ? { cwd } : {}),
      ...(offset !== undefined ? { offset } : {}),
    });
  }

  // ── C5/M-7 中继面扩展（W1 fixture 形对表·服务端=W2 中继面）──

  /** C5: 历史回填请求（按轮计·limit 缺省=中继 env 配置形 N=200 轮）。 */
  backfillTurns(limit?: number): Promise<{ turns: AcpBackfillTurn[] }> {
    return this.request(ACP_RELAY_METHODS.backfillRequest, { ...(limit !== undefined ? { limit } : {}) });
  }

  /** C5: 回填渲染毕 subscribe live（先回填后跟·live 流经 session/update 通知）。 */
  subscribeLive(): Promise<unknown> {
    return this.request(ACP_RELAY_METHODS.subscribe, {});
  }

  /** M-7: 中继面 prompt（msg_id 客户端生成·params 扩展字段 relayMsgId·中继不重造）。
   *  重投形（上次被打断件重入队·M-7）: interruptedRetry=true 带标记。 */
  relayPrompt(sessionId: string, prompt: AcpPromptContentBlock[], msgId: string, interruptedRetry?: boolean): Promise<{ stopReason?: string }> {
    return this.request(ACP_METHODS.sessionPrompt, {
      sessionId,
      prompt,
      relayMsgId: msgId,
      ...(interruptedRetry ? { interruptedRetry: true } : {}),
    }, this.promptTimeoutMs);
  }

  /** 优雅收尾: close(尽力) → 短宽限 → kill。进程边界兜底, 段不删历史。 */
  async dispose(graceMs = 1500): Promise<void> {
    if (this.extTransport) {
      await this.extTransport.dispose(graceMs);
      return;
    }
    const child = this.child;
    if (!child || this.exited) return;
    try { child.stdin.end(); } catch { /* already gone */ }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
        resolve();
      }, graceMs);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    this.handleExit(child.exitCode);
  }

  /**
   * C1 勘正形（M-1 终形 §二 3·W0-1 契约套③实锚 dsh session/cancel -32601 零支持）:
   * abort=进程级终止 —— 零协议 cancel 请求发送（发了也是 -32601 死信）。
   * resolve=exit 事件已到（ack 等价）—— 调用方（useAcpSession.abort）收到 resolve
   * 才置 idle（「收到 ack 才置 idle」语义保留·ack=进程 exit 等价形）。
   * 会话段不删（dsh 侧 persist·resume 续接=P3 实证）—— 客户端 reboot 链由 hook 层承担。
   */
  abortSession(graceMs = 2000): Promise<void> {
    if (this.extTransport) {
      return this.extTransport.abortSession(graceMs);
    }
    const child = this.child;
    if (!child || this.exited) return Promise.resolve();
    return new Promise<void>((resolve) => {
      if (child.exitCode !== null) { this.handleExit(child.exitCode); resolve(); return; }
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
      }, graceMs);
      child.once('exit', (code) => { clearTimeout(timer); this.handleExit(code); resolve(); });
      try { child.kill(); } catch { /* already gone */ resolve(); }
    });
  }
}

// ── C3: WebSocket 传输实现（W1-3·B10-2 裁① socket=WebSocket）──
// loopback 窄面（127.0.0.1·中继侧 W2 建面）——内置 WebSocket（node:22 globalThis·零新依赖）。
// 帧通道=newline-delimited JSON-RPC 行（与 stdio 同构·行缓冲拼接跨帧半行）。
// B1 token 门=连接即发首帧 auth（{type:'auth',token} 预留形·中继侧 W2 定形——W1 客户端
// 注入点已备·不带 token=不发 auth 帧零行为）。
export class WebSocketTransport implements AcpTransport {
  private ws: WebSocket | null = null;
  private closed = false;
  private lineBuf = '';
  /** B10-③②（TOS 统一 TUI 实锚 2026-12-14）：CONNECTING 态行缓冲——boot 链 initialize
   *  在 ws.open 前即 writeLine（AcpClient.request 微任务同步面）→旧形 'transport not
   *  running' 确定性炸（auth 首帧序仍保：onopen 先 auth 后 flush）。 */
  private pendingLines: string[] = [];
  constructor(private readonly url: string, private readonly authToken?: string) {}

  get running(): boolean {
    return this.ws !== null && !this.closed && this.ws.readyState === 1;
  }

  get stderrTail(): string {
    return '';
  }

  start(handlers: { onLine: (line: string) => void; onExit: (code: number | null, err?: Error) => void }): void {
    if (this.ws) throw new AcpClientError('already started', 'protocol');
    if (typeof WebSocket === 'undefined') {
      handlers.onExit(null, new AcpClientError('WebSocket unavailable in this runtime', 'spawn'));
      return;
    }
    const ws = new WebSocket(this.url);
    this.ws = ws;
    this.closed = false;
    this.lineBuf = '';
    this.pendingLines = [];
    ws.onopen = () => {
      if (this.authToken) {
        try { ws.send(JSON.stringify({ type: 'auth', token: this.authToken }) + '\n'); } catch { /* close 随附 */ }
      }
      for (const line of this.pendingLines) {
        try { ws.send(line); } catch { /* close 随附 */ }
      }
      this.pendingLines = [];
    };
    ws.onmessage = (ev: MessageEvent) => {
      const text = typeof ev.data === 'string' ? ev.data : '';
      this.lineBuf += text;
      let idx: number;
      while ((idx = this.lineBuf.indexOf('\n')) >= 0) {
        const line = this.lineBuf.slice(0, idx);
        this.lineBuf = this.lineBuf.slice(idx + 1);
        if (line.trim()) handlers.onLine(line);
      }
    };
    ws.onclose = (ev: CloseEvent) => {
      if (this.closed) return;
      this.closed = true;
      handlers.onExit(typeof ev?.code === 'number' ? ev.code : null);
    };
    ws.onerror = () => { /* close 事件随附——onclose 统一收口（零双投） */ };
  }

  writeLine(line: string): void {
    const ws = this.ws;
    if (!ws || this.closed) {
      throw new AcpClientError('transport not running', 'exited', this.stderrTail);
    }
    if (ws.readyState === 0) {
      // CONNECTING：缓冲待 onopen flush（auth 首帧序由 onopen 保）
      this.pendingLines.push(line);
      return;
    }
    if (ws.readyState !== 1) {
      throw new AcpClientError('transport not running', 'exited', this.stderrTail);
    }
    ws.send(line);
  }

  async dispose(graceMs = 1500): Promise<void> {
    const ws = this.ws;
    if (!ws || this.closed) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try { ws.close(); } catch { /* already gone */ }
        resolve();
      }, graceMs);
      ws.addEventListener('close', () => { clearTimeout(timer); resolve(); }, { once: true });
      try { ws.close(); } catch { /* already gone */ }
    });
    this.closed = true;
  }

  /** C1 勘正形 socket 面：abort=即断连接（exit 事件=ack 等价）——打断排队语义在中继侧队列面。 */
  async abortSession(_graceMs = 0): Promise<void> {
    const ws = this.ws;
    if (!ws || this.closed) return;
    await new Promise<void>((resolve) => {
      ws.addEventListener('close', () => resolve(), { once: true });
      try { ws.close(); } catch { /* already gone */ resolve(); }
    });
    this.closed = true;
  }
}
