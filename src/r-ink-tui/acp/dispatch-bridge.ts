// ── ACP 派发桥（DEM-054 投递/寻址接 acp 池 14 席·CTO 四约束正形）──
// 桥=客户端面（CTO 其二）: 拉起 dsh22 --profile acp-<seat>（serve 按需形——每投递一进程·
// 无客户端 EOF 即退=v3 机理·禁常驻 pid 假说零探测零 pid 文件）→ initialize →
// session/list{cwd} → 有段 resume 最新 / 无段 new → session/prompt(message) →
// agent_message_chunk 收集=reply → close → EOF（serve 随退）。
// 寻址映射归 executor 侧（TriCompany roster 真源同仓）——本件=纯协议执行者（收 profile 名）。
// D-46: 值面零打印（stderr 诊断尾=协议级错误摘要·零消息正文回显审计面）。
// 用法:
//   node dispatch-bridge.js --profile acp-full-stack-developer \
//        [--message "text" | stdin] [--cwd /srv/fleet] [--dsh-bin /srv/fleet/dsh22-current]
//        [--timeout-ms 270000]
// 回执: stdout 一行 JSON {ok, reply?, sessionId?, stopReason?, error?}——exit ok?0:1。
import { AcpClient, AcpClientError } from './acp-client.js';
import type { AcpUpdate } from './session-mapping.js';

interface BridgeArgs {
  profile: string;
  message: string;
  cwd: string;
  dshBin: string;
  timeoutMs: number;
}

function parseArgs(argv: string[]): BridgeArgs {
  const get = (k: string): string | undefined => {
    const i = argv.indexOf(k);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
  };
  const profile = get('--profile');
  if (!profile || !/^acp-[A-Za-z0-9_-]+$/.test(profile)) {
    throw new Error('usage: --profile acp-<seat> required (name must match /^acp-[A-Za-z0-9_-]+$/)');
  }
  const message = get('--message') ?? '';
  return {
    profile,
    message: message !== '' ? message : '',
    cwd: get('--cwd') ?? '/srv/fleet',
    dshBin: get('--dsh-bin') ?? process.env.TCOS_ACP_DSH_BIN ?? '/srv/fleet/dsh22-current',
    timeoutMs: Number(get('--timeout-ms') ?? process.env.TCOS_ACP_PROMPT_TIMEOUT_MS ?? 270_000),
  };
}

async function readStdinIfEmpty(message: string): Promise<string> {
  if (message !== '') return message;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf-8').trim();
  if (text === '') throw new Error('--message or stdin required');
  return text;
}

/** agent_message_chunk 文本收集（reply 面·tool/thought 零触）。 */
function collectReply(updates: AcpUpdate[]): string {
  return updates
    .filter((u) => u && u.sessionUpdate === 'agent_message_chunk')
    .map((u) => (typeof u.content?.text === 'string' ? u.content.text : ''))
    .join('');
}

async function main(): Promise<number> {
  let args: BridgeArgs;
  try {
    args = parseArgs(process.argv.slice(2));
    args.message = await readStdinIfEmpty(args.message);
  } catch (e) {
    console.error(String(e instanceof Error ? e.message : e));
    console.log(JSON.stringify({ ok: false, error: 'args_invalid' }));
    return 2;
  }
  const client = new AcpClient({
    command: args.dshBin,
    args: ['--profile', args.profile],
    shell: false, // Linux exec 直形（shebang /opt/node22/bin/node）
    promptTimeoutMs: args.timeoutMs,
    requestTimeoutMs: 60_000,
  });
  const updates: AcpUpdate[] = [];
  client.onNotification(({ update }) => { updates.push(update as AcpUpdate); });
  let stderrTail = '';
  try {
    client.start();
    await client.initialize({ protocolVersion: 1, clientInfo: { name: 'tcos-dispatch-bridge', version: '1.0.0' } });
    const list = await client.listSessions(args.cwd).catch((): { sessions?: Array<{ sessionId?: string }> } => ({ sessions: [] }));
    const sessions = [...(list.sessions ?? [])];
    let sid: string | null = null;
    if (sessions.length > 0 && sessions[0]!.sessionId) {
      const resumed = await client.resumeSession(sessions[0]!.sessionId, args.cwd);
      sid = resumed.sessionId ?? sessions[0]!.sessionId;
    } else {
      const created = await client.newSession(args.cwd);
      sid = created.sessionId ?? null;
    }
    if (!sid) throw new AcpClientError('no sessionId from session/new', 'protocol');
    const res = await client.prompt(sid, [{ type: 'text', text: args.message }]);
    const reply = collectReply(updates);
    await client.closeSession(sid);
    const out = { ok: true, reply, sessionId: sid, stopReason: res.stopReason ?? '' };
    console.log(JSON.stringify(out));
    return 0;
  } catch (e) {
    stderrTail = e instanceof AcpClientError ? `${e.message}${e.stderrTail ? ' :: ' + e.stderrTail.slice(-200) : ''}` : String(e instanceof Error ? e.message : e);
    console.error(`bridge failed: ${stderrTail}`);
    console.log(JSON.stringify({ ok: false, error: stderrTail.slice(0, 300) }));
    return 1;
  } finally {
    await client.dispose(1500).catch(() => { /* EOF 收尾面 */ });
  }
}

main().then((code) => { process.exit(code); }, () => { process.exit(1); });
