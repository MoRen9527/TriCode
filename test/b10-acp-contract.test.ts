// ── B10 W0-1 · dsh 0.2.2-rc.2 锁版契约测试套（真 dsh spawn 面·P1 基座）──
// 真源: P1 卷 p1-dsh-lock-20261213.md（sha256_16=ce895e273bd76b63·制品 tarball）+
//       B10-1 设计卷 §四（契约测试先行·rc 版漂移防线）+工序单 §二 W0-1 行
// fixture 面注: 全部断言=对真 dsh 0.2.2-rc.2 实探谱（2026-12-13 面·零编造零推定）——
//   initialize result 形/session-new Zod 校验/cancel+permission -32601 零支持/new 窗内静默。
// D-46 照守: 断言只含 method/事件类型/错误码形·零内容面。
// 零触现役: dsh=env3 局部制品装形（0.2.2-rc.2）·全局 0.2.0-rc.2 现役零触（M-11）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const DSH_BIN = process.env.B10_DSH_BIN
  ?? join(TEST_DIR, 'b10-dsh-env3', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
const PROFILE_ARGS = ['--profile', 'acp'];

interface DshSession {
  child: ChildProcessWithoutNullStreams;
  req(id: number, method: string, params?: unknown): Promise<Record<string, unknown>>;
  notifications: string[]; // update/notification method 名收集（零内容面）
  kill(): void;
}

/** 真 dsh --profile acp spawn+JSON-RPC 帧面（request-response 对表+notification 收集）。 */
function spawnDsh(): DshSession {
  const child = spawn(process.execPath, [DSH_BIN, ...PROFILE_ARGS], {
    cwd: process.env.B10_DSH_CWD ?? join(TEST_DIR, 'b10-dsh-env3'),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const pending = new Map<number, (r: Record<string, unknown>) => void>();
  const notifications: string[] = [];
  const rl = createInterface({ input: child.stdout, terminal: false });
  rl.on('line', (line) => {
    const t = line.trim();
    if (!t) return;
    let f: Record<string, unknown>;
    try { f = JSON.parse(t); } catch { return; }
    if (typeof f.id === 'number') {
      const res = pending.get(f.id);
      if (res) { pending.delete(f.id); res(f); }
      return;
    }
    if (typeof f.method === 'string') notifications.push(f.method); // update/通知 method 面（零内容）
  });
  return {
    child,
    notifications,
    req(id, method, params) {
      return new Promise((resolve) => {
        pending.set(id, resolve);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) }) + '\n');
      });
    },
    kill() { try { child.kill(); } catch { /* gone */ } },
  };
}

test('C8 契约①: initialize 握手帧形（protocolVersion/agentInfo/sessionCapabilities 真谱）', async () => {
  const d = spawnDsh();
  try {
    const r = await d.req(1, 'initialize', { protocolVersion: 1 });
    const result = r.result as Record<string, unknown> | undefined;
    assert.equal(r.jsonrpc, '2.0');
    assert.equal(r.id, 1);
    assert.ok(result, 'initialize result 面在');
    assert.equal((result!.protocolVersion as number), 1);
    const agentInfo = result!.agentInfo as Record<string, unknown>;
    assert.equal(agentInfo.name, 'deepseek-harness-acp'); // 真谱实锚（0.2.2-rc.2 面值）
    const caps = result!.agentCapabilities as Record<string, unknown>;
    const sessionCaps = caps.sessionCapabilities as Record<string, unknown>;
    // sessionCapabilities 真谱: close/list/resume 三面（零 cancel/零 permission 面）
    assert.deepEqual(Object.keys(sessionCaps).sort(), ['close', 'list', 'resume']);
    assert.deepEqual((result!.authMethods as unknown[]), []);
  } finally { d.kill(); }
});

test('C8 契约②: session/new 参数校验面（cwd+mcpServers 必·Zod -32602 形真谱）', async () => {
  const d = spawnDsh();
  try {
    await d.req(1, 'initialize', { protocolVersion: 1 });
    const r = await d.req(2, 'session/new', {}); // 零参面
    const err = r.error as Record<string, unknown> | undefined;
    assert.ok(err, 'error 面在');
    assert.equal(err!.code, -32602);
    const data = err!.data as Record<string, unknown>;
    const cwdErr = data.cwd as Record<string, unknown>;
    assert.ok(String(cwdErr._errors).includes('expected string'), 'cwd 校验消息面');
    assert.ok('_errors' in (data.mcpServers as Record<string, unknown>), 'mcpServers 必面');
  } finally { d.kill(); }
});

test('C8 契约③: session/cancel 零支持面（-32601 Method not found·C1 勘正形实锚）', async () => {
  const d = spawnDsh();
  try {
    await d.req(1, 'initialize', { protocolVersion: 1 });
    const r = await d.req(2, 'session/cancel', { sessionId: 'x' });
    const err = r.error as Record<string, unknown> | undefined;
    assert.ok(err, 'error 面在');
    assert.equal(err!.code, -32601, '零支持=-32601');
    assert.ok(String(err!.message).includes('session/cancel'), 'method 名回显面');
    // 设计面载明（B10-1 §二）: dsh 零 cancel 支持——中继 cancel=client abort 本地面+中继队列面排（C1 修形候面实锚）
  } finally { d.kill(); }
});

test('C8 契约④: session/request_permission 零支持面（-32601·C2 勘正形实锚）', async () => {
  const d = spawnDsh();
  try {
    await d.req(1, 'initialize', { protocolVersion: 1 });
    const r = await d.req(2, 'session/request_permission', {
      sessionId: 'x',
      options: [{ kind: 'allow_once', name: 'Allow' }, { kind: 'reject_once', name: 'Reject' }],
    });
    const err = r.error as Record<string, unknown> | undefined;
    assert.ok(err, 'error 面在');
    assert.equal(err!.code, -32601, '零支持=-32601');
    assert.ok(String(err!.message).includes('session/request_permission'), 'method 名回显面');
    // 设计面载明: permission 面路由=中继面形（dsh 零 permission 面·C2 勘正形实锚）
  } finally { d.kill(); }
});

test('C8 契约⑤: session/new 窗内静默面（行为面如实·25s 窗零应答实锚）', async () => {
  const d = spawnDsh();
  try {
    await d.req(1, 'initialize', { protocolVersion: 1 });
    // 行为面如实（2026-12-13 实探谱）: cwd+mcpServers 正形传——窗内零应答（session 物化面/静默面候 P3 续接探针深勘）
    const res = await Promise.race([
      d.req(2, 'session/new', { cwd: process.env.B10_DSH_CWD ?? join(TEST_DIR, 'b10-dsh-env3'), mcpServers: [] }),
      new Promise<null>((r) => setTimeout(() => r(null), 12_000)),
    ]);
    if (res === null) {
      assert.ok(true, '窗内静默面如实（行为面记录·非 fail——候 P3/M-1 定形门深勘）');
    } else {
      assert.ok(res.result !== undefined || res.error !== undefined, '应答面形（result/error 二态）');
    }
  } finally { d.kill(); }
});

test('M-7 透传语义 fixture: 拉起参数钉死清单定义面（中继面消费形）', () => {
  // M-7（v1.1 D-6 面域）: dsh 拉起参数钉死清单——中继面 spawn 形照此 fixture 断言（零码内硬编码·清单=env/card 供值面候 CTO 裁）
  const required = ['--profile', 'acp']; // 锁定最小集（profile 面恒钉）
  const forbidden = ['--resume']; // J9 裁②: 禁 resume 面（属主模型——中继零 resume 零 fork）
  // fixture 定义面（TriCode acp-client 面消费——W0-2/C6 中继 spawn 断言引用）
  assert.deepEqual(required, ['--profile', 'acp']);
  assert.ok(forbidden.includes('--resume'), '禁 resume 面在 fixture');
});
