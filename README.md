# TriCode

> sourceOfTruth: repo-readme · lastSyncedAt: 2026-12-16T21:18:13Z（date 现查原值）

## 模块定位

TriCode 是 TriMetaverse 模块族的**共享代码运行时与编排底座**（npm 包名 `@trimetaverse/tricode`）——R 面本地域（TriRLC·8711）与 M 面本地域（TriMLC·8713）两个 daemon 的公共依赖层：模型 CLI 入口（trimodel-cli）、终端 UI 面（r-ink-tui）、路由与适配器、知识注入器、核心门（CORE_VERSION）都住在这里。

> **bridge 定位注记（CEO 2026-12-16 22:08:46 令·防实勘误会）**：本仓早期「胶水层」原始意图（各面 ad-hoc 连接脚本拼装）已由 **bridge 体系替代**——现役连接/桥接语义以 TriCompany OS relay 面（`TriCompany/src/os/relay/`）与 bridge 管线为准；实勘本仓时勿把历史胶水面当现役连接正身引用。

- 包导出三口：`.`（根运行时）·`./trimodel-cli`（模型 CLI，daemon mc 链依赖此口）·`./r-ink-tui/*`（TUI 面）——全部指向 `dist/`（构建产物，src 改后必须 `npm run build`）。
- **CORE_VERSION 门 = 0.2.1-wave3**：CORE-SPLIT 治理条款锚（`docs/registry/`），core 域演化禁入、CORE_VERSION 升格变更唯一合法门（CEO 批·双签制）。

## 目录结构

```text
TriCode/
├── src/
│   ├── trimodel-cli/     # 模型 CLI（daemon 依赖入口·含 commands/env/adapters）
│   ├── r-ink-tui/        # 终端 UI 面
│   ├── adapters/         # 适配器族
│   ├── knowledge-injector/ # 知识注入器
│   ├── router.ts         # 路由
│   ├── index.ts          # 根入口
│   └── types.ts          # 类型
├── presets/              # bigmodel.json / deepseek.json 预设
├── docs/registry/        # 仓内 registry
├── test/                 # 测试（含 trimodel-cli / tui 子域）
└── dist/                 # 构建产物（exports 真身·勿手改）
```

## 构建与依赖

```bash
npm install        # 依赖装齐（@deepseek-ai/dsh 走 file:.tgz 本地包）
npm run build      # tsc -p tsconfig.json → dist/（exports 全指 dist·改码必 build）
npm run check      # 检查
npm test           # 测试
```

- engines: node >=20.0.0（现役运行面 node22）。
- 与 TriModel 的 file: 链：TriModel（模型统一配置层）以 `@trimetaverse/tricode: file:../TriCode` 依赖本仓——兄弟目录布局是硬前提（dev 机 `D:/Code/ai/`·sg 机 `/srv/fleet/` 同构）。

## 消费方与 junction 链形

本仓**不单独部署**——消费方全部经 node_modules junction 指入：

```text
TriRLC（R 面本地域·8711）──┐
                           ├── node_modules/@trimetaverse/tricode ──junction──▶ TriCode（本仓）
TriMLC（M 面本地域·8713）──┘
TriModel ── file:../TriCode（workspace 链）
```

daemon 冷起依赖链即此形：TriRLC 起动 `import '@trimetaverse/tricode/trimodel-cli'`——本仓缺 src/dist 任何一层，daemon 即 ERR_MODULE_NOT_FOUND 起不来。

## 恢复与运维锚（TD-026 / TD-027）

本仓 2026-12-16 发生过仓级空壳事故，两条台账锚写给后来者（真源=`TriMetaverse/docs/workflow/hub-state/tech-debt-ledger.md`）：

- **TD-026（TriCode 仓级异常·P2·SDE 勘因窗）**：并行施工窗内 junction 穿透删除致本仓被清空（.git 一并无）——已按 sg bare `/srv/git/TriCode.git`（全史权威）clone 原位恢复（dev=128eae6b）。**教训：任何含 Remove-Item 的施工链，先断开 junction 再删（junction 穿透=删除链必检项）**。
- **TD-027（mc 链路连接端点机器绑定债·CTO 域·k8s 窗触发）**：mc 连接端点现役机器绑定（keeper/env 硬编码具体 IP+用户六处）——目标形=连接语义域化（Service 域名/服务发现）·与 TD-024 域名代指域化（TD-024 命名面/TD-027 连接面）同族分工。
- **rlc 冷起运维注（现役约束）**：TriRLC 无 .env 面·env 全靠启动器注入——正形=`daemon.ps1`（内含 `TRIMC_BASE_URL=127.0.0.1:18712` 走 rhy-trimc-tunnel keeper→河源 TriRMC）；shell 直起 `trilc start` 不带该 env 会落默认链 127.0.0.1:8710（本机无监听）→ mc_link 恒 degraded。冷起后必看 `/healthz` 的 `mc_link` 值面（connected 才算通）。

## 真源指针

- CORE-SPLIT 治理条款与 CORE_VERSION 门：`docs/registry/`
- 仓级技术债台账：`TriMetaverse/docs/workflow/hub-state/tech-debt-ledger.md`（TD-026/TD-027）
- TriMetaverse 模块族总览：`TriMetaverse/CLAUDE.md` 模块工作区布局节
