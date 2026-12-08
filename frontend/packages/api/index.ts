export type Account = { id: string; email: string; role: "user" | "admin"; balance: number };
export type LedgerEntry = { amount: number; reason: string; note?: string; execution_id: string | null; created_at: string };
export type Points = { balance: number; price: number; entries: LedgerEntry[] };
export type PackageTerms = {
  name: string;
  name_en?: string;
  description: string;
  description_en?: string;
  points: number;
  duration_days: number;
  active: boolean;
};
export type PackagePlan = PackageTerms & { id: string };
export type PackageGrant = {
  id: string; plan_id: string; plan_name: string; points: number; available: number;
  created_at: string; expires_at: string; active: boolean;
};
export type UserPackages = { plans: PackagePlan[]; current: PackageGrant | null; permanent_points: number };
export type UserQuota = { permanent_points: number; grants: PackageGrant[] };

export type ApiLocale = "zh" | "en";

let activeApiLocale: ApiLocale = "zh";

export function setApiLocale(locale: ApiLocale) {
  activeApiLocale = locale;
}

export function getApiLocale(): ApiLocale {
  if (typeof document !== "undefined") {
    const lang = (document.documentElement.lang || "").toLowerCase();
    if (lang.startsWith("en")) return "en";
    if (lang.startsWith("zh")) return "zh";
  }
  return activeApiLocale;
}

export const ARTIFACT_LABELS: Record<Artifact["kind"], string> = {
  draft: "稿件",
  research: "调研",
  cover: "封面",
  image: "图片",
  video: "视频",
};

const ARTIFACT_LABELS_EN: Record<Artifact["kind"], string> = {
  draft: "Draft",
  research: "Research",
  cover: "Covers",
  image: "Image",
  video: "Video",
};

export function artifactLabel(kind: Artifact["kind"], locale?: ApiLocale): string {
  const loc = locale ?? getApiLocale();
  return loc === "en" ? ARTIFACT_LABELS_EN[kind] : ARTIFACT_LABELS[kind];
}

export function ledgerReasonFor(reason: string, locale: ApiLocale) {
  if (locale === "en") {
    switch (reason) {
      case "initial_grant": return "Initial Credits";
      case "package_grant": return "Package Activated";
      case "admin_adjustment": return "Admin Adjustment";
      case "agent_execution": return "Agent Run";
      default: return reason;
    }
  }
  switch (reason) {
    case "initial_grant": return "初始积分";
    case "package_grant": return "套餐开通";
    case "admin_adjustment": return "后台调整";
    case "agent_execution": return "Agent 执行";
    default: return reason;
  }
}

export function ledgerReason(reason: string) {
  return ledgerReasonFor(reason, getApiLocale());
}

export type ProductInfo = { text_model: string | null };
export type Conversation = { id: string; title: string };
export type ComposerInput = { text: string; attachments: Attachment[]; quote: { execution: string; preview: string } | null; target: Target | null };
export type ResolvedUserInput = {
  id: string;
  question: string;
  selected: string[];
  custom_text?: string;
  status: "approved" | "rejected";
};
export type ProcessStepSummary = {
  id: number;
  label: string;
  category?: string;
  tool_name?: string;
  elapsed_ms?: number;
};
export type FollowupSuggestion = { label: string; prompt: string };
export type CitationItem = { id: string; title: string; excerpt: string; source?: string; url?: string };
export type Message = {
  attachments?: Attachment[];
  input?: ComposerInput;
  id: number;
  execution_id: string;
  quote_preview?: string;
  role: "user" | "assistant";
  content: string;
  artifacts?: Artifact[];
  resolved_inputs?: ResolvedUserInput[];
  todo_list?: TodoListPayload;
  interactive_cards?: InteractiveUiPayload[];
  process_steps?: ProcessStepSummary[];
  followups?: FollowupSuggestion[];
  citations?: CitationItem[];
};
export type ExecutionApproval = {
  id: string;
  execution_id: string;
  tool_call_id: string;
  tool_name: string;
  tool_source: string;
  description: string;
  arguments: Record<string, unknown>;
  approved_arguments: Record<string, unknown> | null;
  status: "pending" | "approved" | "rejected";
  note: string | null;
  created_at: string;
  resolved_at: string | null;
};

export type Execution = {
  id: string; conversation_id: string; request_id: string; parent_id: string | null;
  status: "queued" | "running" | "waiting_approval" | "succeeded" | "failed" | "interrupted" | "cancelled";
  price: number; error: string | null; payload?: { text: string; attachment_ids: string[]; target?: Target };
  label?: string; retryable?: boolean; regenerating?: string;
  pending_approval?: ExecutionApproval | null;
  resolved_inputs?: ResolvedUserInput[];
};
export type AdminExecutionRow = Execution & {
  user_id: string; user_email: string; created_at: string; input_preview: string;
};
export type ExecutionTrace = {
  id: number;
  seq: number;
  step: string;
  modality: string;
  provider_key: string;
  model: string;
  status: "succeeded" | "failed" | "fallback" | string;
  elapsed_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  unit_count: number;
  estimated_points: number | null;
  fallback_from: string | null;
  request_preview: string | null;
  response_preview: string | null;
  error: string | null;
  created_at: string;
};
export type ExecutionUsageSummary = {
  calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  total_elapsed_ms: number;
  estimated_points: number | null;
  fallback_count: number;
};
export type AdminDashboard = {
  days: number;
  executions: {
    total: number;
    succeeded: number;
    failed: number;
    interrupted: number;
    cancelled: number;
    active: number;
    success_rate: number;
    daily: { date: string; succeeded: number; failed: number; total: number }[];
  };
  usage: ExecutionUsageSummary & {
    top_models: {
      provider_key: string;
      model: string;
      modality: string;
      calls: number;
      failed_calls: number;
      total_tokens: number;
      estimated_points: number | null;
    }[];
  };
  points: {
    charged_points: number;
    granted_points: number;
  };
  users: {
    total: number;
    active_in_period: number;
    active_packages: number;
    expiring_soon: number;
  };
  ai: {
    ready_providers: number;
    total_providers: number;
    slots: {
      slot: string;
      label: string;
      provider_key: string;
      provider_name: string;
      model: string;
      ready: boolean;
    }[];
    recent_probes: {
      provider_key: string;
      model: string;
      elapsed_ms: number;
      ping_ms: number | null;
      error: string | null;
      created_at: string;
    }[];
  };
  recent_failures: AdminExecutionRow[];
};
export type AdminExecutionDetail = AdminExecutionRow & {
  updated_at: string;
  input: {
    text: string;
    target: Target | null;
    target_revision: Revision | null;
    attachments: { id: string; name: string | null; mime: string | null }[];
  };
  history: Pick<Message, "role" | "content">[];
  replies: string[];
  artifacts: Artifact[];
  charged_points: number | null;
  ledger_id: number | null;
  usage_summary?: ExecutionUsageSummary;
  traces?: ExecutionTrace[];
};
export type Source = { id: string; title: string; url: string; published_at?: string; excerpt?: string };
export type NoteQuote = { source_id: string; quote: string };
export type ImageItem = { id: string; label: string };
type ResearchBasis = { artifact_id: string; version: number; angle: string; query: string; sources: Source[]; evidence?: NoteQuote[]; limitation?: string | null };
type DraftData = { title: string; body: string; research_basis?: ResearchBasis };
type ResearchData = {
  title: string; query: string; sources: Source[]; observations: string[]; sample_quotes?: NoteQuote[];
  angles: string[]; angle_source_ids?: string[][]; angle_evidence?: NoteQuote[][]; unknowns: string[]; limitation?: string;
};
type CoverData = { title: string; images: ImageItem[] };
type VideoData = { title: string; video: { id: string; duration: number; has_poster?: boolean } };
export type Revision = { version: number; origin: "agent" | "user" | "restore"; created_at: string; data: DraftData | ResearchData | CoverData | VideoData };
export type Artifact = { id: string } & Omit<Revision, "data"> & (
  | { kind: "draft"; data: DraftData }
  | { kind: "research"; data: ResearchData }
  | { kind: "cover"; data: CoverData }
  | { kind: "image"; data: CoverData }
  | { kind: "video"; data: VideoData }
);
export type HistoryEntry = Conversation & { pinned: boolean };
export type Detail = HistoryEntry & { execution: Execution | null; messages: Message[]; artifacts: Artifact[] };
export type Target = { artifact_id: string; version: number; field?: "title" | "body" | "angle" | "image"; excerpt?: string; item_id?: string };
export type Attachment = { id: string; name: string; mime: string };
export type Turn = { quote_execution_id?: string; request_id: string; text: string; attachment_ids: string[]; target?: Target };
export type Retry = { request_id: string };

export type LibraryKind = "note" | "image" | "video";
export type LibraryArea = "history" | "materials";
export type LibraryItem = {
  id: string; kind: LibraryKind; name: string; created_at: string;
  summary?: string; version?: number; preview_url?: string; poster_url?: string; duration?: number;
  source?: "history" | "manual";
};
export type LibraryDetail = LibraryItem & {
  body?: string; download_url?: string; request?: string | null; conversation?: Conversation | null;
  versions?: Omit<Revision, "data">[];
  saved?: boolean;
};
export type LibraryPage = { items: LibraryItem[]; next_offset: number | null };

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const unauthorizedListeners = new Set<() => void>();

export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => { unauthorizedListeners.delete(listener); };
}

export function getErrorMessage(cause: unknown, fallback?: string): string {
  if (cause instanceof Error && cause.message) return cause.message;
  if (fallback) return fallback;
  return getApiLocale() === "en" ? "Operation failed. Please try again." : "操作失败，请重试";
}

const zhDateTime = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
  hour12: false,
});

const enDateTime = new Intl.DateTimeFormat("en-US", {
  year: "numeric", month: "short", day: "2-digit",
  hour: "2-digit", minute: "2-digit",
  hour12: false,
});

export function formatDateTimeFor(value: string, locale: ApiLocale): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return locale === "en" ? enDateTime.format(date) : zhDateTime.format(date);
}

export function formatDateTime(value: string): string {
  return formatDateTimeFor(value, getApiLocale());
}

export async function api<T>(path: string, options: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { timeoutMs = 30_000, signal: externalSignal, headers: rawHeaders, ...init } = options;
  let signal = externalSignal;
  if (timeoutMs > 0 && typeof AbortSignal !== "undefined" && "timeout" in AbortSignal) {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    signal = externalSignal && "any" in AbortSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : externalSignal ?? timeoutSignal;
  }
  const locale = getApiLocale();
  const headers = new Headers(rawHeaders);
  if (!headers.has("Accept-Language")) {
    headers.set("Accept-Language", locale === "en" ? "en" : "zh-CN");
  }
  const response = await fetch(`/api${path}`, { ...init, headers, signal, cache: "no-store" });
  if (!response.ok) {
    const isJson = response.headers.get("content-type")?.includes("application/json");
    const body = isJson ? await response.json().catch(() => null) : null;
    if (response.status === 401 && !/^\/auth\/(user|admin)\/(login|me)$/.test(path)) {
      for (const listener of unauthorizedListeners) listener();
    }
    const fallbackErr = locale === "en" ? `Request failed (${response.status})` : `请求失败（${response.status}）`;
    throw new ApiError(typeof body?.detail === "string" ? body.detail : fallbackErr, response.status);
  }
  if (response.status === 204) return undefined as T;
  const isJson = response.headers.get("content-type")?.includes("application/json");
  if (!isJson) {
    throw new ApiError(
      locale === "en" ? "Server returned a non-JSON response. Please try again." : "服务端返回了非 JSON 响应，请稍后重试",
      response.status,
    );
  }
  return (await response.json()) as T;
}

export function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function isActive(run: Execution | null | undefined) {
  return run?.status === "queued" || run?.status === "running" || run?.status === "waiting_approval";
}

export type ModuleInfo = {
  name: string;
  label: string;
  description: string;
  enabled: boolean;
};

export type Capabilities = {
  modules: string[];
  available: ModuleInfo[];
  details: Record<string, Record<string, unknown>>;
};

export function hasModule(caps: Capabilities | null | undefined, name: string): boolean {
  if (!caps) return false;
  return caps.modules.includes(name);
}

export function fetchCapabilities(): Promise<Capabilities> {
  return api<Capabilities>("/capabilities");
}

export type McpToolInfo = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type McpServer = {
  id: string;
  key: string;
  name: string;
  url: string;
  transport: string;
  has_auth: boolean;
  auth_hint: string | null;
  enabled: boolean;
  requires_approval: boolean;
  tool_count: number;
  tools: McpToolInfo[];
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type RagCategory = {
  id: string;
  name: string;
  name_en: string;
  label?: string;
  sort_order: number;
  document_count?: number;
  created_at?: string;
};

export type RagDocument = {
  id: string;
  scope: "personal" | "global" | "restricted";
  readonly?: boolean;
  category?: string;
  category_en?: string;
  title: string;
  filename: string;
  mime: string;
  size: number;
  status: string;
  chunk_count: number;
  embedding_model: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

export type AdminRagDocument = RagDocument & {
  owner_user_id: string | null;
  owner_email: string | null;
  admin_email: string | null;
  granted_users: { id: string; email: string }[];
};

export type RagChunkPreview = {
  chunk_index: number;
  content: string;
  token_estimate: number;
};

export type RagDocumentDetail = RagDocument & {
  editable: boolean;
  content: string;
  chunks: RagChunkPreview[];
};

export type AdminRagDocumentDetail = AdminRagDocument & {
  editable: boolean;
  content: string;
  chunks: RagChunkPreview[];
};

export type RagSearchResult = {
  document_id: string;
  document_title: string;
  scope?: "personal" | "global" | "restricted";
  chunk_index: number;
  score: number;
  content: string;
};

export type AiModelOption = {
  model_id: string;
  provider_key: string;
  provider_name: string;
  provider_host: string;
};
export type AiModelSlot = {
  key: string;
  label: string;
  provider_key?: "text" | "embedding" | "image" | "video";
  selected_provider_key?: string;
  selected_provider_name?: string;
  effective: string | null;
  override: string | null;
  ready: boolean;
  revision: number;
  project_models?: string[];
  project_model_options?: AiModelOption[];
};
export type AiProviderSummary = {
  key: string;
  modality: "text" | "embedding" | "image" | "video";
  name: string;
  label: string;
  host: string;
  base_url: string;
  ready: boolean;
  source?: "admin" | "env" | "none";
  builtin?: boolean;
  key_hint?: string | null;
  default_model: string | null;
  model_count: number;
  enabled_count: number;
  last_synced_at: string | null;
};
export type ProviderCatalogItem = {
  id: number;
  provider_key: string;
  provider_name?: string;
  provider_host: string;
  provider_label: string;
  model_id: string;
  vendor_group: string;
  enabled: boolean;
  synced_at: string;
};
export type ProviderCatalogResponse = {
  total: number;
  groups: { name: string; count: number }[];
  items: ProviderCatalogItem[];
};
export type AgentPrompt = { key: string; label: string; baseline: string; active: string; draft: string | null; revision: number };
export type ModelProbe = {
  id: number;
  provider_key?: string;
  provider_name?: string;
  model: string;
  elapsed_ms: number;
  ping_ms?: number | null;
  created_at: string;
  error: string | null;
  scheduled?: boolean;
};
export type ProbeTick = {
  id: number;
  status: "ok" | "slow" | "error";
  elapsed_ms: number;
  ping_ms: number | null;
  error: string | null;
  created_at: string;
};
export type ProbeSchedule = {
  enabled: boolean;
  interval_minutes: 15 | 30 | 60;
  last_run_at: string | null;
};
export type ProbeBoardCard = {
  provider_key: string;
  provider_name: string;
  provider_host: string;
  ready: boolean;
  model_id: string;
  vendor_group: string;
  status: "healthy" | "degraded" | "down" | "idle";
  latest_ms: number | null;
  median_ms: number | null;
  ping_ms: number | null;
  availability: number | null;
  total_count: number;
  success_count: number;
  last_error: string | null;
  last_checked_at: string | null;
  ticks: ProbeTick[];
};
export type ProbeBoardResponse = {
  days: number;
  overall_status: "healthy" | "degraded" | "down" | "idle";
  schedule: ProbeSchedule;
  cards: ProbeBoardCard[];
};

export type RateModality = "text" | "image" | "video" | "embedding" | "tool";
export type RateBillingUnit = "per_1m_tokens" | "per_unit" | "per_second";
export type RateCurrency = "CNY" | "USD";
export type RatePricingMode = "markup" | "fixed";
export type RateSettings = { usd_cny: string; points_per_cny: string; default_markup: string };
export type RateCard = {
  modality: RateModality;
  target: string;
  spec: string;
  unit: RateBillingUnit;
  currency: RateCurrency;
  pricing_mode: RatePricingMode;
  markup: string | null;
  min_tokens: number;
  max_tokens: number | null;
  input_cost: string;
  output_cost: string;
  unit_cost: string;
  fixed_input_points: string | null;
  fixed_output_points: string | null;
  fixed_points: string | null;
};
export type RateQuote = {
  effective_markup: string;
  input_cny: string;
  output_cny: string;
  unit_cny: string;
  input_points: string;
  output_points: string;
  unit_points: string;
};
export type PriceBook = { settings: RateSettings; rates: RateCard[] };
export type PriceEvent = { revision: number; version: number; action: "save" | "publish" | "discard"; actor: string; created_at: string; note: string };
export type PriceSnapshot = { revision: number; version: number; draft: boolean; book: PriceBook; quotes: RateQuote[] };
export type PriceState = PriceSnapshot & { published: PriceEvent | null };
export type PriceChange = { object: string; before: Record<string, unknown> | string | null; after: Record<string, unknown> | string | null };
export type PriceDetail = PriceSnapshot & { event: PriceEvent; changes: PriceChange[] };

export type SkillCategory = {
  id: string;
  name: string;
  name_en: string;
  label?: string;
  sort_order: number;
  skill_count?: number;
  created_at?: string;
};

export type AgentSkillFile = {
  id: number;
  path: string;
  mime: string;
  size: number;
  content: string;
};

export type AgentSkill = {
  id: string;
  key: string | null;
  scope: "builtin" | "global" | "restricted" | "personal";
  readonly: boolean;
  name: string;
  name_en?: string;
  description: string;
  description_en?: string;
  category: string;
  category_en?: string;
  content: string;
  enabled: boolean;
  file_count?: number;
  granted_users?: { id: string; email: string }[];
  created_at: string | null;
  updated_at: string | null;
};

export type MemoryCategoryItem = {
  id: string;
  key: string;
  name: string;
  name_en: string;
  label?: string;
  sort_order: number;
  memory_count?: number;
  system?: boolean;
  created_at?: string | null;
};

export type UserMemory = {
  id: string;
  category: string;
  content: string;
  confidence: number;
  source: "manual" | "tool" | "auto";
  source_conversation_id: string | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type AdminUserMemory = UserMemory & {
  user_id: string;
  user_email: string;
  user_auto_extract: boolean;
};

export type AdminMemoriesResponse = {
  summary: {
    total: number;
    enabled: number;
    users_with_memories: number;
    by_source: { auto: number; manual: number; tool: number };
  };
  items: AdminUserMemory[];
};

export type TodoItem = {
  id: string;
  text: string;
  status: "pending" | "in_progress" | "completed";
};

export type TodoListPayload = {
  title: string;
  items: TodoItem[];
};

export type InteractiveUiPayload = {
  id: number;
  title: string;
  html: string;
};
export * from "./site.config.ts";
