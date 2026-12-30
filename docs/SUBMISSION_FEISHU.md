# Atoms Demo — ROOT AI Native 全栈笔试交付说明

> **作品定位**：一个无需注册、打开即用的 AI Native 应用创造工作台。通过多角色 Agent 编排将自然语言需求转化为**可实时运行、具备真实交互与后端持久化数据、支持多轮迭代、版本回滚与隔离分享**的网页应用。

---

## 1. 在线体验与源码链接

- **公网在线体验地址（免注册直达）**：https://saas-10-11-2-88.taild8ec65.ts.net
- **公开 GitHub 源代码仓库**：https://github.com/w13613092961-cyber/atoms-demo
- **完整规格文档**：[PRD.md](https://github.com/w13613092961-cyber/atoms-demo/blob/main/docs/PRD.md) · [TECH_DESIGN.md](https://github.com/w13613092961-cyber/atoms-demo/blob/main/docs/TECH_DESIGN.md) · [ACCEPTANCE.md](https://github.com/w13613092961-cyber/atoms-demo/blob/main/docs/ACCEPTANCE.md)

---

## 2. 30 秒评审体验路径（Golden Path）

1. **零等待体验 Showcase**：打开公网链接直接点击任意预置案例（如「每日习惯打卡」），体验即时渲染与刷新数据保留，或点击 **「Fork 并改造」** 进入个人工作台。
2. **自然语言生成应用**：在首页选择 **Team（规划 + 生成）** 或 **极速 Engineer** 模式，点击推荐 Prompt 或输入自定义需求（支持 **Race 双方案 PK**），观察真实 POST SSE 阶段进度并直接操作生成的交互应用。
3. **验证真持久化 + Database Inspector**：在生成的应用中增改数据 → 切换到顶部 **「数据」** Tab 查看落盘的 `atomsDB` JSON 记录 → 强制刷新页面验证项目、版本与数据全部恢复。
4. **精准多轮迭代**：点击 **「点选元素」** 选中预览中的任意卡片/按钮（或使用 `@Emma`/`@Bob` 先咨询建议），输入修改需求生成 `v2` 并确认原有业务数据保留。
5. **固定版本隔离分享与撤销**：点击右上角 **「发布分享」** 获取 `/share/[slug]` 公开页；用无痕窗口打开写入数据，确认与作者数据完全隔离，且随时可一键更新线上版或撤销（全链路返回 `410`）。

---

## 3. 系统架构概览

```text
Browser (Next.js 15 App Router: Home / Workspace [预览|数据|源码] / Showcase / Share)
 └── PreviewHost (同源 public/runtime 托管 React 18 UMD + Babel Standalone，零第三方 CDN)
       │  单次 MessageChannel 11 步握手 + preflight 内存 Overlay + 点选元素协议
       ▼
   Isolated Sandbox iframe (sandbox="allow-scripts"，无 allow-same-origin，严格 CSP)
       │  window.atomsDB (get / set / remove，零 ID 传参，服务端计算命名空间)
       ▼
Server (Next.js 15 Route Handlers — 22 条 API)
 ├── 匿名会话与安全：32B HMAC-SHA256 Session (HttpOnly/SameSite=Lax/Secure) + Origin CSRF + 6 项安全响应头
 ├── 多角色 Agent Workflow：Emma Planner / Bob Advisor / Alex Builder / 受控 1x Fixer / Race A·B 并行
 ├── 事务化状态机 (generation_runs)：租约自动回收 + 部分唯一活跃锁 + revision/hash 绑定 + 幂等 CAS commit
 ├── 资源级数据隔离 (app_data)：project / showcase / share 命名空间 + pg_advisory_xact_lock 原子 50-key 上限
 └── 共享原子限流 (rate_limit_buckets)：Session / 单跳防伪造 IP / 全站日 LLM 预算硬封顶 (maxRetries: 0)
       │
       ▼
PostgreSQL 8-Table Schema (演示环境单进程磁盘持久化 PGlite，支持环境变量无缝切换 Neon/标准 PostgreSQL)
```

---

## 4. 关键技术取舍（Trade-offs）

1. **受限单文件运行时 + 零第三方 CDN（替代 WebContainer / 外部 CDN）**
   - WebContainer 冷启动慢（10–25s）、强依赖 COOP/COEP 且移动端兼容受限；外部 CDN 在复杂网络下易成单点故障。
   - 本方案在构建期将锁版本 React 18 / ReactDOM / Babel Standalone 复制到同源 `public/runtime/`，经父页缓存后内联至 `sandbox="allow-scripts"` + 严格 CSP 的 iframe，AI 生成代码通过单次 `MessageChannel` 注入，实现毫秒级渲染且阻断外域 CDN 仍可用。
   - *边界说明*：浏览器受限 iframe 重点隔离宿主 Cookie/DOM 与跨项目数据，并非具备 CPU/内存硬配额的服务端容器沙箱。

2. **两步预检提交 + 租约回收（杜绝脏版本与永久占锁）**
   - 流式草稿（`generation_runs`）与正式版本（`project_versions`）彻底分离：AI 产出先在前端 `preflight` 内存 Overlay 中编译挂载校验（写操作不落库），确认通过后再以 `(runId, candidateRevision, candidateHash)` 发起幂等 CAS `commit` 原子落版；最多触发 1 次受控 Auto-Fix，避免无限循环消耗 Token。
   - 通过租约过期自动回收（`running 120s / validating 60s / race 300s`），确保断线/关闭标签页不会永久锁死项目。

3. **共享模型 + 多角色确定性工作流（务实可控优先）**
   - Emma（任务拆解）、Bob（架构建议）、Alex（带 `selectedElement` 与既有 `storageKeys` 上下文的增量实现）、Fixer（错误自愈）基于共享底层模型与显式输入输出契约协作，所有状态流转与落库由服务端状态机而非模型自由决定，兼顾可解释性与成功率。

4. **演示环境单进程磁盘 PGlite（零外部依赖，可无缝切换标准 PostgreSQL）**
   - 为在 48 小时窗口内保障高可靠交付与独立可控性，线上演示采用单进程 Linux `systemd`（仅监听 `127.0.0.1:3000`，`MemoryMax=1G`）+ 磁盘持久化 PGlite（`.data/pglite`）+ Tailscale Funnel 自动 HTTPS 转发。
   - *边界说明*：该部署面向低并发作品演示，非多实例高可用集群；代码层原生兼容标准 PostgreSQL / Neon，配置 `DATABASE_URL` 即可无缝迁移。

---

## 5. 三大亮点延展能力（解决的核心用户痛点）

| 能力 | 解决的真实痛点 |
|---|---|
| **Race Mode（双方案并行 PK）** | 用户首次往往难以精确描述视觉风格；系统并行生成两种差异化方案并在隔离预检态左右真机可交互对比，择优后再原子落版。 |
| **Visual Select & Edit（点选元素微调）** | 自然语言难以精确定位页面局部组件；支持在预览中直接点选 DOM 节点带入对话上下文，精准局部迭代并保留已有业务数据。 |
| **沙箱运行时自动体检 + 离线单文件 HTML 导出** | 解决 AI 生成页面“盲目渲染、溢出/未持久化难察觉”与“导出代码锁死平台”两大痛点：沙箱自动采集 5 项健康指标（含移动端横向溢出实时复检）支持一键交由 Alex 自修；支持导出内置 `localStorage` 垫片的单文件离线 HTML，本地双击即运行。 |
| **Database Inspector + 固定版本隔离分享** | 打破 AI 生成应用的数据黑盒：「数据」Tab 实时透视 `atomsDB` 落盘 JSON，搭配固定版本 `/share/[slug]` 多访客数据隔离、一键更新线上版与 `410` 撤销。 |

---

## 6. 公网实测证据与已知限制

### 真实公网验证结果（外部无 Tailscale 云主机直连实测，2026-12-29）
- **公网可用性与安全**：`GET /api/health` 返回 `HTTP/2 200`（6 项安全响应头齐全，隐藏 `X-Powered-By`）；匿名 Cookie 含 `HttpOnly; SameSite=Lax; Secure`；伪造跨站 `Origin` 返回 `403`；跨会话越权访问返回 `404`。
- **POST SSE 零缓冲长流**：首次 AI 生成首事件 `1.39s~1.40s` 到达（676 条流式事件跨 356 个时间戳），第二轮迭代总耗时 `16.87s`（首事件 `2.0s`），确认隧道未缓冲卡死；幂等重复 `commit` 正确返回 `idempotent: true`。
- **重启持久化与隔离撤销**：执行 `systemctl restart atoms-demo` 后，项目 `v1`、作者业务数据与分享访客数据 100% 从磁盘恢复；二轮迭代提交 `v2` 后原有数据完整保留且旧分享仍锁定 `v1`；撤销分享后详情/读写/Fork 全链路返回 `410 + no-store`。

### 已知限制与后续 2 周演进优先级
- **已知限制**：① 跨版本数据保留依赖 `storageKeys` 与 Prompt 契约，尚未内置自动 Schema 迁移引擎；② 单文件离线 HTML 已支持脱离平台双击离线运行并自动降级为 `localStorage` 持久化，但暂不支持多端云同步后端；③ 当前线上为单进程 PGlite + Tailscale Funnel（经海外中继，国内首包约 1.5–2.5s）。
- **后续 2 周优先级**：① 标准 PostgreSQL 多连接并发与断线任务续传验证；② 多文件虚拟构建（`esbuild-wasm`）与 Search/Replace 精准补丁；③ 生成成功率自动化评测集与运行时资源保护增强。
