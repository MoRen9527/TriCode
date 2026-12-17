// ── ACP 恢复链客户端配合·replay 接回状态机（DEM-039 T4b·件 4 客户端侧）──
// T3 设计卷 b7e3258b0: 双轨=服务端 replay 重建（dsh 原生·非本件面）+客户端薄层接回（本件·配合面）。
// 接回序（勘③·非纯 resume 句柄形）: 崩溃检测→重连→session/resume（sessionId 保持）→replay 事件流拉取
//   →薄层重建（DisplayHistory.rebuildFromReplay）→subscribe live→恢复确认回执（onRejoined）。
// C5 形承: replay 重建与 backfill 在客户端侧同族（拉历史→重建→跟 live）——replay=rejoin 场景的 backfill 同构面。
// 注入形族（RoundRunnerIo 同构）: 四步全注入（connect/resume/fetchReplay/subscribeLive）——核心零 IO 零 console（D-46）。
// 白盒配合面: T4 门禁案 2 replay 重建案=onRejoined 回执携 turns（会话态全等断言消费）+案 4 守护自愈案端到端。
import type { DisplayTurn } from './display-history.js';

export type RejoinState =
  | 'attached'
  | 'degraded'
  | 'rejoining'
  | 'rebuilt'
  | 'live_resumed'
  | 'give_up';

/** 四步注入面（IO 层宿主承担·状态机纯核）。 */
export interface RejoinIo {
  /** 建连接（新 client/transport——崩溃后原进程句柄作废）。失败 throw。 */
  connect(sessionId: string): Promise<void>;
  /** resume 接回（sessionId 保持·服务端据此挂 replay 源）。失败 throw。 */
  resume(sessionId: string): Promise<void>;
  /** replay 事件流拉取（服务端 replay 重建=事件溯源 log 重放·dsh 原生）。失败 throw。 */
  fetchReplay(sessionId: string): Promise<Array<Record<string, unknown>>>;
  /** subscribe live（回填毕跟 live·C5 UX6 同序）。失败 throw。 */
  subscribeLive(sessionId: string): Promise<void>;
}

export interface RejoinCallbacks {
  /** 恢复确认回执（门禁案 2 配合面: turns=薄层重建轮集·消费方做会话态全等断言）。 */
  onRejoined?(sessionId: string, turns: DisplayTurn[]): void;
  /** 状态迁移观察面（只迁移动作面·零内容面——D-46 同族）。 */
  onStateChange?(from: RejoinState, to: RejoinState): void;
}

export interface RejoinOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  /** 重试等待注入（测试形·缺省 setTimeout）。 */
  delay?: (ms: number) => Promise<void>;
}

const RETRIES_DEFAULT = 3;
const RETRY_DELAY_DEFAULT = 2_000;

export class RejoinController {
  private state: RejoinState = 'attached';
  private retries = 0;
  private readonly io: RejoinIo;
  private readonly cb: RejoinCallbacks;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly delay: (ms: number) => Promise<void>;

  constructor(io: RejoinIo, callbacks: RejoinCallbacks = {}, opts: RejoinOptions = {}) {
    this.io = io;
    this.cb = callbacks;
    this.maxRetries = opts.maxRetries ?? RETRIES_DEFAULT;
    this.retryDelayMs = opts.retryDelayMs ?? RETRY_DELAY_DEFAULT;
    this.delay = opts.delay ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get current(): RejoinState {
    return this.state;
  }

  get attemptCount(): number {
    return this.retries;
  }

  private to(next: RejoinState): void {
    const from = this.state;
    this.state = next;
    this.cb.onStateChange?.(from, next);
  }

  /** 崩溃/失联检测入口（transport onExit/探针失联调用）。 */
  markDegraded(): void {
    if (this.state === 'give_up') return;
    this.to('degraded');
  }

  /**
   * 接回主序: degraded→rejoining→(resume→fetchReplay→rebuild→subscribeLive)→live_resumed。
   * 任一步失败→degraded 重试; 重试翻转 maxRetries→give_up 终态（守护自愈外层接管·件 4 daemon 侧）。
   * 返回: live_resumed=true 携回执（onRejoined 已发）; give_up=false。
   */
  async rejoin(sessionId: string): Promise<{ ok: boolean; turns?: DisplayTurn[] }> {
    if (this.state !== 'degraded') return { ok: false };
    while (this.retries <= this.maxRetries) {
      this.retries += 1;
      try {
        this.to('rejoining');
        await this.io.connect(sessionId);
        await this.io.resume(sessionId);
        const events = await this.io.fetchReplay(sessionId);
        const turns = this.historyBridge
          ? this.historyBridge(events)
          : [];
        this.to('rebuilt');
        await this.io.subscribeLive(sessionId);
        this.to('live_resumed');
        this.retries = 0;
        this.cb.onRejoined?.(sessionId, turns);
        return { ok: true, turns };
      } catch {
        this.to('degraded');
        if (this.retries > this.maxRetries) break;
        await this.delay(this.retryDelayMs);
      }
    }
    this.to('give_up');
    return { ok: false };
  }

  /** 薄层重建委托（装配层注入: events→DisplayHistory.rebuildFromReplay→snapshot 轮集）。
   *  未绑=rejoin 走通但回执 turns=[]（薄层装配缺位如实·不伪装）。 */
  bindHistoryBridge(build: (events: Array<Record<string, unknown>>) => DisplayTurn[]): void {
    this.historyBridge = build;
  }

  private historyBridge: ((events: Array<Record<string, unknown>>) => DisplayTurn[]) | null = null;
}
