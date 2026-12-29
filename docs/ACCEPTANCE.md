# Atoms Demo — 测试与验收计划（ACCEPTANCE v2.1）

> **关联文档**：[PRD.md](PRD.md)（v2.2） · [TECH_DESIGN.md](TECH_DESIGN.md)（v2.0） · [TASKS.md](TASKS.md)（v2.0） · [SUBMISSION_FEISHU.md](SUBMISSION_FEISHU.md)

## 1. 验收环境与记录口径
- **公网被测地址**：`https://saas-10-11-2-88.taild8ec65.ts.net`
- **外部测试源**：独立公网 Linux 主机（无 Tailscale 客户端、直连公网）执行全链路自动化回归 + 本地/浏览器可视化核验
- **记录时间**：2026-12-29（Asia/Shanghai）
- **严谨口径**：
  - `[x]`：已在最终公网版本通过真实接口/协议回归或本地+浏览器实测验证；
  - `[ ] NOT RUN`：本轮尚未在最终公网浏览器逐一手工触发的边界用例，保持诚实标记不虚假勾选。

---

## 2. P0 交付阻断级验收清单（AC-01 ~ AC-25）

### 2.1 核心生成、预览、持久化与多轮迭代
| ID | 对应需求 | 测试步骤 | 预期结果 | 状态 |
| :--- | :--- | :--- | :--- | :---: |
| **AC-01** | `FR-001`, `FR-010` | 无痕窗口 A 打开公网首页 | 无需注册直接进入；`GET /` 返回 `200`，`GET /api/session` 签发 `HttpOnly; SameSite=Lax; Secure` Cookie | `[x]` |
| **AC-02** | `FR-001`~`FR-003` | 发起真实 AI 应用生成 | 实测 POST SSE 首事件 `1.39s~1.40s` 到达，无缓冲分段送达（676 条事件跨 356 个时间戳），无虚假百分比 | `[x]` |
| **AC-03** | `FR-002`, `FR-004` | 等待首次生成完成并提交 | 候选代码校验通过并经 `POST /runs/:runId/commit` 原子提交为 `v1`（冷生成 41.56s / 缓存复用 4.13s；另含浏览器实测 OKR 看板正常渲染） | `[x]` |
| **AC-04** | `FR-004`, `FR-007` | 写入 `atomsDB` 业务数据并读取 | `PUT /api/projects/:id/data/habits` 返回 `200`，`GET /api/projects/:id/data` 返回 `count=1, limit=50` 及完整记录 | `[x]` |
| **AC-05** | `FR-006`, `FR-007` | 重启线上服务后再查询项目、版本与业务数据 | 执行 `systemctl restart atoms-demo` 后，项目 `v1`、作者 `habits` 与分享访客 B 数据全部从 `.data/pglite` 磁盘完整恢复 | `[x]` |
| **AC-06** | `FR-005` | 在同一项目发起第二轮对话修改 | POST SSE 首事件 `2.0s` 到达，总耗时 `16.87s`（236 条事件），成功提交 `v2` | `[x]` |
| **AC-07** | `FR-005`, `FR-007` | 检查 `v2` 提交后的业务数据 | `GET /api/projects/:id/data/habits` 验证原有 2 条习惯记录 100% 完整保留，未被清空或覆盖 | `[x]` |

### 2.2 事务保护、租约恢复与竞态安全
| ID | 对应需求 | 测试步骤 | 预期结果 | 状态 |
| :--- | :--- | :--- | :--- | :---: |
| **AC-08** | `FR-009` | 触发非法语法或 App 首次 render 主动抛错 | 预检失败，不创建新版本，不推进 `currentVersionId`，上一成功版本完整保留 | `[ ] NOT RUN` |
| **AC-09** | `FR-009` | 生成中途点击「停止/取消」 | 请求中止，`generation_runs` 进入 `cancelled`，迟到响应无法提交新版本 | `[ ] NOT RUN` |
| **AC-10** | `FR-009` | 连续双击发送或并发调用两次 `generate` | 第二次请求返回 `409 Conflict`，数据库仅存在 1 个活跃任务（本地集成测试已验证） | `[ ] NOT RUN` |
| **AC-19** | `FR-009` | `running` 阶段关闭页面并等待租约过期后再次生成 | 旧任务自动回收为 `expired`，新生成成功 | `[ ] NOT RUN` |
| **AC-20** | `FR-009` | `validating` 阶段关闭页面并等待租约过期后再次生成 | 旧任务自动回收为 `expired`，迟到提交被拒绝 | `[ ] NOT RUN` |
| **AC-21** | `FR-009` | 对同一已成功 `commit` 的 `(runId, candidateRevision, candidateHash)` 重复提交 | 公网实测返回 `200` + `idempotent: true` 与相同 `versionId`，无重复版本号 | `[x]` |
| **AC-22** | `FR-009` | 并发发送 `cancel` 与 `commit` 请求 | 仅一个合法终态胜出，数据库状态一致 | `[ ] NOT RUN` |

### 2.3 运行时安全、数据隔离、项目管理与成本保护
| ID | 对应需求 | 测试步骤 | 预期结果 | 状态 |
| :--- | :--- | :--- | :--- | :---: |
| **AC-11** | `FR-010`, `FR-008` | 独立 Session B 请求 Session A 私有项目与数据接口；伪造跨站 `Origin` 发写请求 | 跨会话读取均返回 `404`；跨站 `Origin: https://evil.example.com` 返回 `403 FORBIDDEN_ORIGIN` | `[x]` |
| **AC-12** | `FR-011` | 检查构建产物、公开 API 与 GitHub 仓库 | 零生产 `LLM_API_KEY`、`DATABASE_URL`、`SESSION_SECRET` 泄露；`.env.local` 权限 `600` 且已 gitignore | `[x]` |
| **AC-13** | `FR-011` | 审阅公开仓库 `README.md` | 已包含公网 HTTPS 地址、3 分钟评审导览、架构与取舍、双部署形态说明与安全限流说明 | `[x]` |
| **AC-14** | `FR-007` | 端到端验证至少一个真实延展能力（`atomsDB` 持久化 + Database Inspector） | 真实可读写、支持服务重启恢复与二轮迭代保数据 | `[x]` |
| **AC-15** | `FR-004` | 验证 React/ReactDOM/Babel 零外域 CDN 同源加载 | 公网实测 `/runtime/react.production.min.js` 与 `/runtime/babel.min.js` 均返回 `200` | `[x]` |
| **AC-16** | `FR-004` | 运行含 Hooks、中文文本及 `</script>` 字面量字符串的生成代码 | 源码经 `MessageChannel` 传输，无 HTML 注入（代码逻辑已实现，待浏览器手工边界回归） | `[ ] NOT RUN` |
| **AC-17** | `FR-007`, `FR-009` | 预检失败时的 `atomsDB.set` 不污染数据库 | 预检命中内存 Overlay 并丢弃，数据库原数据不变（代码逻辑已实现，待浏览器手工边界回归） | `[ ] NOT RUN` |
| **AC-18** | `FR-008` | 对项目执行重命名并删除，删除后再访问 | 公网实测 `PATCH` 重命名 `200`，`DELETE` 删除 `200`，删后再 `GET` 返回 `404` | `[x]` |
| **AC-23** | `FR-007`, `FR-010` | 多项目命名空间隔离与 50-key 上限并发压测 | 同命名空间上限 `limit=50` 已生效（本地集成测试已验证 50-key 锁，待公网并发压测） | `[ ] NOT RUN` |
| **AC-24** | `FR-011` | 触发 Session/IP/全站限流返回 `429 + Retry-After` | 线上已启用全站 200/日、单 IP 50/日、单 Session 20/日原子桶与单跳防伪造 XFF（本地已测，线上避免消耗公开额度未强刷触发） | `[ ] NOT RUN` |
| **AC-25** | `FR-011` | 并发发送最后 1 份全站额度请求 | PostgreSQL `rate_limit_buckets` 条件原子 `INSERT ... ON CONFLICT DO UPDATE WHERE used < limit` 保证不穿透 | `[ ] NOT RUN` |

---

## 3. P1 延展能力验收清单（AC-26 ~ AC-36）

| ID | 对应需求 | 测试步骤 | 预期结果 | 状态 |
| :--- | :--- | :--- | :--- | :---: |
| **AC-26** | `FR-101` | 访问精选 Showcase 页面 | 公网实测 `GET /showcase/habit-tracker` 返回 `200`，零等待可用 | `[x]` |
| **AC-27** | `FR-102` | 从 Showcase 点击「Fork 并改造」 | 公网实测 `POST /api/showcase/habit-tracker/fork` 返回 `200` 创建独立项目并可清理删除 | `[x]` |
| **AC-28** | `FR-103` | Session A 发布分享，Session B 写入独立数据并重启服务验证 | 分享页可匿名访问，Session B 写入数据落盘独立命名空间，服务重启后保持完好 | `[x]` |
| **AC-29** | `FR-103` | 分享访客 B 写入数据后检查作者 A 数据与公开接口 DTO | 作者 A 数据完全不受影响；公开接口响应不含 `ownerSessionId`、`messages` 或作者 Prompt | `[x]` |
| **AC-30** | `FR-103` | 作者迭代提交 `v2` 后再次请求先前分享链接 | 公网实测 `/api/public/shares/:slug` 仍锁定 `versionNum: 1`，不随新版本漂移 | `[x]` |
| **AC-31** | `FR-103` | 作者撤销分享后，访客 B 请求详情/读数据/写数据/Fork | 公网实测全部 4 个端点返回 **`410`** 且带 `Cache-Control: no-store, max-age=0` | `[x]` |
| **AC-32** | `FR-104`, `FR-107` | 源码只读查看/复制/ZIP 导出与桌面/移动端视口切换 | 已实现并通过构建验证，待浏览器手工 UI 巡检 | `[ ] NOT RUN` |
| **AC-33** | `FR-105`, `FR-108` | 历史版本回滚与重置应用数据 | 已实现并通过本地测试，待公网浏览器手工巡检 | `[ ] NOT RUN` |
| **AC-34** | `FR-105`, `FR-009` | 生成进行中尝试回滚返回 `409 Conflict` | 服务端活跃锁已实现，待公网并发触发验证 | `[ ] NOT RUN` |
| **AC-35** | `FR-106` | 1 次 Auto-Fix 仍失败后 `attempt_count` 原子 `0→1` 并 `fail` 释放锁 | 服务端状态机已实现，待公网故障注入验证 | `[ ] NOT RUN` |
| **AC-36** | `FR-106`, `FR-009` | 旧 `candidateRevision` 迟到提交被拒绝 | 服务端 revision/hash 强校验已实现，待公网重放验证 | `[ ] NOT RUN` |

---

## 4. 公网端到端实测记录表（2026-12-29）

| 实测项 | 目标 | 实际公网测试结果（`https://saas-10-11-2-88.taild8ec65.ts.net`） |
| :--- | :--- | :--- |
| 健康检查与安全响应头 | `HTTP/2 200` + 6 项安全头 + 无 `X-Powered-By` | **通过**：`{"ok":true,"db":"pglite","llmConfigured":true,"runtimeVersion":"1.0"}`；`X-Frame-Options: DENY` 等 6 项安全头齐全 |
| 匿名 Cookie 与跨站 CSRF 拦截 | `HttpOnly; SameSite=Lax; Secure` + 跨站 `403` | **通过**：`Set-Cookie` 含全部安全标记；伪造 `Origin` 返回 `403 FORBIDDEN_ORIGIN` |
| 首次 AI 生成（POST SSE 零缓冲） | 真实分段流式到达并原子提交 `v1` | **通过**：冷生成总耗时 `41.56s`，首事件 `1.40s` 到达，676 条事件跨 356 个时间戳；复测总耗时 `4.13s`（首事件 `1.39s`）；幂等重复提交返回 `idempotent: true` |
| 服务重启后磁盘持久化恢复 | `systemctl restart atoms-demo` 后不丢数据 | **通过**：重启后项目 `v1`、作者 `habits` 数据、访客 B 分享数据全部 100% 恢复 |
| 第二轮 AI 迭代 + 数据保留 | 提交 `v2` 且保留原有 `atomsDB` 数据 | **通过**：首事件 `2.0s`、总耗时 `16.87s`（236 条事件），`v2` 提交成功且原 `habits` 数据 100% 保留 |
| 双会话越权拦截 + 分享锁定/隔离 + 撤销 `410` | 0 越权、0 污染、全链路 `410` | **通过**：Session B 访问私有项目/数据返回 `404`；分享页写入不污染作者且锁定 `v1`；撤销后 `GET / DATA_GET / DATA_PUT / FORK` 全部返回 `410 + no-store` |
| 浏览器真实生成案例视觉核验 | 预览区真实可交互渲染 | **通过（本地/局域网实测）**：成功生成「团队 OKR 追踪看板」并交互验证；建议提交前在公网域名再跑 1 遍完整浏览器体验 |
