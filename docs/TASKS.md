# Atoms Demo — 开发任务拆解表（TASKS v2.0）

> **上游基线**：[PRD.md](/Users/mysoft/.t3/projects/atoms-demo/docs/PRD.md)（v2.2） · [TECH_DESIGN.md](/Users/mysoft/.t3/projects/atoms-demo/docs/TECH_DESIGN.md)（v2.0）  
> **下游验收**：[ACCEPTANCE.md](/Users/mysoft/.t3/projects/atoms-demo/docs/ACCEPTANCE.md)  
> **执行铁律**：**先完成全部 P0 端到端可演示闭环（含首页与工作台 UI），再按 ROI 顺序逐项叠加 P1；绝不将 P1 排在 P0 核心 UI 之前。**

---

## 一、Phase 1–3：P0 必须交付关键路径（Hour 0:00 – 4:30）

| 任务 ID | 阶段 | 优先级 | 任务名称 | 核心交付物 | 前置依赖 | 预计工时 | 对应 PRD | 对应验收 | 状态 |
| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :--- | :--- | :---: |
| **TASK-001** | P0 基座 | P0 | 脚手架初始化与首小时部署验证 | Next.js 15 + TS + Tailwind + Drizzle + `.env.example` + Vercel/Neon/LLM 最小连通接口 | 无 | 30 min | `FR-011` | `AC-01`, `AC-12`, `AC-13` | `[x]` |
| **TASK-002** | P0 基座 | P0 | 数据库 8 表 Schema 与约束 | `sessions`, `projects`, `project_versions`（含 `UNIQUE(project_id, version_num)` & `source_run_id UNIQUE`）, `generation_runs`（含租约与部分唯一索引）, `messages`, `shares`, `app_data`, `rate_limit_buckets` | `TASK-001` | 20 min | `FR-006`, `FR-007`, `FR-009`, `FR-011` | `AC-05`, `AC-10`, `AC-25` | `[x]` |
| **TASK-003** | P0 基座 | P0 | 匿名 Session 鉴权与共享原子限流 | 高熵 `HttpOnly` Cookie 签发/Hash 存储、Origin CSRF 校验、`no-store`、基于 `rate_limit_buckets` 的 Session/IP/全局出站 LLM 原子限流 | `TASK-002` | 30 min | `FR-010`, `FR-011` | `AC-01`, `AC-11`, `AC-24`, `AC-25` | `[x]` |
| **TASK-004** | P0 运行时 | P0 | 同源静态托管运行时资产 | `scripts/copy-runtime.mjs` 复制锁版本 React 18 UMD / ReactDOM 18 UMD / Babel Standalone + `base-runtime.css` 至 `public/runtime/` | `TASK-001` | 15 min | `FR-004` | `AC-15` | `[x]` |
| **TASK-005** | P0 运行时 | P0 | `PreviewHost` 沙箱、握手与预检 Overlay | 可信运行时内联 `srcdoc` + 受限 CSP + `MessageChannel` 单次握手 + Classic JSX 编译 + `ErrorBoundary` + `CommitProbe` + 8s 超时 + 预检内存 Overlay | `TASK-004` | 50 min | `FR-004`, `FR-007`, `FR-009` | `AC-03`, `AC-04`, `AC-15`~`AC-17` | `[x]` |
| **TASK-006** | P0 后端核心 | P0 | 项目 CRUD 与资源上下文 `atomsDB` API | `/api/projects`（列表/创建/详情/重命名/级联删除）+ `/api/projects/[id]/data/[key]`（含 `pg_advisory_xact_lock` 原子 50-key & 16KB UTF-8 限额） | `TASK-003` | 35 min | `FR-006`~`FR-008`, `FR-010` | `AC-04`, `AC-05`, `AC-11`, `AC-18`, `AC-23` | `[x]` |
| **TASK-007** | P0 后端核心 | P0 | 两阶段 Agentic Workflow 与语法级校验 | OpenAI-Compatible SDK（`maxRetries: 0`）+ Planner（按需）+ Builder（迭代保 `storageKeys` 兼容）+ Zod & Babel 语法契约校验 | `TASK-001`, `TASK-003` | 35 min | `FR-002`, `FR-003`, `FR-005` | `AC-02`, `AC-06`, `AC-07` | `[x]` |
| **TASK-008** | P0 后端核心 | P0 | SSE 流式生成、租约回收与两步原子提交 | `/api/projects/[id]/generate`（短事务回收过期租约 + 并发锁）+ 幂等 `commit`（候选绑定 + NULL 安全 CAS）+ `cancel` + `fail` | `TASK-002`, `TASK-003`, `TASK-007` | 45 min | `FR-003`, `FR-005`, `FR-009` | `AC-08`~`AC-10`, `AC-19`~`AC-22` | `[x]` |
| **TASK-009** | P0 前端核心 | P0 | 首页 UI（`/`） | 免注册 Hero 发起框、能力提示、3 个验证推荐 Prompt、我的项目列表（含重命名/删除）与匿名空间边界提示 | `TASK-006` | 25 min | `FR-001`, `FR-008`, `FR-010` | `AC-01`, `AC-02`, `AC-18` | `[x]` |
| **TASK-010** | P0 前端核心 | P0 | 工作台核心 UI（`/project/[id]`） | POST SSE 跨块解析器、左侧对话与真实阶段进度条、取消/重试控制、右侧 `PreviewHost` 预检→提交→正式切换联动 | `TASK-005`, `TASK-006`, `TASK-008` | 45 min | `FR-002`~`FR-009` | `AC-02`~`AC-10`, `AC-17`, `AC-19`~`AC-22` | `[x]` |

> **P0 完成标志（Checkpoint 2 — 第 4.5 小时）**：无痕浏览器打开首页 → 点推荐 Prompt 真实生成 → 预览操作并保存 `atomsDB` 数据 → 刷新恢复 → 二次迭代保留数据 → 断网/失败/取消/崩溃租约恢复全通过。

---

## 二、Phase 4：P1 高 ROI 延展能力（按演示价值与复杂度排序，Hour 4:30 – 6:30）

| 任务 ID | 阶段 | 优先级 | 任务名称 | 核心交付物 | 前置依赖 | 预计工时 | 对应 PRD | 对应验收 | 状态 |
| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :--- | :--- | :---: |
| **TASK-011** | P1 体验增强 | P1 | 源码查看、视口切换与数据重置 | 只读代码高亮 + 一键复制/导出 + 桌面/移动端视口切换 + 二次确认 `DELETE /api/projects/[id]/data` | `TASK-010` | 20 min | `FR-104`, `FR-107`, `FR-108` | `AC-32`, `AC-33` | `[x]` |
| **TASK-012** | P1 版本能力 | P1 | 历史版本列表与安全回滚 | `/api/projects/[id]/versions/[vid]/restore`（活跃生成任务返回 `409`；回滚不删业务数据）+ 工作台版本下拉 UI | `TASK-008`, `TASK-010` | 20 min | `FR-105` | `AC-33`, `AC-34` | `[x]` |
| **TASK-013** | P1 复用亮点 | P1 | 3 个精选 Showcase 与一键 Fork | 静态 `showcaseRegistry`（习惯打卡、Kanban 看板、消费分析，复用 Runtime v1）+ `/api/showcase/[id]/data/[key]` + `/api/showcase/[id]/fork` + 体验页 UI | `TASK-005`, `TASK-006`, `TASK-009` | 35 min | `FR-101`, `FR-102` | `AC-14`, `AC-26`, `AC-27` | `[x]` |
| **TASK-014** | P1 自愈能力 | P1 | 受控一次性 Auto-Fix 闭环 | `POST /api/projects/[id]/runs/[runId]/repair`（服务端原子 `attempt_count 0→1` + 新候选号 + 统一错误分层）+ 前端自动触发与停止提示 | `TASK-008`, `TASK-010` | 25 min | `FR-106` | `AC-35`, `AC-36` | `[x]` |
| **TASK-015** | P1 交付亮点 | P1 | 固定版本公开分享与全链路撤销 | `POST /api/projects/[id]/share` + `DELETE /api/shares/[id]` + 独立公开 DTO `/api/public/shares/[slug]` + 分享页数据隔离/Fork + `/share/[slug]` 页面 | `TASK-006`, `TASK-010` | 35 min | `FR-103`, `FR-102` | `AC-28`~`AC-31` | `[x]` |

---

## 三、Phase 5：线上回归与交付收官（Hour 6:30 – 8:00）

| 任务 ID | 阶段 | 优先级 | 任务名称 | 核心交付物 | 前置依赖 | 预计工时 | 对应 PRD | 对应验收 | 状态 |
| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :--- | :--- | :---: |
| **TASK-016** | P0 质量门禁 | P0 | 线上部署复验与全量验收回归 | `typecheck` + `build` 零错；双无痕浏览器跑通 [ACCEPTANCE.md](/Users/mysoft/.t3/projects/atoms-demo/docs/ACCEPTANCE.md) 全部 P0 与已交付 P1 用例并填报实测记录 | `TASK-010`（及已完成 P1） | 45 min | `FR-011` | `AC-01`~`AC-36` | `[~]`（本地构建与核心接口/隔离集成测试通过，待配置线上 LLM Key & Neon 后跑公网回归） |
| **TASK-017** | P0 交付文档 | P0 | 交付 `README.md` 与飞书说明文档 | 在线访问链接、30 秒评审导览、架构与关键取舍、已知边界与演进路线图、本地运行指引 | `TASK-016` | 30 min | `FR-011` | `AC-12`, `AC-13` | `[x]` |

---

## 四、三个硬性止损检查点

| 止损点 | 时间节点 | 检查标准 | 止损措施 |
| :--- | :---: | :--- | :--- |
| **Checkpoint 1** | **第 2 小时** | `TASK-001`~`TASK-005` 是否跑通（公网部署 + 零 CDN 运行时 + 握手/预检 Overlay）？ | 严守单文件 `App.jsx` + 原生 CSS，不引入任何多文件打包或外部样式库。 |
| **Checkpoint 2** | **第 4.5 小时** | `TASK-006`~`TASK-010` 全部 P0 是否形成端到端可演示闭环（生成→交互→持久化→刷新→二次迭代→失败/租约保护）？ | 未达成则**冻结全部 P1**，集中修稳 P0。 |
| **Checkpoint 3** | **第 6.5 小时** | 是否已具备可公开提交状态？ | 冻结一切新功能开发，完整保留最后 1.5 小时执行 `TASK-016` 线上回归与 `TASK-017` 文档交付。 |
