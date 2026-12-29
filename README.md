# Atoms Demo — AI Native 应用创造工作台

> DeepWisdom ROOT（AI Native 全栈工程师）笔试挑战作品  
> 规格驱动文档：[PRD.md](docs/PRD.md) · [TECH_DESIGN.md](docs/TECH_DESIGN.md) · [TASKS.md](docs/TASKS.md) · [ACCEPTANCE.md](docs/ACCEPTANCE.md)

## 在线体验地址

- **公网可测试链接**：*(部署至 Vercel 后在此填入，例如 `https://atoms-demo-xxx.vercel.app`)*
- **无需注册/登录**：打开链接即自动签发匿名私有工作空间（`HttpOnly` Cookie），可直接体验预置精选案例或输入自然语言从零生成应用。

---

## 30 秒评审导览（Golden Path）

1. **零等待看运行效果**：点击首页任意精选 Showcase（如「每日习惯打卡」「团队 Kanban 任务看板」「个人收支分析看板」），直接体验交互与刷新持久化，或一键 **Fork 并继续改造**。
2. **从零生成 + 双层持久化**：在首页点击推荐 Prompt「每日习惯打卡」发起真实 AI 生成 → 观察左侧真实阶段进度（Planner 任务拆解 → Builder 流式代码 → 服务端契约校验 → 沙箱预检 → 原子提交）→ 在右侧应用中新增习惯并勾选打卡 → **刷新整个浏览器页面**，验证项目、对话与业务数据完整保留。
3. **多轮迭代保数据**：继续输入「增加最近七天的统计图表并切换深色模式」，验证升级到 `v2` 后此前录入的打卡数据依然存在。
4. **隔离分享与版本保护**：点击右上角 **分享** 获取固定版本 `/share/[slug]` 链接，在另一无痕窗口打开体验（访客数据彼此隔离、不影响作者、撤销后全链路 `410` 失效）；并可随时在「版本」菜单一键回滚历史版本。

---

## 系统架构与核心工程取舍

```text
Browser (Next.js App Router)
├── Home / Workspace / Showcase / Share
└── PreviewHost (同源本地托管 React 18 UMD + Babel Standalone)
        │  MessageChannel (每次重建更换端口，预检期使用内存 Overlay)
        ▼
    Sandbox iframe (sandbox="allow-scripts" + 严格 CSP，无第三方 CDN)
        │  window.atomsDB (get / set / remove，零 ID 传参)
        ▼
Server (Next.js Route Handlers)
├── HttpOnly 匿名 Session + Origin CSRF 校验 + Cache-Control: no-store
├── Agentic Workflow (Planner 按需 → Builder → 语法契约校验 → 1 次受控 Auto-Fix)
├── GenerationRun 租约状态机 (running 120s / validating 60s + 候选绑定 + 幂等 CAS commit)
├── 显式资源上下文数据 API (project / showcase / share 严格命名空间 + 原子 50-key 限额)
└── 共享 PostgreSQL 原子限流 (rate_limit_buckets: Session / IP / 全局出站 LLM 预算)
        │
        ▼
PostgreSQL (Neon Serverless / 本地开发免配置 PGlite) + OpenAI-Compatible LLM
```

### 关键技术取舍说明
1. **单文件 `App.jsx` + `styles.css` + 同源本地托管运行时（替代 WebContainer / 外部 CDN）**
   - WebContainer 冷启动慢（10–25s）、受限于 COOP/COEP 且移动端兼容差；第三方 CDN（`esm.sh` / `tailwindcss.com`）在公开演示或受限网络下易成单点故障。
   - 本项目将锁版本 React 18 UMD、ReactDOM 18 UMD 与 `@babel/standalone` 同源托管于 `public/runtime/`，父页面缓存后仅将可信运行时内联进 `srcdoc` Bootstrap，AI 源码严格经 `MessageChannel` 传输，实现 **<300ms 渲染** 且断外部 CDN 仍 100% 可用。
2. **事务化两步提交 + 租约回收（杜绝脏版本与永久占锁）**
   - 流式草稿（`generation_runs`）与正式版本（`project_versions`）严格分离；生成候选先在 `preflight` 内存 Overlay 中编译挂载验证，通过后再经服务端幂等 CAS `commit` 原子落版。
   - 通过 `lease_expires_at` 租约与短事务自动过期回收，确保即使浏览器在生成或预检中途崩溃，项目也不会被部分唯一索引永久锁死。
3. **内置 `window.atomsDB` 应用层持久化 + 服务端独占命名空间**
   - 生成的不可信应用运行在 `sandbox="allow-scripts"`（无 `allow-same-origin`），无法触碰主站 Cookie 或其他项目数据；数据归属命名空间（`project:{id}` / `showcase:{tpl}:{sid}` / `share:{shareId}:{sid}`）完全由服务端计算，并用 `pg_advisory_xact_lock` 实现原子 50-key / 16KB 限额保护。
4. **共享 PostgreSQL 原子限流（无需额外 Redis 运维）**
   - 使用第 8 张表 `rate_limit_buckets` 实现跨 Serverless 实例共享的 UTC 固定窗口原子扣减，区分逻辑生成请求与实际出站 LLM 调用预算（SDK `maxRetries: 0`）。

---

## 本地运行与一键部署

### 1. 本地开发（零外部数据库依赖）
本地未配置 `DATABASE_URL` 时，自动使用内嵌持久化 PostgreSQL（PGlite，存储于 `.data/pglite`），与线上 Neon PostgreSQL 共享完全一致的 8 表 DDL 与事务语义：

```bash
pnpm install
cp .env.example .env.local
# 在 .env.local 中填入 LLM_API_KEY（及可选 LLM_BASE_URL / LLM_MODEL）
pnpm dev
```

访问 `http://localhost:3000` 即可体验（健康检查：`GET /api/health`）。

### 2. 部署到 Vercel + Neon PostgreSQL
1. 在 [Neon](https://neon.tech/) 创建 PostgreSQL 数据库并获取 `DATABASE_URL`（生产环境必填，缺失将显式报错、绝不静默降级）。
2. 将本仓库导入 Vercel，在 Environment Variables 中配置：
   - `DATABASE_URL`（Neon 连接串）
   - `LLM_BASE_URL`（如 `https://api.openai.com/v1` 或任意 OpenAI 兼容网关）
   - `LLM_API_KEY`（服务端密钥，切勿加 `NEXT_PUBLIC_`）
   - `LLM_MODEL`（默认 `gpt-4.1`）与 `LLM_PLANNER_MODEL`（默认 `gpt-4.1-mini`）
   - `SESSION_SECRET`（至少 32 位随机字符串）
   - `DAILY_GLOBAL_LLM_CALL_LIMIT`（默认 `500`）
3. 点击 Deploy，首次请求会自动初始化全部 8 张表与索引（也可运行 `pnpm db:push`）。

---

## 当前完成度与后续演进路线图

### 已完成能力
- **P0 核心闭环**：免注册 `HttpOnly` 匿名空间、首页推荐 Prompt、两阶段确定性 Agent 工作流、POST SSE 真实进度、零外域 CDN 安全沙箱、`MessageChannel` 11 步握手 + 预检 Overlay、`window.atomsDB` 真实业务数据持久化、多轮迭代数据兼容、租约回收 + 幂等原子提交、项目管理 CRUD、共享原子限流。
- **P1 延展能力**：3 个零等待精选 Showcase + 一键 Fork、固定版本公开分享 `/share/[slug]`（多访客隔离 + 全链路 `410` 撤销）、受控 1 次 Auto-Fix、只读源码查看/复制/ZIP 导出、历史版本安全回滚、桌面/移动端预览切换、二次确认业务数据重置。

### 若继续投入 2–4 周的演进优先级
1. **P0 — 多文件虚拟构建（`esbuild-wasm`）与精准 Patch**：支持复杂多模块应用并进一步降低大项目迭代耗时。
2. **P1 — 轻量 Click-to-Edit 与 Race Mode 并行赛马**：点选预览元素辅助微调 + 多风格方案并行 PK 择优。
3. **P2 — 云端隔离全栈 Sandbox（E2B / Fly Machines）**：支持生成自定义后端 API、独立数据库 Schema 迁移与一键绑定自定义域名。
