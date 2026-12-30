# Atoms Demo — AI Native Multi-Agent 应用创造工作台

> DeepWisdom ROOT（AI Native 全栈工程师）笔试挑战作品  
> GitHub 仓库：[w13613092961-cyber/atoms-demo](https://github.com/w13613092961-cyber/atoms-demo)  
> 规格驱动文档：[PRD.md](docs/PRD.md) · [TECH_DESIGN.md](docs/TECH_DESIGN.md) · [TASKS.md](docs/TASKS.md) · [ACCEPTANCE.md](docs/ACCEPTANCE.md)

## 在线体验地址

- **公网可测试链接**：[https://saas-10-11-2-88.taild8ec65.ts.net](https://saas-10-11-2-88.taild8ec65.ts.net)
- **无需注册/登录**：打开链接即自动签发匿名私有工作空间（`HttpOnly; SameSite=Lax; Secure` Cookie），可直接体验预置精选案例、发起单路 / Race 双方案生成、多轮迭代与隔离分享。

---

## 3 分钟评审导览（Golden Path）

1. **零等待体验 Showcase / Fork**：点击首页任意精选案例（*每日习惯打卡*、*团队 Kanban 任务看板*、*个人收支分析看板*）秒开交互，或一键 **Fork 并改造**。
2. **多智能体协作与 Race Mode 双方案 PK**：
   - 在首页选择 **Team Mode**（Emma 拆解任务计划 → Alex 流式写码）或 **Race 双方案 PK**（并行生成「清新极简卡片风」vs「专业深色仪表盘风」，左右双屏真实可交互体验后择优采用）；
   - 输入自然语言需求或点击推荐 Prompt，观察真实阶段进度与隔离沙箱自动预检提交。
3. **双层持久化 + 「数据」可视化面板**：
   - 在右侧生成的应用中新增/修改记录 → 切换到顶部 **「数据」** Tab 实时查看数据库落盘的 `atomsDB` Key 与 JSON；
   - 按 `⌘/Ctrl + R` 强制刷新整个页面，验证项目、对话、版本与业务数据全部恢复。
4. **`@Agent` 协作 + 点选元素微调（Visual Select & Edit）**：
   - 输入 `@Emma`（产品经理）或 `@Bob`（架构师）咨询优化建议（不破坏代码），一键将建议交由 `@Alex` 执行；
   - 点击预览工具栏 **「点选元素」** 选中页面任意按钮/卡片带入对话，精准微调并保留原有业务数据。
5. **发布更新与版本保护**：
   - 点击右上角 **「发布分享」** 生成固定版本 `/share/[slug]` 公开页（多访客数据隔离、不影响作者）；迭代新版本后可一键 **「更新线上分享版」**，也可随时撤销分享（全链路 `410`）或回滚历史版本。

---

## 系统架构与核心工程取舍

```text
Browser (Next.js 15 App Router)
├── Home / Workspace (预览 | 数据 | 源码) / Showcase / Share
└── PreviewHost (同源本地托管 React 18 UMD + Babel Standalone)
        │  MessageChannel (单次握手 + 点选元素 + 预检内存 Overlay)
        ▼
    Sandbox iframe (sandbox="allow-scripts" + 严格 CSP，零第三方 CDN)
        │  window.atomsDB (get / set / remove，零 ID 传参)
        ▼
Server (Next.js Route Handlers)
├── HttpOnly 匿名 Session + Origin CSRF 校验 + Cache-Control: no-store
├── Multi-Agent 编排 (Emma Planner / Bob Advisor / Alex Builder / Fixer 1x 自愈 / Race 并行 PK)
├── GenerationRun 租约状态机 (running 120s / validating 60s / race 300s + 候选绑定 + 幂等 CAS commit)
├── 显式资源上下文数据 API (project / showcase / share 严格命名空间 + pg_advisory_xact_lock 原子 50-key 限额)
└── 共享 PostgreSQL 原子限流 (rate_limit_buckets: Session / IP / 全站出站 LLM 调用预算)
        │
        ▼
PostgreSQL (Neon Serverless / 本地开发免配置 PGlite) + OpenAI-Compatible LLM
```

### 关键技术取舍说明
1. **单文件 `App.jsx` + `styles.css` + 同源本地托管运行时（替代 WebContainer / 外部 CDN）**
   - WebContainer 冷启动慢（10–25s）、受限于 COOP/COEP 且移动端兼容差；外部 CDN（`esm.sh` / `tailwindcss.com`）在公开评审网络下易成单点故障。
   - 本项目将锁版本 React 18 UMD、ReactDOM 18 UMD 与 `@babel/standalone` 同源托管于 `public/runtime/`，父页面缓存后仅将可信运行时内联进 `srcdoc` Bootstrap，AI 源码严格经 `MessageChannel` 传输，实现 **<300ms 渲染** 且阻断外部 CDN 仍 100% 可用。
2. **事务化两步提交 + 租约回收（杜绝脏版本与永久占锁）**
   - 流式草稿（`generation_runs`）与正式版本（`project_versions`）彻底分离；候选代码先在 `preflight` 内存 Overlay 中编译挂载验证（Race Mode 两路方案同理隔离），确认就绪后再经服务端幂等 CAS `commit` 原子落版。
   - 通过 `lease_expires_at` 租约与短事务自动过期回收，确保即使浏览器崩溃或中断，项目也不会被部分唯一索引永久锁死。
3. **内置 `window.atomsDB` 应用层持久化 + 可视化 Database 面板**
   - 生成的不可信应用运行在 `sandbox="allow-scripts"`（无 `allow-same-origin`），无法触碰主站 Cookie 或其他项目数据；数据命名空间（`project:{id}` / `showcase:{tpl}:{sid}` / `share:{shareId}:{sid}`）完全由服务端计算，并配「数据」Tab 实时可视化展示。
4. **共享 PostgreSQL 原子限流（无需额外 Redis 运维）**
   - 使用第 8 张表 `rate_limit_buckets` 实现跨 Serverless 实例共享的 UTC 固定窗口原子扣减，区分逻辑生成请求与实际出站模型调用预算（SDK `maxRetries: 0`）。

---

## 本地运行与一键部署

### 1. 本地开发（零外部数据库依赖）
本地未配置 `DATABASE_URL` 时，自动使用内嵌持久化 PostgreSQL（PGlite，存储于 `.data/pglite`），与线上 Neon PostgreSQL 共享完全一致的 8 表 DDL 与事务语义：

```bash
pnpm install
cp .env.example .env.local
# 在 .env.local 中填入 LLM_BASE_URL / LLM_WIRE_API / LLM_API_KEY / LLM_MODEL
pnpm dev
```

访问 `http://localhost:3000` 即可体验（健康检查：`GET /api/health`）。

### 2. 线上部署形态（两种支持路径）

#### A. 当前公开演示环境（单机零外部基础设施依赖）
为保证 48 小时交付周期内快速上线与可控运维，当前在线演示采用**单进程 Linux（Node.js 22 + systemd）仅监听 `127.0.0.1:3000`**，配合磁盘持久化嵌入式 PostgreSQL（`ALLOW_EMBEDDED_PGLITE="true"`，数据落盘 `.data/pglite`）与 **Tailscale Funnel** 自动签发 Let's Encrypt HTTPS 证书对外提供服务：
- 仅暴露单端口 HTTPS，无公网入站开放端口；开启 `TRUST_PROXY_X_FORWARDED_FOR="true"` 读取单跳反代真实客户端 IP；
- 进程受 `systemd` `MemoryMax=1G`、`NoNewPrivileges=true` 约束，并配置全站 200 次/日、单 IP 50 次/日、单 Session 20 次/日原子限流；
- 适用边界：该形态定位于低并发笔试演示，不作为多实例高可用生产集群；切换外部 PostgreSQL 仅需注入 `DATABASE_URL`。

#### B. 标准云端 / Serverless 部署（Vercel / Node 托管 + Neon PostgreSQL）
1. 在 [Neon](https://neon.tech/) 或任意托管 PostgreSQL 创建数据库并获取连接串 `DATABASE_URL`。
2. 在部署平台导入本仓库，在 **Environment Variables** 中配置：
   - `DATABASE_URL`：PostgreSQL 连接串（`postgresql://...?sslmode=require`）
   - `LLM_BASE_URL`：OpenAI 兼容网关地址（如 `https://api.deepseek.com/v1` 或中转站）
   - `LLM_WIRE_API`：`chat`（或 `responses`）
   - `LLM_API_KEY`：服务端 API 密钥（切勿加 `NEXT_PUBLIC_`）
   - `LLM_MODEL` / `LLM_PLANNER_MODEL`：模型名称（如 `deepseek-v4-pro` / `deepseek-chat` / `gpt-4.1`）
   - `SESSION_SECRET`：64 位随机字符串（`openssl rand -hex 32`）
   - `DAILY_GLOBAL_LLM_CALL_LIMIT`：全站每日模型调用上限（推荐 `200`）
3. 构建启动（`pnpm install && pnpm build && pnpm start`）后，首次请求自动初始化 8 张 PostgreSQL 表结构（已适配 Vercel Hobby `maxDuration = 60`）。

---

## 当前完成度与后续演进路线图

### 已完成能力
- **P0 核心闭环**：免注册 `HttpOnly` 匿名空间、首页推荐 Prompt、确定性多智能体工作流、POST SSE 真实进度、零外域 CDN 安全沙箱、`MessageChannel` 11 步握手 + 预检 Overlay、`window.atomsDB` 真实业务数据持久化、多轮迭代数据兼容、租约回收 + 幂等原子提交、项目管理 CRUD、共享原子限流。
- **P1/P2 高光延展**：**沙箱运行时自动体检 + 一键交由 Alex 修复**（首屏耗时、白屏检测、交互控件密度、`atomsDB` 持久化检测、桌面/移动端横向溢出自动复检与控制台报错监控）、**一键导出双击即跑离线单文件 HTML**（内置 React 运行时与 `localStorage` 版 `atomsDB` 兼容垫片）、**Database 实时数据面板**、**Visual Select & Edit 点选元素微调**、**Team / Engineer 模式 + `@Emma/@Bob/@Alex` 协作**、**Race Mode 双方案并行 PK**、3 个零等待精选 Showcase + 一键 Fork、固定版本公开分享 `/share/[slug]`（含 **Publish → Update** 一键更新线上版 + 全链路 `410` 撤销）、受控 1 次 Auto-Fix、只读源码查看/复制/ZIP 导出、历史版本安全回滚、桌面/移动端预览切换。

### 后续演进优先级（若继续投入 2–4 周）
1. **P0 — 多文件虚拟构建（`esbuild-wasm`）与 Search/Replace 精准补丁**：支持复杂多模块应用并进一步降低大项目迭代耗时。
2. **P1 — 云端隔离全栈 Sandbox（E2B / Fly Machines）**：支持生成自定义后端 API、独立数据库 Schema 迁移与第三方 Webhook 集成。
3. **P2 — 外部商业化生态集成**：一键绑定自定义域名、GitHub PR 双向同步、Stripe 支付与自定义 OAuth 接入。
