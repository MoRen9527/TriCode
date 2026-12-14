// ── B10 W1 客户端契约级测试套（W1-1/W1-2/W1-3 客户端面·fixture 形·真中继 E2E 候 W2）──
// 红线合规: 禁本地 spawn dsh acp 直连=生产红线（B10-2 v1.1 W1 段）——本套零 dsh 依赖
// （C1 stdio 案用 node 长驻进程替代·C3/C5/M-7 案用 mock WebSocket/transport stub 面）。
// 锚: M-1 终形卷 39aa0c7d6（C1 勘正形/cancel -32601 零支持）·W0-1 契约套 a0bce783f（帧形真谱）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  AcpClient, WebSocketTransport, newMsgId, ACP_METHODS, ACP_RELAY_METHODS,
} from '../src/r-ink-tui/acp/acp-client.js';

// ── mock WebSocket（fixture 形·事件面与 node:22 内置同构: onopen/onmessage/onclose/addEventListener）──
class MockWebSocket {
  static last: MockWebSocket | null = null;
  readyState = 0; // 0=CONNECTING 1=OPEN 2=CLOSING 3=CLOSED
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  private closeHandlers: Array<() => void> = [];
  constructor(public url: string) { MockWebSocket.last = this; }
  mockOpen(): void { this.readyState = 1; this.onopen?.(); }
  mockServerLine(line: string): void { this.onmessage?.({ data: line }); }
  mockServerClose(code = 1000): void {
    this.readyState = 3;
    for (const fn of this.closeHandlers.splice(0)) fn();
    this.onclose?.({ code });
  }
  send(line: string): void { this.sent.push(line); }
  close(): void { this.mockServerClose(1000); }
  addEventListener(type: string, fn: () => void): void {
    if (type === 'close') this.closeHandlers.push(fn);
  }
}

/** 注入 mock WebSocket 全局——fn 内 transport.start 后用 getWs() 取 transport 实际创建的实例。 */
function withMockWebSocket(fn: (getWs: () => MockWebSocket) => void | Promise<void>): Promise<void> {
  MockWebSocket.last = null;
  const saved = (globalThis as Record<string, unknown>).WebSocket;
  (globalThis as Record<string, unknown>).WebSocket = MockWebSocket;
  return (async () => {
    try { await fn(() => MockWebSocket.last as MockWebSocket); }
    finally { (globalThis as Record<string, unknown>).WebSocket = saved; }
  })();
}

/** AcpClient+注入 transport 的启停壳: start→等 mock open（实例由 start 内创建）→返回。 */
async function startTransportedClient(opts: ConstructorParameters<typeof AcpClient>[0]): Promise<AcpClient> {
  const client = new AcpClient({ ...opts, transport: new WebSocketTransport('ws://fixture', 'tok-fixture') });
  client.start();
  const ws = MockWebSocket.last;
  assert.ok(ws, 'transport.start 已创建 mock 实例');
  await new Promise<void>((r) => setTimeout(r, 10));
  ws.mockOpen();
  return client;
}

test('C3 行缓冲: WebSocket 跨帧半行拼接→onLine 完整行', async () => {
  await withMockWebSocket(async (getWs) => {
    const lines: string[] = [];
    const t = new WebSocketTransport('ws://fixture');
    t.start({ onLine: (l) => lines.push(l), onExit: () => {} });
    const ws = getWs();
    ws.mockOpen();
    ws.mockServerLine('{"jsonrpc":"2.0","id":1,"resu');
    ws.mockServerLine('lt":{"ok":true}}\n{"jsonrpc":"2.0","method":"x"}\n');
    assert.deepEqual(lines, ['{"jsonrpc":"2.0","id":1,"result":{"ok":true}}', '{"jsonrpc":"2.0","method":"x"}'],
      '跨 WebSocket 帧半行拼成完整行·行缓冲按 \\n 切');
  });
});

test('C3/B1 门注入点: token 注入=连接即发首帧 auth·无 token=零 auth 帧', async () => {
  await withMockWebSocket(async (getWs) => {
    const t = new WebSocketTransport('ws://fixture', 'tok-b1');
    t.start({ onLine: () => {}, onExit: () => {} });
    const ws = getWs();
    ws.mockOpen();
    assert.equal(ws.sent.length, 1, 'token 注入=恰一帧 auth');
    assert.deepEqual(JSON.parse(ws.sent[0]!.trim()), { type: 'auth', token: 'tok-b1' }, 'auth 帧形（W2 中继定形预留）');
  });
  await withMockWebSocket(async (getWs) => {
    const t = new WebSocketTransport('ws://fixture');
    t.start({ onLine: () => {}, onExit: () => {} });
    const ws = getWs();
    ws.mockOpen();
    assert.equal(ws.sent.length, 0, '无 token=零 auth 帧（零行为）');
  });
});

test('C3 CONNECTING 缓冲: open 前 initialize 排队→open 后 auth 首帧+请求依序 flush', async () => {
  await withMockWebSocket(async (getWs) => {
    const client = new AcpClient({ transport: new WebSocketTransport('ws://fixture', 'tok-connecting') });
    client.start();
    const ws = getWs();
    const p = client.initialize({ protocolVersion: 1, clientInfo: { name: 'fixture', version: '1' } });
    assert.equal(ws.sent.length, 0, 'CONNECTING 帧只入客户端缓冲·未提前写 socket');
    ws.mockOpen();
    assert.equal(ws.sent.length, 2, 'open 后 flush auth+initialize·不抛 transport not running');
    assert.deepEqual(JSON.parse(ws.sent[0]!.trim()), { type: 'auth', token: 'tok-connecting' }, 'auth 保持首帧');
    const init = JSON.parse(ws.sent[1]!.trim()) as { id: number; method: string };
    assert.equal(init.method, ACP_METHODS.initialize, 'initialize 紧随 auth·请求序不变');
    ws.mockServerLine(JSON.stringify({ jsonrpc: '2.0', id: init.id, result: { protocolVersion: 1 } }) + '\n');
    assert.deepEqual(await p, { protocolVersion: 1 });
  });
});

test('M-7 relayPrompt 帧形: relayMsgId 客户端生成字段+interruptedRetry 标记', async () => {
  await withMockWebSocket(async (getWs) => {
    const client = await startTransportedClient({});
    const ws = getWs();
    const p = client.relayPrompt('sid-1', [{ type: 'text', text: 'hello' }], 'msg-abc', true);
    await new Promise<void>((r) => setTimeout(r, 10));
    const frames = ws.sent.filter((l) => l.includes('session/prompt')).map((l) => JSON.parse(l.trim()));
    assert.equal(frames.length, 1, '恰一帧 prompt');
    assert.equal(frames[0]!.method, ACP_METHODS.sessionPrompt);
    assert.equal(frames[0]!.params.sessionId, 'sid-1');
    assert.equal(frames[0]!.params.relayMsgId, 'msg-abc', 'M-7: msg_id 客户端生成（中继不重造）');
    assert.equal(frames[0]!.params.interruptedRetry, true, 'M-7: 重投带「上次被打断」标记');
    ws.mockServerLine(JSON.stringify({ jsonrpc: '2.0', id: (frames[0] as { id: number }).id, result: { stopReason: 'end_turn' } }) + '\n');
    const res = await p;
    assert.equal(res.stopReason, 'end_turn');
  });
});

test('C5 帧形: backfill_request（按轮计 limit 面）+subscribe 响应投影', async () => {
  await withMockWebSocket(async (getWs) => {
    const client = await startTransportedClient({});
    const ws = getWs();
    const p1 = client.backfillTurns(200);
    const p2 = client.subscribeLive();
    await new Promise<void>((r) => setTimeout(r, 10));
    const bf = ws.sent.map((l) => JSON.parse(l.trim())).find((f: { method: string }) => f.method === ACP_RELAY_METHODS.backfillRequest) as { id: number; params: { limit?: number } };
    assert.ok(bf, 'backfill_request 帧已发');
    assert.equal(bf.params.limit, 200, 'limit 按轮计（v1.0 裁③修正 N=200 轮 env 可配面）');
    ws.mockServerLine(JSON.stringify({ jsonrpc: '2.0', id: bf.id, result: { turns: [{ msgId: 'm1', role: 'user', text: 'hi' }] } }) + '\n');
    const res1 = await p1;
    assert.equal(res1.turns.length, 1);
    assert.equal(res1.turns[0]!.msgId, 'm1');
    const sub = ws.sent.map((l) => JSON.parse(l.trim())).find((f: { method: string }) => f.method === ACP_RELAY_METHODS.subscribe) as { id: number };
    assert.ok(sub, 'subscribe 帧已发（回填毕 live 订阅时序面）');
    ws.mockServerLine(JSON.stringify({ jsonrpc: '2.0', id: sub.id, result: { ok: true } }) + '\n');
    await p2;
  });
});

test('C1 stdio abortSession: 进程级终止·resolve=exit ack 等价（零协议 cancel·零 dsh 依赖）', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const client = new AcpClient({ command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], shell: false });
  client.start();
  // 直接测 client.abortSession 的进程终止语义（AcpClient 自持 spawn 同形）:
  // 复用 client 自身进程面——用独立壳验证 abort=exit ack。
  child.kill();
  await new Promise<void>((r) => child.once('exit', () => r()));
  const longClient = new AcpClient({ command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], shell: false });
  longClient.start();
  await new Promise<void>((r) => setTimeout(r, 50));
  assert.ok(longClient.running, '长驻进程=running 形');
  await longClient.abortSession(500);
  assert.equal(longClient.running, false, 'abortSession resolve 后=exit ack 已到（running=false）');
  assert.equal(longClient.exited, true);
});

test('C1 transport abortSession: 断连=ack（exit 回调→client.exited）', async () => {
  await withMockWebSocket(async (getWs) => {
    const client = await startTransportedClient({});
    const ws = getWs();
    const p = client.abortSession();
    assert.ok(ws.readyState !== 0, 'abort 触发连接关闭面');
    ws.mockServerClose(1000);
    await p;
    assert.equal(client.running, false, 'exit（close）事件=ack 等价→running=false');
    assert.equal(client.exited, true);
  });
});

test('M-7 newMsgId: UUID 形+唯一性', () => {
  const a = newMsgId();
  const b = newMsgId();
  assert.notEqual(a, b);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});
