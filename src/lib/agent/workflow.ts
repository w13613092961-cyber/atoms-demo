import { z } from "zod";
import {
  GeneratedAppArtifact,
  GeneratedAppArtifactSchema,
  PlannerOutput,
  PlannerOutputSchema,
  sanitizeErrorMessage,
} from "@/lib/runtime/contract";
import { callLlmStream, extractJsonFromText, LlmServiceError } from "./llm";

export interface SelectedElementContext {
  tagName: string;
  text?: string;
  className?: string;
  id?: string;
}

const PLANNER_SYSTEM_PROMPT = `你是 Atoms 团队的产品经理 Emma（Product Manager）。
根据用户的中文或英文应用需求，输出一个简短、务实、可直接指导单页 React 应用实现的任务计划。
必须严格返回纯 JSON 对象，不要包含任何额外解释：
{
  "title": "简短应用名称（2-20字）",
  "tasks": ["任务1", "任务2", "任务3"]
}
要求：tasks 为 3 到 5 项清晰具体的开发步骤，涵盖界面布局、交互逻辑与数据持久化。`;

const RUNTIME_CONTRACT_RULES = `
严格遵守以下 Generated App Runtime v1 契约（违反任意一条会导致编译失败）：
1. 只能输出单文件 JSX（code）和独立 CSS（css）。允许在 code 内定义多个辅助 React 组件，但必须包含顶层入口函数组件 \`function App()\` 或 \`const App = () => ...\`。
2. 严禁使用 \`import\`、\`export\`、\`require()\`、动态 \`import()\`。
3. 运行时环境已自动注入以下全局变量，可直接使用：
   - \`React\`、\`ReactDOM\`
   - \`useState\`、\`useEffect\`、\`useMemo\`、\`useCallback\`、\`useRef\`、\`useReducer\`、\`Fragment\`
   - \`atomsDB\`：真实后端持久化 Promise API：
     * \`await atomsDB.get(key)\` -> 返回已存 JSON 值或 \`null\`
     * \`await atomsDB.set(key, value)\` -> 持久化保存 JSON 值（key 仅允许字母/数字/下划线/短横线，单条 <= 16KB）
     * \`await atomsDB.remove(key)\` -> 删除该 key
4. 严禁使用 \`localStorage\`、\`sessionStorage\`、\`document.cookie\`、\`window.parent\`、\`window.top\`、\`fetch\` 或外部图片/字体/CDN 链接；图标和图表请直接使用干净的原生 SVG 或 CSS。
5. 数据持久化与兼容性规则：
   - 首次加载时调用 \`atomsDB.get(key)\`，**仅当返回 \`null\` 时才初始化默认示例数据**，绝不可无条件覆盖用户已有数据！
   - 每次增删改查后立即调用 \`atomsDB.set(key, nextData)\` 持久化，确保刷新页面后数据完全保留。
   - 若基于已有版本修改，**必须优先复用原有 storageKeys 并兼容旧数据结构**（新字段提供安全默认值），绝不丢失用户此前录入的数据。
6. 视觉与交互要求：界面现代、干净、响应式美观，交互真实可用（完整表单、筛选、统计、空状态提示、状态反馈；表单提交务必在 onSubmit 中调用 e.preventDefault()，非提交按钮显式写 type="button"）。请保持代码精炼（App.jsx 控制在 120-240 行内，styles.css 控制在 40-80 行内），不要写冗长注释或多余样板代码，以确保快速完整输出。
7. 必须严格输出合法 JSON 对象，字段如下：
{
  "title": "应用标题",
  "summary": "一句话总结本次实现或修改内容",
  "storageKeys": ["用到的 atomsDB key 列表"],
  "code": "完整可运行的 App.jsx 源码字符串",
  "css": "完整 styles.css 样式字符串"
}`;

export const RACE_VARIANT_SPECS = {
  A: {
    key: "A" as const,
    label: "方案 A · 清新极简卡片风",
    styleDirective:
      "视觉方向：采用明亮清爽的浅色背景（#f8fafc + 纯白卡片 + 靛蓝/紫罗兰点缀）、充足留白、圆角卡片与清晰易用的轻量化交互布局。",
  },
  B: {
    key: "B" as const,
    label: "方案 B · 专业深色仪表盘风",
    styleDirective:
      "视觉方向：采用高质感的深色仪表盘风格（#0f172a 深灰蓝底 + #1e293b 卡片 + 翡翠绿/电光紫高亮）、信息密度更高、顶部指标看板 + 醒目的原生 SVG 数据可视化图。",
  },
};

const AdvisorOutputSchema = z.object({
  reply: z.string().trim().min(1).max(2000),
  suggestions: z.array(z.string().trim().min(1).max(120)).max(4).default([]),
});

export async function runAdvisorAgent(params: {
  agent: "emma" | "bob";
  prompt: string;
  existingVersion?: {
    title: string;
    summary: string;
    storageKeys: string[];
    sourceCode: string;
  } | null;
  signal?: AbortSignal;
}): Promise<{ reply: string; suggestions: string[] }> {
  const persona =
    params.agent === "emma"
      ? "你是 Atoms 团队的产品经理 Emma（Product Manager）。你专注于用户价值、功能拆解、交互体验优化与下一步产品迭代建议。"
      : "你是 Atoms 团队的架构师 Bob（Architect）。你专注于组件结构、数据模型设计（atomsDB key 规划）、边界状态与代码可维护性评审。";

  const systemPrompt = `${persona}
请针对用户的问题给出简洁、专业、可直接落地的中文回复（不直接写整段源码）。
必须严格返回纯 JSON：
{
  "reply": "清晰简洁的中文回复（建议分点，控制在 300 字以内）",
  "suggestions": ["可直接发给 @Alex 执行的具体修改指令1", "具体修改指令2"]
}`;

  const contextText = params.existingVersion
    ? `\n【当前项目信息】\n名称：${params.existingVersion.title}\n最近变更：${params.existingVersion.summary}\n持久化数据 Keys：${JSON.stringify(
        params.existingVersion.storageKeys
      )}\n当前源码片段（前 2500 字）：\n${params.existingVersion.sourceCode.slice(0, 2500)}`
    : "\n当前项目尚未生成代码。";

  const raw = await callLlmStream({
    role: "planner",
    systemPrompt,
    userPrompt: `用户提问：${params.prompt}${contextText}`,
    maxTokens: 3000,
    signal: params.signal,
  });

  const parsed = AdvisorOutputSchema.safeParse(extractJsonFromText(raw));
  if (!parsed.success) {
    throw new LlmServiceError("SCHEMA_INVALID", "顾问角色返回格式校验失败。");
  }
  return parsed.data;
}

export async function runPlannerAgent(params: {
  prompt: string;
  signal?: AbortSignal;
}): Promise<PlannerOutput> {
  const raw = await callLlmStream({
    role: "planner",
    systemPrompt: PLANNER_SYSTEM_PROMPT,
    userPrompt: `用户需求：${params.prompt}`,
    maxTokens: 4096,
    signal: params.signal,
  });

  const parsed = PlannerOutputSchema.safeParse(extractJsonFromText(raw));
  if (!parsed.success) {
    throw new LlmServiceError("SCHEMA_INVALID", "Planner 输出格式校验失败。");
  }
  return parsed.data;
}

export async function runBuilderAgent(params: {
  prompt: string;
  plan?: PlannerOutput | null;
  styleDirective?: string;
  selectedElement?: SelectedElementContext | null;
  existingVersion?: {
    title: string;
    sourceCode: string;
    sourceCss: string;
    storageKeys: string[];
  } | null;
  signal?: AbortSignal;
  onDelta?: (totalChars: number) => void;
}): Promise<GeneratedAppArtifact> {
  const systemPrompt = `你是 Atoms 团队的全栈工程师 Alex（Engineer）。
你的目标是交付一个美观、精致、真正可交互、具备真实持久化能力的单文件 React 应用。
${params.styleDirective ? `\n【本次指定设计风格】\n${params.styleDirective}\n` : ""}
${RUNTIME_CONTRACT_RULES}`;

  const elementBlock = params.selectedElement
    ? `\n【用户在预览页点选的目标元素上下文】\n- 标签：<${params.selectedElement.tagName}>\n- 文本：${
        params.selectedElement.text || "(无)"
      }\n- 类名：${params.selectedElement.className || "(无)"}\n- ID：${
        params.selectedElement.id || "(无)"
      }\n请重点围绕该元素及其所属区域精准响应用户的修改要求，保持页面其余功能稳定。\n`
    : "";

  let userPrompt: string;
  if (params.existingVersion) {
    userPrompt = `当前处于【多轮迭代修改模式】。请基于下方现有应用源码，完成用户的新修改需求。
必须保留用户未要求删除的功能，并严格复用已有 storageKeys（${JSON.stringify(
      params.existingVersion.storageKeys
    )}）保持旧数据兼容！
${elementBlock}
【用户修改需求】
${params.prompt}

【当前版本 App.jsx】
${params.existingVersion.sourceCode}

【当前版本 styles.css】
${params.existingVersion.sourceCss}

请输出修改后的完整 JSON 对象。`;
  } else {
    const planText = params.plan
      ? `\n【Emma 拆解的任务计划】\n标题：${params.plan.title}\n步骤：\n${params.plan.tasks
          .map((t, i) => `${i + 1}. ${t}`)
          .join("\n")}\n`
      : "";

    userPrompt = `当前处于【全新应用创建模式】。
【用户需求】
${params.prompt}
${planText}
请输出完整可运行的 JSON 对象。`;
  }

  const raw = await callLlmStream({
    role: "builder",
    systemPrompt,
    userPrompt,
    maxTokens: 24000,
    signal: params.signal,
    onDelta: params.onDelta,
  });

  const parsed = GeneratedAppArtifactSchema.safeParse(extractJsonFromText(raw));
  if (!parsed.success) {
    throw new LlmServiceError(
      "SCHEMA_INVALID",
      `模型产物结构不符合契约：${sanitizeErrorMessage(parsed.error.message)}`
    );
  }
  return parsed.data;
}

export async function runFixerAgent(params: {
  errorCode: string;
  errorMessage: string;
  brokenCode: string;
  brokenCss: string;
  title: string;
  storageKeys: string[];
  signal?: AbortSignal;
  onDelta?: (totalChars: number) => void;
}): Promise<GeneratedAppArtifact> {
  const systemPrompt = `你是 Atoms 团队的错误修复专家 Fixer Agent。
请最小化精准修复下方代码的错误，保持原有全部功能、样式与数据 key 兼容。
${RUNTIME_CONTRACT_RULES}`;

  const userPrompt = `应用标题：${params.title}
已有 storageKeys：${JSON.stringify(params.storageKeys)}
错误类型：${params.errorCode}
错误信息：
${sanitizeErrorMessage(params.errorMessage)}

【待修复的 App.jsx】
${params.brokenCode}

【待修复的 styles.css】
${params.brokenCss}

请修复上述错误，并返回完整的合法 JSON 对象。`;

  const raw = await callLlmStream({
    role: "fixer",
    systemPrompt,
    userPrompt,
    maxTokens: 24000,
    signal: params.signal,
    onDelta: params.onDelta,
  });

  const parsed = GeneratedAppArtifactSchema.safeParse(extractJsonFromText(raw));
  if (!parsed.success) {
    throw new LlmServiceError(
      "SCHEMA_INVALID",
      `修复后的产物结构校验失败：${sanitizeErrorMessage(parsed.error.message)}`
    );
  }
  return parsed.data;
}
