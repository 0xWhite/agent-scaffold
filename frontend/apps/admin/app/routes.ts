import type { AiView } from "./ai-management";

export type Collection = "users" | "admins" | "executions" | "ledger";
export type AdminView = "dashboard" | Collection | "package-plans" | "pricing" | "mcp" | "rag" | "skills" | "memories" | "categories" | AiView;

export const isAiView = (view: AdminView): view is AiView => view.startsWith("ai-");

export const AI_LABELS: Record<AiView, string> = {
  "ai-providers": "供应商与模型",
  "ai-models": "模型配置",
  "ai-speed": "模型测速",
  "ai-prompts": "Agent Prompt",
};

export const VIEW_TITLES: Record<AdminView, string> = {
  dashboard: "控制台",
  ...AI_LABELS,
  mcp: "MCP 工具",
  rag: "知识库管理",
  skills: "Skill 技能",
  memories: "长期记忆",
  categories: "分类管理",
  pricing: "积分定价",
  users: "用户管理",
  "package-plans": "套餐管理",
  admins: "管理员账号",
  executions: "执行记录",
  ledger: "积分流水",
};

export const VIEW_PATHS: Record<AdminView, string> = {
  dashboard: "/",
  executions: "/executions",
  users: "/users",
  admins: "/admins",
  "package-plans": "/package-plans",
  pricing: "/pricing",
  ledger: "/ledger",
  "ai-providers": "/ai/providers",
  "ai-models": "/ai/models",
  "ai-speed": "/ai/speed",
  "ai-prompts": "/ai/prompts",
  mcp: "/mcp",
  rag: "/rag",
  skills: "/skills",
  memories: "/memories",
  categories: "/categories",
};

const PATH_TO_VIEW = new Map<string, AdminView>(
  (Object.entries(VIEW_PATHS) as [AdminView, string][]).map(([view, path]) => [path, view]),
);

const VALID_VIEWS = new Set<AdminView>(Object.keys(VIEW_PATHS) as AdminView[]);

export function isValidView(raw: string | null): raw is AdminView {
  return raw !== null && VALID_VIEWS.has(raw as AdminView);
}

export function viewFromPathname(pathname: string): AdminView {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return PATH_TO_VIEW.get(normalized) ?? "dashboard";
}

export function groupOfView(view: AdminView): string | null {
  if (view === "users" || view === "admins") return "accounts";
  if (view === "package-plans" || view === "pricing" || view === "ledger") return "billing";
  if (view === "mcp" || view === "rag" || view === "skills" || view === "memories" || view === "categories" || isAiView(view)) return "ai";
  return null;
}

export function pathForView(view: AdminView, params?: { executionId?: string; execution?: string }): string {
  const base = VIEW_PATHS[view];
  const query = new URLSearchParams();
  if (params?.executionId) query.set("execution_id", params.executionId);
  if (params?.execution) query.set("execution", params.execution);
  const qs = query.toString();
  return qs ? `${base}?${qs}` : base;
}
