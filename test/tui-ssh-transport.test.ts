// TUI 先行接通白盒·SshTransport（ssh 直跑传输层）
// 跑法: node --import tsx --test test/tui-ssh-transport.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SshTransport } from '../src/r-ink-tui/acp/ssh-transport.js';

test('ST-01 remoteCommand 串形: cd /srv/fleet && dsh22-current --profile acp-<seat>（SDE 接缝③命令串内 cd 最稳形）', () => {
  const t = new SshTransport({ host: 'TOS', seat: 'full-stack-developer' });
  assert.equal(t.remoteCommand(), 'cd /srv/fleet && /srv/fleet/dsh22-current --profile acp-full-stack-developer');
});

test('ST-02 构造缺省形: user=fleet/remoteDsh/remoteCwd/sshBin 缺省（兜底三律）', () => {
  const t = new SshTransport({ host: '39.108.232.105', seat: 'board', remoteDsh: '/x/dsh', remoteCwd: '/y', sshBin: 'ssh1', extraArgs: ['-o', 'BatchMode=yes'] });
  assert.equal(t.remoteCommand(), 'cd /y && /x/dsh --profile acp-board');
  assert.equal(t.running, false); // 未 start=非 running
  assert.equal(t.stderrTail, ''); // 未 start=stderr 空
});

test('ST-03 非 running writeLine throw: 显式错非静默（丢帧防）', () => {
  const t = new SshTransport({ host: 'x', seat: 'y' });
  assert.throws(() => t.writeLine('{}\n'), /not running/);
});
