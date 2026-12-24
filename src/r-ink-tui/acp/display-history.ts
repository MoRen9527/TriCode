// ── ACP 展示历史薄层（DEM-039 T4b·件 2·勘③下修量级）──
// T3 设计卷 b7e3258b0 恢复链双轨: 服务端 replay 重建（dsh 原生·会话态）+客户端展示历史薄层（本件·UI 面）。
// 薄层铁律（三勘闭合卷·协议面）: resume 不自动回放历史给 client——客户端自维护展示历史;
// 会话态恢复职责全在服务端 replay（dsh Session 事件溯源 log）——本件零会话态持久化职责, 只管 UI 展示重建。
// 裁决①承（dprime 架构稿 D' 段 1·现役 acp-client.ts 同族）: @agentclientprotocol/sdk=refs 实锚（帧名/形对表基准）, 不引入依赖。
// C5 形承: 回填单位=turn（AcpBackfillTurn 同形）·先回填后跟 live（UX6·D2 白屏消）。
// D-46: 本件零 console 打印; 零内容面日志。
import type { AcpBackfillTurn } from '@tricode/acp-frame';

/** 展示缓冲容量缺省（与 C5 N=200 轮同族）。opts 显式 > env > 代码默认（兜底三律）。 */
export const DISPLAY_HISTORY_CAPACITY_DEFAULT = 200;

/** env 键: 展示缓冲容量（TOS 池部署面可配）。 */
export const DISPLAY_HISTORY_CAPACITY_ENV = 'TUI_ACP_DISPLAY_CAPACITY';

export function resolveDisplayCapacity(opts?: { capacity?: number }): number {
  if (opts?.capacity !== undefined && Number.isFinite(opts.capacity) && opts.capacity > 0) return Math.floor(opts.capacity);
  const raw = process.env[DISPLAY_HISTORY_CAPACITY_ENV];
  if (raw !== undefined && raw.trim() !== '' && raw.trim().toLowerCase() !== 'null') {
    const v = Number(raw);
    if (Number.isFinite(v) && v > 0) return Math.floor(v);
  }
  return DISPLAY_HISTORY_CAPACITY_DEFAULT;
}

/** 展示轮（C5 AcpBackfillTurn 同形·薄层缓冲单位）。 */
export type DisplayTurn = AcpBackfillTurn;

/**
 * 展示历史薄层——rolling 缓冲 + 三输入面（全量重建/live 增量/replay 重建）。
 * 非展示职责零触: 会话态/凭据/配置面一概不入本件。
 */
export class DisplayHistory {
  private turns: DisplayTurn[] = [];
  readonly capacity: number;

  constructor(opts?: { capacity?: number }) {
    this.capacity = resolveDisplayCapacity(opts);
  }

  get size(): number {
    return this.turns.length;
  }

  /** 只读快照（UI 渲染面消费·返回副本防外洩内态）。 */
  snapshot(): DisplayTurn[] {
    return [...this.turns];
  }

  /** 全量重建（C5 backfill 形与 replay 重建形共用入口——先回填后跟 live）。 */
  rebuild(turns: DisplayTurn[]): void {
    this.turns = [];
    this.appendAll(turns);
  }

  /** live 增量: session/update 投影（展示族收·非展示族零触·done/keepalive 类不产生展示轮）。 */
  applyLive(update: Record<string, unknown>): boolean {
    const turn = displayTurnFromUpdate(update);
    if (!turn) return false;
    this.append(turn);
    return true;
  }

  /** replay 重建: 服务端 replay 事件流（session/update 判别同族通知流）→投影→重建。 */
  rebuildFromReplay(events: Array<Record<string, unknown>>): number {
    const turns = events
      .map((e) => displayTurnFromUpdate(e))
      .filter((t): t is DisplayTurn => t !== null);
    this.rebuild(turns);
    return turns.length;
  }

  private appendAll(turns: DisplayTurn[]): void {
    for (const t of turns) this.append(t);
  }

  private append(t: DisplayTurn): void {
    this.turns.push(t);
    if (this.turns.length > this.capacity) this.turns.splice(0, this.turns.length - this.capacity);
  }
}

/**
 * session/update → 展示轮投影（薄层判别面）。
 * 展示族: agent_message_chunk / user_message_chunk / tool_call / tool_call_update（文本面入轮）;
 * 非展示族（relay_queued/done/keepalive/read 等控制面）→ null 零触。
 * update 形（现役族同构）: {sessionUpdate: string, ...}; 文本面取 text 字段（chunk 增量按独立轮计——
 * UI 并流归 UI 层, 薄层只保序保真）。
 */
export function displayTurnFromUpdate(update: Record<string, unknown>): DisplayTurn | null {
  const kind = String(update.sessionUpdate ?? '');
  const DISPLAY_KINDS = new Set(['agent_message_chunk', 'user_message_chunk', 'tool_call', 'tool_call_update']);
  if (!DISPLAY_KINDS.has(kind)) return null;
  const text = typeof update.text === 'string' ? update.text : '';
  const msgId = typeof update.msgId === 'string' && update.msgId !== '' ? update.msgId : `disp-${Math.random().toString(36).slice(2, 10)}`;
  const role = kind === 'user_message_chunk' ? 'user' : 'agent';
  const turn: DisplayTurn = { msgId, role, text };
  if (typeof update.at === 'string' && update.at !== '') turn.at = update.at;
  return turn;
}
