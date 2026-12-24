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
import { AcpClient, AcpClientError } from '@tricode/acp-frame';
import type { AcpUpdate } from './session-mapping.js';

interface BridgeArgs {
  via: 'acp' | 'trimlc';
  profile: string;
  message: string;
  cwd: string;
  dshBin: string;
  timeoutMs: number;
  // ── trimlc 两段通道（notify 直派主通道·CTO 三案卷 26e281876+5bbc8dae4③正形）──
  sourceSeat: string;
  targetSeat: string;
  targetAgent: string;
  title: string;
  urgent: 'normal' | 'urgent';
  messageId: string;
  trimlcBase: string;
  internalToken: string;
}

function parseArgs(argv: string[]): BridgeArgs {
  const get = (k: string): string | undefined => {
    const i = argv.indexOf(k);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
  };
  const via = get('--via') === 'trimlc' ? 'trimlc' as const : 'acp' as const;
  const profile = get('--profile');
  if (!profile || !/^acp-[A-Za-z0-9_-]+$/.test(profile)) {
    throw new Error('usage: --profile acp-<seat> required (name must match /^acp-[A-Za-z0-9_-]+$/)');
  }
  const message = get('--message') ?? '';
  return {
    via,
    profile,
    message: message !== '' ? message : '',
    cwd: get('--cwd') ?? '/srv/fleet',
    dshBin: get('--dsh-bin') ?? process.env.TCOS_ACP_DSH_BIN ?? '/srv/fleet/dsh22-current',
    timeoutMs: Number(get('--timeout-ms') ?? process.env.TCOS_ACP_PROMPT_TIMEOUT_MS ?? 270_000),
    sourceSeat: get('--source-seat') ?? process.env.TCOS_NOTIFY_SOURCE_SEAT ?? '',
    targetSeat: get('--target-seat') ?? process.env.TCOS_NOTIFY_TARGET_SEAT ?? 'm-cos',
    // wake 名址双断言形（seat-wake-wiring L121: sessions 注册 name+agent 双匹配）——
    // targetAgent 缺省 Board=bod 主链缺省·m-cos 席注册 agent=CEOChiefOfStaff（2026-12-19
    // 实锚）——零 targetAgent 传值→wake_target_not_found（探针第一发实锚根因）。
    targetAgent: get('--target-agent') ?? process.env.TCOS_NOTIFY_TARGET_AGENT ?? '',
    title: get('--title') ?? '[dispatch] tcos 直派件',
    urgent: get('--urgent') === 'urgent' ? 'urgent' as const : 'normal' as const,
    messageId: get('--message-id') ?? '',
    trimlcBase: (get('--trimlc-base') ?? process.env.TCOS_TRIMLC_BASE ?? 'http://127.0.0.1:8713').replace(/\/$/, ''),
    internalToken: process.env.TCOS_TOKEN_MLC ?? '',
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

// ── trimlc 两段通道（注入+唤醒一体两段绑定·CTO 5bbc8dae4③补正形）──
// 段一 POST /internal/v1/notify（信箱注入·五键白名单+X-Internal-Token 门·storeLetter
//   stored/duplicate 回——端点真名勘定=notify 非 notifications（app.ts L3905 实锚·
//   notifications=L4900 客户端拉取族另一端点·SDE 勘定卷撞词面差如实注））。
// 段二 POST /internal/v1/seat-wake（推唤信号·daemon 零自动 wake=两段顺序绑定形——
//   骨架期 wired:false（handler 未接线 200 accepted:false）·接线后透传 accepted:true——
//   硬门（idle 席投信秒级唤醒实测）候 W2-a 接线面如实注）。
async function dispatchViaTrimlc(args: BridgeArgs, message: string): Promise<{ statusCode: number; doc: Record<string, unknown> }> {
  if (!args.sourceSeat) throw new Error('--source-seat required for via=trimlc');
  if (!args.internalToken) throw new Error('TCOS_TOKEN_MLC env required for via=trimlc (X-Internal-Token 门)');
  const headers = { 'content-type': 'application/json', 'x-internal-token': args.internalToken };
  // 段一: 信箱注入（五键白名单——advisory 非客户端键（服务端按 sourceSeat 强制打标））
  const notifyRes = await fetch(`${args.trimlcBase}/internal/v1/notify`, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      ...(args.messageId ? { message_id: args.messageId } : {}),
      source_seat: args.sourceSeat,
      target_seat: args.targetSeat,
      urgent: args.urgent,
      title: args.title,
      body: message,
    }),
  });
  const notifyDoc = await notifyRes.json().catch(() => ({})) as Record<string, unknown>;
  if (!notifyRes.ok || notifyDoc.ok !== true) {
    throw new Error(`notify inject failed: ${notifyRes.status} ${JSON.stringify(notifyDoc).slice(0, 200)}`);
  }
  // 段二: 推唤（两段顺序绑定——注入毕推唤·名址双断言形 target+targetAgent 透传）
  const wakeRes = await fetch(`${args.trimlcBase}/internal/v1/seat-wake`, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      source: 'tcos-dispatch',
      reason: 'notify-direct-dispatch',
      target: args.targetSeat,
      ...(args.targetAgent ? { targetAgent: args.targetAgent } : {}),
    }),
  });
  const wakeDoc = await wakeRes.json().catch(() => ({})) as Record<string, unknown>;
  return { statusCode: wakeRes.ok ? 200 : wakeRes.status, doc: { via: 'trimlc', delivery: 'mailbox', stored: notifyDoc.stored, duplicate: notifyDoc.duplicate, messageId: args.messageId || null, targetSeat: args.targetSeat, wake: wakeDoc } };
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
  // ── via=trimlc 分流（notify 直派主通道·零 acp serve 面）──
  if (args.via === 'trimlc') {
    try {
      const r = await dispatchViaTrimlc(args, args.message);
      console.log(JSON.stringify({ ok: true, ...r.doc }));
      return 0;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`bridge failed: ${msg}`);
      console.log(JSON.stringify({ ok: false, error: msg.slice(0, 300) }));
      return 1;
    }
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
    // 投递=直接 new（2026-12-19 探针勘正形）: session.v4 桶=cwd slug 维度零 profile 键
    // ——resume 最新=跨席抢活会话（实锚: fsd serve resume 到 CEO board 活会话→单写者
    // already-owned 拒·dsh 设计正确）——投递语义=单向消息注入新轮·零连续性需求——
    // resume 面全去。桶膨胀面（每投递一会话）=治理候注（TTL/清理·非本令面如实注）。
    const created = await client.newSession(args.cwd);
    const sid = created.sessionId ?? null;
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
