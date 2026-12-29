# Atoms Demo — 技术方案设计文档（TECH_DESIGN v2.0）

## 1. 文档信息与设计原则

### 1.1 文档信息
| 属性 | 内容 |
| :--- | :--- |
| 关联 PRD | [PRD.md](/Users/mysoft/.t3/projects/atoms-demo/docs/PRD.md)（v2.2） |
| 关联任务表 | [TASKS.md](/Users/mysoft/.t3/projects/atoms-demo/docs/TASKS.md) |
| 关联验收表 | [ACCEPTANCE.md](/Users/mysoft/.t3/projects/atoms-demo/docs/ACCEPTANCE.md) |
| 文档版本 | v2.0（已逐项修复 GPT-6.3 编码前终审 B-01 ~ B-07 全部阻断项） |

### 1.2 核心架构原则（四条铁律）
1. **AI 输出 ≠ 状态提交**：模型只产出绑定 `candidate_revision` 与 `candidate_hash` 的 `generation_runs` 候选草稿；必须经过静态契约校验、沙箱预检（内存 Overlay，不写正式库）与服务端 CAS 原子事务后才落盘为 `project_versions`；所有活跃任务必须携带租约（`lease_expires_at`），防止浏览器崩溃或进程中断造成永久占锁。
2. **沙箱零平台权限**：生成代码属于不可信代码，预览 `iframe` 仅允许 `sandbox="allow-scripts"`，严禁 `allow-same-origin`，不向 iframe 传递 API Key 或 Session 凭证；AI 源码绝不直接拼入 HTML/`<script>`/`<style>`，仅在 `MessageChannel` 握手完成后经端口传输。
3. **服务端独占鉴权与数据命名空间**：匿名 Session 由服务端签发高熵 Token 并以 `HttpOnly` Cookie 持有（DB 仅存 Hash）；客户端只能提供资源定位符（`projectId` / `templateId` / `slug`），授权结果与 `app_data.namespace` 完全由服务端独立计算；iframe 仅能发出无 ID 的受控 KV 指令。
4. **核心运行时零第三方 CDN 单点**：React 18 UMD、ReactDOM 18 UMD、Babel Standalone 与基础样式均随本项目同源静态托管并锁版本，父页面拉取缓存后仅将可信运行时内联进 `srcdoc` Bootstrap。

---

## 2. 全链路需求追踪矩阵（FR → 技术模块 → TASK → AC）

| 产品需求（PRD） | 优先级 | 核心技术模块 | 对应任务 | 对应验收用例 |
| :--- | :---: | :--- | :--- | :--- |
| `FR-001` 首页与推荐 Prompt | P0 | `HomePage` + 3 个预置验证 Prompt | `TASK-009` | `AC-01`, `AC-02` |
| `FR-002` 真实 AI 应用生成 | P0 | `AgentOrchestrator` + `BuilderAgent` + OpenAI-Compatible SDK | `TASK-007` | `AC-02`, `AC-03` |
| `FR-003` 智能体真实执行进度 | P0 | POST SSE (`fetch + ReadableStream`) + 真实事件状态机 | `TASK-008`, `TASK-010` | `AC-02`, `AC-03` |
| `FR-004` 零 CDN 隔离实时预览 | P0 | `public/runtime/*` + `PreviewHost` + `MessageChannel` + Babel Classic JSX | `TASK-004`, `TASK-005` | `AC-03`, `AC-04`, `AC-15`, `AC-16` |
| `FR-005` 多轮对话完整源码迭代 | P0 | 迭代上下文（当前源码 + `storageKeys` 兼容约束）+ 原子提交 | `TASK-007`, `TASK-008` | `AC-06`, `AC-07` |
| `FR-006` 项目持久化 | P0 | PostgreSQL + Drizzle (`projects`, `messages`, `project_versions`) | `TASK-002`, `TASK-006` | `AC-05` |
| `FR-007` 应用业务数据持久化 | P0 | `window.atomsDB` + 预检 Overlay + 资源路由数据 API + 原子 50-key 配额 | `TASK-005`, `TASK-006` | `AC-04`, `AC-05`, `AC-07`, `AC-17`, `AC-23` |
| `FR-008` 我的项目管理（列/开/改/删） | P0 | `/api/projects` 全套 CRUD + 级联清理分享与 `app_data` | `TASK-006`, `TASK-009` | `AC-05`, `AC-11`, `AC-18` |
| `FR-009` 事务保护、租约回收与异常恢复 | P0 | `generation_runs` 租约 + 部分唯一索引 + 候选绑定 + 幂等 `commit`/`cancel`/`fail` | `TASK-002`, `TASK-008` | `AC-08`~`AC-10`, `AC-19`~`AC-22` |
| `FR-010` 匿名身份与隐私隔离 | P0 | `HttpOnly` Cookie Session + 全路由归属鉴权 + Origin 校验 + `no-store` | `TASK-003`, `TASK-006` | `AC-01`, `AC-11`, `AC-23` |
| `FR-011` 公网交付与共享原子限流 | P0 | Vercel 部署 + `rate_limit_buckets` 共享原子限流 + 全局模型调用预算 | `TASK-001`, `TASK-003`, `TASK-017` | `AC-12`~`AC-14`, `AC-24`, `AC-25` |
| `FR-101` / `FR-102` Showcase & Fork | P1 | 静态 `showcaseRegistry` + `ProjectCloneService` | `TASK-013` | `AC-26`, `AC-27` |
| `FR-103` 固定版本公开分享与撤销 | P1 | `ShareService` + 独立公开 DTO + 全接口 `revoked_at` 校验 | `TASK-015` | `AC-28`~`AC-31` |
| `FR-104` 源码只读查看与复制导出 | P1 | `CodeViewer`（只读高亮 + 一键复制 + 导出文件） | `TASK-011` | `AC-32` |
| `FR-105` 历史版本与回滚 | P1 | `/api/projects/[id]/versions/[vid]/restore`（活跃任务返回 `409`） | `TASK-012` | `AC-33`, `AC-34` |
| `FR-106` 受控 1 次 Auto-Fix | P1 | `/api/projects/[id]/runs/[runId]/repair`（服务端原子 `0→1` 预算控制） | `TASK-014` | `AC-35`, `AC-36` |
| `FR-107` 响应式视口预览 | P1 | `PreviewHost` Desktop / Mobile 视口切换 | `TASK-011` | `AC-32` |
| `FR-108` 应用数据重置 | P1 | `DELETE /api/projects/[projectId]/data` + 前端二次确认 | `TASK-011` | `AC-33` |

---

## 3. 技术选型与约束

| 技术领域 | 选定方案 | 关键约束说明 |
| :--- | :--- | :--- |
| **全栈框架** | Next.js 15 (App Router) + TypeScript | 前后端一体，宿主与沙箱 React 实例完全隔离（宿主用 Next 兼容版本，沙箱锁定 React 18 UMD）。 |
| **UI 与图标** | Tailwind CSS v4 + Lucide React | 简洁现代工作台风格。 |
| **LLM 接入** | OpenAI-Compatible SDK（`maxRetries: 0`） | 仅服务端调用；禁止 SDK 静默重试绕过全局调用预算；明确每次最大输出 Token 与超时。 |
| **数据库** | Neon Postgres + Drizzle ORM | 生产环境强制要求 `DATABASE_URL`（缺失直接抛错，**绝不静默降级**）；仅 `NODE_ENV !== 'production'` 且无 `DATABASE_URL` 时允许使用 PGlite 本地持久化兜底。 |
| **共享限流存储** | PostgreSQL `rate_limit_buckets`（第 8 张表） | 无需额外部署 Redis，Serverless 多实例共享原子扣减。 |
| **参数与输出校验** | Zod | 覆盖所有 API 入参、LLM 输出、运行时消息与 `atomsDB` 数据大小校验。 |

---

## 4. 生成应用运行时与沙箱安全契约（G1 + G2 彻底锁定）

### 4.1 唯一运行时加载方案（取消所有分支二义性）
**锁定唯一实现：可信运行时内联进 `srcdoc` Bootstrap，AI 候选源码/CSS 仅通过 `MessageChannel` 传输。**

1. **本地托管静态资产**（由 `scripts/copy-runtime.mjs` 从锁版本 `node_modules` 复制，不访问任何外部 CDN）：
   - `/runtime/react.production.min.js`（React 18.3.1 UMD，全局对象 `window.React`）
   - `/runtime/react-dom.production.min.js`（ReactDOM 18.3.1 UMD，全局对象 `window.ReactDOM`）
   - `/runtime/babel.min.js`（`@babel/standalone` 7.26.x，全局对象 `window.Babel`）
   - `/runtime/base-runtime.css`（自托管基础重置与现代 CSS 变量）
2. **父页面加载与组装**：
   - 父页面首次需要渲染时 `fetch` 上述同源静态资产并缓存在内存；
   - 组装仅包含**可信运行时 + 可信 Bootstrap 脚本**的 `srcdoc`（对内联脚本中的 `</script>` 做转义保护），**绝不将任何 AI 生成的 `code` 或 `css` 字符串拼入 `srcdoc` HTML**。
3. **沙箱属性与 CSP**：
   - `<iframe sandbox="allow-scripts" srcdoc={bootstrapHtml} />`（严禁 `allow-same-origin`、严禁 `allow-top-navigation`、严禁 `allow-popups`）。
   - `srcdoc` 内置 `<meta http-equiv="Content-Security-Policy">`：
     ```text
     default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none';
     ```
   - **父页面 CSP 兼容性**：Next.js 宿主响应不施加会通过 `srcdoc` 继承并阻断 `'unsafe-inline'`/`'unsafe-eval'` 的严格 `script-src` 策略，并在首次部署验证（`TASK-001`）与 `AC-15` 实测确认。

### 4.2 Runtime v1 代码与编译契约
1. **唯一入口**：单文件 `App.jsx`（≤ 120 KB）+ `styles.css`（≤ 40 KB）；必须定义顶层 `function App()` 或 `const App = ...`。
2. **禁止语法**：禁止 `import`、`export`、`require`、`import()`、`window.parent`、`window.top`、`document.cookie`、`localStorage`。服务端使用 Babel/解析器做语法级校验（不依赖脆弱的纯字符串正则作为唯一手段；仅允许在必要时拒绝而不是盲目改写）。
3. **确定性 Babel 编译配置**：
   ```js
   const transformed = window.Babel.transform(code, {
     filename: "App.jsx",
     sourceType: "script",
     presets: [["react", { runtime: "classic" }]],
   });
   ```
   - 强制 Classic JSX Runtime（生成 `React.createElement(...)`，绝不生成 `react/jsx-runtime` 外部导入）；
   - 强制 `sourceType: "script"`，禁止模块转换。
4. **作用域绑定与挂载**：
   - 可信 Bootstrap 构造受控函数执行转译代码，显式注入 `React`, `ReactDOM`, `useState`, `useEffect`, `useMemo`, `useCallback`, `useRef`, `useReducer`, `Fragment`, `atomsDB`（并返回 `typeof App === 'function' ? App : null`）；
   - CSS 严格通过 `styleElement.textContent = css` 写入；
   - 使用 `ReactDOM.createRoot(rootEl).render(...)` 挂载，外层包裹 `RuntimeErrorBoundary` 与 `CommitProbe`。

### 4.3 `MessageChannel` 握手、就绪判定与预检 Overlay（G2 完整闭环）
```text
[iframe Bootstrap 加载完成]
   1. 注册 window 'error' 与 'unhandledrejection' 监听器
   2. 注册一次性 window 'message' 监听（校验 event.source === window.parent）
   3. 向 window.parent 发送 { type: 'BOOTSTRAP_READY', instanceId } (targetOrigin: '*')
        ↓
[父页面 PreviewHost 收到 BOOTSTRAP_READY（校验 event.source === iframe.contentWindow 且 instanceId 匹配）]
   4. 关闭旧实例 port1；创建新 MessageChannel()
   5. 向 iframe.contentWindow 发送 { type: 'INIT_PORT', instanceId, mode: 'preflight' | 'live' } 并转移 port2 (targetOrigin: '*')
        ↓
[iframe Bootstrap 收到唯一一次 INIT_PORT]
   6. 卸载 window 'message' 监听；绑定 port2；通过 port2 回复 { type: 'PORT_READY', instanceId }
        ↓
[父页面发送候选代码]
   7. 通过 port1 发送 { type: 'LOAD_CANDIDATE', instanceId, candidateRevision, candidateHash, code, css }
        ↓
[iframe 编译与挂载]
   8. Babel.transform → 失败直接上报 RUNTIME_ERROR(phase: 'compile')
   9. 顶层执行并检查 typeof App === 'function' → 失败上报 RUNTIME_ERROR(phase: 'eval')
  10. 挂载 <RuntimeErrorBoundary><CommitProbe><App /></CommitProbe></RuntimeErrorBoundary>
  11. CommitProbe 在首次 useEffect 提交后开启 150ms 初始化观察窗口；若窗口期内无 ErrorBoundary / error / unhandledrejection 触发，发送 { type: 'RUNTIME_READY', instanceId, candidateRevision, candidateHash }
```
- **宿主超时保护**：从创建 iframe 到收到 `RUNTIME_READY` 设置 **8 秒超时**，超时判定为 `RUNTIME_TIMEOUT`，立即销毁 iframe 与 `port1`。
- **预检模式（`mode: 'preflight'`）内存 Overlay 规则**：
  - `atomsDB.get(key)`：优先读内存 Overlay（含已删除墓碑标记），未命中时调用服务端只读 `GET` 读取已有正式数据，确保升级后的应用能用真实历史数据完成预检；
  - `atomsDB.set(key, value)` / `atomsDB.remove(key)`：仅修改父页面持有的内存 Overlay（满足预检期间“读己之写”），**绝不向服务端发起写请求**；
  - 预检失败：直接丢弃 Overlay，正式数据库零变更；
  - 预检成功并完成服务端 `commit` 后：**丢弃预检 Overlay（不重放预检写入）**，销毁预检 iframe，以 `mode: 'live'` 重新挂载一个全新的正式运行 iframe！
- **安全边界声明**：
  - `RUNTIME_READY` 仅是功能性验证信号，绝非服务端安全证明；服务端 `commit` 仍独立校验 Session、归属、租约、`candidateRevision`/`candidateHash` 与 `baseVersionId`；
  - 浏览器 `iframe` 不能保证拦截所有主线程同步死循环；平台提供强制重建预览按钮，并依靠服务端租约机制确保项目永不被永久锁死。

---

## 5. 生成任务租约、状态机与两步原子提交（G3 + G4 彻底锁定）

### 5.1 唯一状态机（终态不可逆）
```text
running (租约 120s)
  ├── LLM 生成 + 服务端静态校验通过 ──> validating (租约 60s, candidate_revision++, candidate_hash=sha256)
  ├── 服务端校验失败且 attempt_count=0 ──> 自动触发服务端修复（仍在 running 内，attempt_count=1，消耗同一修复预算）
  ├── 不可修复失败 / 超时 ──────────────> failed (终态)
  ├── 用户主动取消 ────────────────────> cancelled (终态)
  └── lease_expires_at <= now() ──────> expired (终态)

validating (租约 60s)
  ├── 客户端预检就绪 + CAS commit ─────> committed (终态, result_version_id)
  ├── 客户端预检报错 + repair(0→1) ────> running (租约 120s, attempt_count=1)
  ├── 客户端预检报错 + 不可修/已修过 ──> failed (终态，经由 POST .../fail)
  ├── 用户主动取消 ────────────────────> cancelled (终态)
  └── lease_expires_at <= now() ──────> expired (终态)
```
*注：修复阶段复用 `running` 状态，从而天然受 `UNIQUE INDEX idx_runs_single_active ON generation_runs(project_id) WHERE status IN ('running', 'validating')` 保护。*

### 5.2 租约回收与并发控制（消除永久占锁）
- 每次调用 `POST /api/projects/[id]/generate`、或 `GET /api/projects/[id]`、或 `restore` 前，在**短事务内**按固定顺序执行：
  1. `SELECT ... FROM projects WHERE id = $1 FOR UPDATE` 并校验 `owner_session_id === session.id`；
  2. 原子回收过期任务：
     ```sql
     UPDATE generation_runs
     SET status = 'expired', finished_at = now(), updated_at = now(), error_code = 'LEASE_EXPIRED'
     WHERE project_id = $1 AND status IN ('running', 'validating') AND lease_expires_at <= now();
     ```
  3. 检查是否仍有未过期活跃任务 → 有则返回 `409 Conflict`（返回当前 `runId`、`status`、`leaseExpiresAt`）；
  4. 创建新 `generation_runs`（`status = 'running'`, `base_version_id = project.current_version_id`, `lease_expires_at = now() + interval '120 seconds'`）；
  5. **提交短事务，在事务外执行 LLM 调用**（严禁在等待 LLM 或客户端预检期间持有 DB 事务）。
- 所有 `commit` / `repair` / `fail` / `cancel` 与 SSE 落盘操作均必须校验 `status` 与 `lease_expires_at > now()`；已过期或已取消任务的迟到结果直接丢弃。

### 5.3 候选绑定、幂等 `commit` 与 `repair`/`fail`/`cancel`/`restore` 契约
1. **候选绑定**：客户端在 `commit`、`repair`、`fail` 请求中必须携带 `{ candidateRevision, candidateHash }`；服务端**只使用数据库 `generation_runs.candidate_json` 落版，绝不接受客户端传入的源码**。
2. **幂等 `commit` 事务（`POST /api/projects/[id]/runs/[runId]/commit`）**：
   ```text
   BEGIN
     1. 校验 Session 与项目归属；按统一顺序 FOR UPDATE 锁定 projects，再锁定 generation_runs。
     2. 若 run.status = 'committed' 且 candidateRevision/candidateHash 匹配：
        直接返回 200 { versionId: run.result_version_id, idempotent: true }。
     3. 校验 run.status = 'validating' 且 lease_expires_at > now() 且 candidateRevision/candidateHash 匹配。
     4. NULL 安全校验：projects.current_version_id IS NOT DISTINCT FROM run.base_version_id（不匹配返回 409）。
     5. 插入 project_versions (version_num = COALESCE(MAX, 0) + 1, source_run_id = run.id)。
     6. 更新 projects.current_version_id = newVersionId, updated_at = now()。
     7. 更新 generation_runs.status = 'committed', result_version_id = newVersionId, finished_at = now(), updated_at = now()。
     8. 写入最终 assistant 摘要消息。
   COMMIT
   ```
3. **受控 `repair`（`POST /api/projects/[id]/runs/[runId]/repair`，返回与 `generate` 相同的 POST SSE 流）**：
   - 统一错误分层：仅 `SCHEMA_INVALID`、`CONTRACT_VIOLATION`、`COMPILE_ERROR`、`INIT_RUNTIME_ERROR` 消耗修复预算；`LLM_UNAVAILABLE`、`RATE_LIMITED`、`USER_CANCELLED`、`RUNTIME_ASSET_ERROR` 不消耗且不自动修复；
   - 在短事务内原子抢占修复权：`UPDATE generation_runs SET status = 'running', attempt_count = 1, lease_expires_at = now() + interval '120 seconds', updated_at = now() WHERE id = $runId AND project_id = $projectId AND status = 'validating' AND attempt_count = 0 AND lease_expires_at > now() AND candidate_revision = $rev AND candidate_hash = $hash`；影响行数 = 0 直接返回 `409`；
   - 修复完成后重新写入 `candidate_json`、`candidate_revision = candidate_revision + 1`、新 `candidate_hash` 并转回 `validating`（租约 60s），前端必须销毁旧 iframe 并用新候选重新预检！
4. **显式 `fail`（`POST /api/projects/[id]/runs/[runId]/fail`）**：
   - 客户端预检失败且不可修复或 `attempt_count >= 1` 时调用，校验 `status = 'validating'` 与候选匹配后置为 `failed` 并释放活跃锁。
5. **互斥 `cancel`（`POST /api/projects/[id]/runs/[runId]/cancel`）**：
   - 原子将 `running` / `validating` 置为 `cancelled`（若已 `committed` 则返回 `409` 并告知客户端实际已提交，避免状态撕裂）。
6. **冲突保护 `restore`（`POST /api/projects/[id]/versions/[vid]/restore`）**：
   - 回收过期任务后，若存在未过期活跃生成任务直接返回 `409 Conflict`；否则更新 `projects.current_version_id = vid`（不改动 `app_data`）。

---

## 6. 数据库 Schema（8 张表，含共享限流与完整约束）

```sql
-- 1. 匿名会话表（DB 仅存 Token Hash）
CREATE TABLE sessions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);

-- 2. 项目表
CREATE TABLE projects (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_session_id       UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  title                  TEXT NOT NULL,
  current_version_id     UUID,
  forked_from_type       TEXT,               -- 'showcase' | 'share' | null
  forked_from_ref        TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_projects_owner ON projects(owner_session_id, updated_at DESC);

-- 3. 不可变成功版本表
CREATE TABLE project_versions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id        UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_version_id UUID,
  source_run_id     UUID UNIQUE,             -- 防止同一个 generation_run 被多次落版
  version_num       INT NOT NULL,
  summary           TEXT NOT NULL,
  plan_json         JSONB,
  storage_keys      JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_code       TEXT NOT NULL,
  source_css        TEXT NOT NULL DEFAULT '',
  runtime_version   TEXT NOT NULL DEFAULT '1.0',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, version_num)
);
CREATE INDEX idx_versions_project ON project_versions(project_id, version_num DESC);

-- 4. 生成任务表（含租约与候选绑定）
CREATE TABLE generation_runs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  base_version_id     UUID,
  status              TEXT NOT NULL,         -- 'running' | 'validating' | 'committed' | 'failed' | 'cancelled' | 'expired'
  attempt_count       INT NOT NULL DEFAULT 0,
  candidate_revision  INT NOT NULL DEFAULT 0,
  candidate_hash      TEXT,
  candidate_json      JSONB,
  error_code          TEXT,
  error_message       TEXT,
  result_version_id   UUID,
  lease_expires_at    TIMESTAMPTZ NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at         TIMESTAMPTZ
);
CREATE UNIQUE INDEX idx_runs_single_active
  ON generation_runs(project_id)
  WHERE status IN ('running', 'validating');
CREATE INDEX idx_runs_project_created ON generation_runs(project_id, created_at DESC);

-- 5. 对话消息表
CREATE TABLE messages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role        TEXT NOT NULL,                 -- 'user' | 'assistant'
  agent_name  TEXT,                          -- 'planner' | 'builder' | 'fixer' | null
  content     TEXT NOT NULL,
  metadata    JSONB,
  run_id      UUID REFERENCES generation_runs(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_messages_project ON messages(project_id, created_at ASC);

-- 6. 固定版本分享表
CREATE TABLE shares (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        TEXT NOT NULL UNIQUE,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version_id  UUID NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_shares_project ON shares(project_id, created_at DESC);

-- 7. 应用业务数据隔离存储表
CREATE TABLE app_data (
  namespace   TEXT NOT NULL,
  key         TEXT NOT NULL,
  value       JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (namespace, key)
);

-- 8. 无状态 Serverless 共享原子限流表（G6）
CREATE TABLE rate_limit_buckets (
  scope          TEXT NOT NULL,              -- 'session_gen' | 'ip_gen' | 'global_llm' | 'session_data'
  subject_hash   TEXT NOT NULL,
  window_start   TIMESTAMPTZ NOT NULL,       -- UTC 对齐固定窗口起点
  window_seconds INT NOT NULL,
  used           INT NOT NULL DEFAULT 0,
  PRIMARY KEY (scope, subject_hash, window_start, window_seconds)
);
```

---

## 7. 资源上下文 API、权限边界与原子配额（G5 + G6 彻底锁定）

### 7.1 显式资源上下文的 `atomsDB` 数据 API
彻底废除模糊的通用 `/api/runtime/data`，改为显式资源路径；**iframe 永远只发 `{ type: 'DB_GET' | 'DB_SET' | 'DB_REMOVE', requestId, key, value? }`**，由父页面按当前预览绑定上下文转发至对应接口：

| 场景 | API 路由 | 服务端强制校验 | 服务端计算的 `namespace` |
| :--- | :--- | :--- | :--- |
| **作者项目** | `GET/PUT/DELETE /api/projects/[projectId]/data/[key]`<br>`DELETE /api/projects/[projectId]/data` | 校验 Session Cookie 且 `project.owner_session_id === session.id` | `project:{projectId}` |
| **Showcase 体验** | `GET/PUT/DELETE /api/showcase/[templateId]/data/[key]`<br>`DELETE /api/showcase/[templateId]/data` | 校验 `templateId` 在静态白名单内 + 确保访客 Session Cookie | `showcase:{templateId}:{session.id}` |
| **公开分享页** | `GET/PUT/DELETE /api/public/shares/[slug]/data/[key]`<br>`DELETE /api/public/shares/[slug]/data` | 校验 `slug` 存在、`revoked_at IS NULL` 且关联项目/版本有效 + 确保访客 Session Cookie | `share:{share.id}:{session.id}` |

**原子 50-Key 与 16KB 限额实现**：
1. 校验 `key` 匹配 `/^[a-zA-Z0-9_-]{1,64}$/`；
2. 校验 `Buffer.byteLength(JSON.stringify(value), "utf8") <= 16384`（16 KB UTF-8）；
3. 在写事务内先获取 `SELECT pg_advisory_xact_lock(hashtext($namespace))` 串行化同一命名空间的新增写；
4. 检查该 `key` 是否已存在（存在直接 `UPDATE`，不占新增名额）；不存在则 `SELECT COUNT(*) FROM app_data WHERE namespace = $1`，若 `>= 50` 返回 `400 QUOTA_EXCEEDED`，否则 `INSERT`。

### 7.2 匿名 Session、CSRF、缓存与撤销全链路
- **Cookie 规范**：32 字节 `crypto.randomBytes(32).toString('base64url')`，DB 仅存 `HMAC-SHA256(SESSION_SECRET, token)`；Cookie 属性 `HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`（生产加 `Secure`）。
- **首次稳定建会话**：首页与分享页在 Server Component 或首次初始化接口签发 Session Cookie 后再发起并发请求，避免首次访问并发创建多个 Session。
- **写请求防护**：所有 `POST`/`PUT`/`PATCH`/`DELETE` 接口校验 `Origin` / `Host` 一致性（CSRF 防护）。
- **缓存控制**：所有私有接口、Session 接口、分享详情与运行时数据接口统一返回 `Cache-Control: no-store, max-age=0`。
- **分享撤销全链路**：`GET /api/public/shares/[slug]`、`POST /api/public/shares/[slug]/fork` 与分享页全部 `data` 接口均实时校验 `revoked_at IS NULL`，撤销后统一返回 `410 Gone`；删除原项目时级联删除 `shares` 并同步清理 `app_data WHERE namespace = 'project:' || $projectId`。
- **透明声明**：撤销仅拒绝后续服务端访问与数据操作，无法抹除已加载到访客浏览器内存中的代码。

### 7.3 共享原子限流与成本控制（G6）
全部基于 PostgreSQL `rate_limit_buckets` 单事务原子校验与扣减（UTC 固定窗口，避免多维部分扣减）：
- **用户逻辑生成请求**（在 `POST /api/projects/[id]/generate` 创建任务前原子检查，不通过直接返回 `429` + `Retry-After`）：
  - `session_gen`：4 次/分钟、30 次/天；
  - `ip_gen`：15 次/分钟、100 次/天（生产环境仅读取可信平台头 `x-vercel-forwarded-for` / `x-real-ip`，不盲信可伪造的客户端头）。
- **出站模型调用全局预算**（在**每一次实际调用 LLM 前**——Planner、Builder、Fixer 均单独预占，SDK `maxRetries: 0`）：
  - `global_llm`：默认 500 次出站模型调用/天（环境变量 `DAILY_GLOBAL_LLM_CALL_LIMIT` 可配）；超限禁止调用模型并返回 `429`（若 SSE 已建立则发 `generation.failed { code: "RATE_LIMITED" }`）。
- **Runtime 数据写入频控**：`session_data` 60 次写/分钟，防死循环脚本打爆数据库。
- **输出上限**：用户输入 ≤ 3,000 字符；Planner `max_tokens: 600`；Builder/Fixer `max_tokens: 6000`；源码 ≤ 120 KB、CSS ≤ 40 KB；报错回传 LLM 前截断至 ≤ 1,500 字符并脱敏。

---

## 8. 环境变量与部署验证

```env
# 生产必填（Vercel + Neon）；缺失时生产环境启动/请求直接报错，绝不静默降级
DATABASE_URL="postgresql://..."
# 仅服务端使用，绝不加 NEXT_PUBLIC_ 前缀
LLM_BASE_URL="https://api.openai.com/v1"
LLM_API_KEY="sk-..."
LLM_MODEL="gpt-4.1"
LLM_PLANNER_MODEL="gpt-4.1-mini"
SESSION_SECRET="<64-hex-random-secret>"
DAILY_GLOBAL_LLM_CALL_LIMIT="500"
```

- **POST SSE 消费方式**：前端统一使用 `fetch()` + `AbortController` + `response.body.getReader()` + `TextDecoder({ stream: true })` + 跨块缓冲 SSE 解析器（绝不使用仅支持 GET 的原生 `EventSource`）。
- **首小时部署验证**：完成 `TASK-001` 后立即部署 Vercel 验通 Neon DB 读写、同源 `/runtime/*.js` 加载、父子 CSP 兼容与最小 LLM 流式响应。
