// ── SshTransport — ACP serve over ssh 直跑传输层（TUI 先行接通·CEO mid-turn 令）──
// 链路: 本机 TUI → ssh <user>@<host> "cd /srv/fleet && /srv/fleet/dsh22-current --profile acp-<seat>"
//   → TOS serve（stdio 行协议 JSON-RPC·ssh 子进程 stdin/stdout 天然穿透）
// C3 传输抽象实现（acp-client.ts AcpTransport 同构·WebSocketTransport 先例同族）:
//   start(onLine/onExit) · writeLine · dispose(graceMs) · abortSession(graceMs) · running · stderrTail
// 生命周期=客户端连接生命周期（客户端断=serve 退·「一会话一进程」——SDE 接缝规格①）
// 许可面: authorized_keys 零 command= 强制限制（SDE 活体勘定·本 session 施工即此通道数百次实锚）
// 值面纪律（D-46 同族）: stderr 环形 ≤4KB 仅诊断面·零 console·零内容面日志。
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { AcpTransport } from '@tricode/acp-frame';

/** stderr 环形捕获上限（acp-client 同形 4KB）。 */
const STDERR_TAIL_BYTES = 4 * 1024;

export interface SshTransportOptions {
  /** ssh 目标主机（IP 或 ssh config Host 别名——CEO 面=TOS ip/别名）。 */
  host: string;
  /** ssh 用户（TOS=fleet）。 */
  user?: string;
  /** acp profile 席名（acp-<seat>）。 */
  seat: string;
  /** 远端 serve 路径（TOS 符链名位）。 */
  remoteDsh?: string;
  /** 远端 serve cwd（命令串内 cd·SDE 接缝③ 最稳形）。 */
  remoteCwd?: string;
  /** host 侧会话 cwd（session/new+resume params 面——缺省 /srv/fleet·app 层透传 useAcpSession options.cwd）。 */
  cwd?: string;
  /** ssh 可执行（缺省 'ssh'——CEO 本机 PATH/ssh config 别名面）。 */
  sshBin?: string;
  /** 额外 ssh 参数（-o BatchMode=yes 等注入点）。 */
  extraArgs?: string[];
}

export class SshTransport implements AcpTransport {
  private child: ChildProcessWithoutNullStreams | null = null;
  private exited = false;
  private stderrBuf = '';
  private readonly host: string;
  private readonly user: string;
  private readonly seat: string;
  private readonly remoteDsh: string;
  private readonly remoteCwd: string;
  private readonly sshBin: string;
  private readonly extraArgs: string[];

  constructor(opts: SshTransportOptions) {
    this.host = opts.host;
    this.user = opts.user ?? 'fleet';
    this.seat = opts.seat;
    this.remoteDsh = opts.remoteDsh ?? '/srv/fleet/dsh22-current';
    this.remoteCwd = opts.remoteCwd ?? '/srv/fleet';
    this.sshBin = opts.sshBin ?? 'ssh';
    this.extraArgs = opts.extraArgs ?? [];
  }

  get running(): boolean {
    return this.child !== null && !this.exited && this.child.exitCode === null;
  }

  get stderrTail(): string {
    return this.stderrBuf;
  }

  /** 远端命令串（cwd=远端 shell cd 形·SDE 接缝③ 最稳形）。 */
  remoteCommand(): string {
    return `cd ${this.remoteCwd} && ${this.remoteDsh} --profile acp-${this.seat}`;
  }

  start(handlers: { onLine: (line: string) => void; onExit: (code: number | null, err?: Error) => void }): void {
    const args = [...this.extraArgs, `${this.user}@${this.host}`, this.remoteCommand()];
    this.child = spawn(this.sshBin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    this.exited = false;
    const rl = createInterface({ input: this.child.stdout });
    rl.on('line', (line) => {
      if (line.trim() !== '') handlers.onLine(line);
    });
    this.child.stderr.on('data', (d: Buffer) => {
      this.stderrBuf = (this.stderrBuf + d.toString()).slice(-STDERR_TAIL_BYTES);
    });
    this.child.on('exit', (code) => {
      this.exited = true;
      handlers.onExit(code);
    });
    this.child.on('error', (err) => {
      this.exited = true;
      handlers.onExit(null, err);
    });
  }

  /** 写一行（调用方保证含尾 \n——acp-client writeLine 同形）。 */
  writeLine(line: string): void {
    if (!this.child || !this.running) {
      throw new Error('ssh transport not running');
    }
    this.child.stdin.write(line);
  }

  /** 优雅收尾（宽限后强杀——ssh 子进程 kill=远端 serve 随断·一会话一进程生命周期形）。 */
  async dispose(graceMs: number): Promise<void> {
    const c = this.child;
    if (!c || this.exited) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        try { c.kill('SIGKILL'); } catch { /* 已退 */ }
        resolve();
      }, graceMs);
      c.once('exit', () => { clearTimeout(t); resolve(); });
      try { c.kill(); } catch { /* 已退 */ }
    });
  }

  /** 连接级 abort（exit=ack 等价·C1 勘正形同构）。 */
  async abortSession(graceMs: number): Promise<void> {
    await this.dispose(graceMs);
  }
}
