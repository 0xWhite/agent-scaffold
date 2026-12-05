"use client";

import { api, ApiError, fetchCapabilities, formatDateTime, getErrorMessage, hasModule, json, ledgerReason, onUnauthorized, SITE_CONFIG, type Account, type AdminExecutionRow, type Capabilities, type LedgerEntry } from "@zomeli/api";
import {
  AuditOutlined,
  DashboardOutlined,
  DollarOutlined,
  RobotOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Avatar,
  Button,
  Form,
  Input,
  Layout,
  Menu,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import dynamic from "next/dynamic";
import Image from "next/image";
import brandMark from "../../../assets/brand/zomeli-mark.svg";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AiView } from "./ai-management";
import { ExecutionStatusTag, executionSearchTerm } from "./execution-detail";

const AiManagement = dynamic(() => import("./ai-management").then(m => m.AiManagement), { ssr: false });
const McpPanel = dynamic(() => import("./mcp-panel").then(m => m.McpPanel), { ssr: false });
const RagPanel = dynamic(() => import("./rag-panel").then(m => m.RagPanel), { ssr: false });
const SkillsPanel = dynamic(() => import("./skills-panel").then(m => m.SkillsPanel), { ssr: false });
const DashboardPanel = dynamic(() => import("./dashboard").then(m => m.DashboardPanel), { ssr: false });
const ExecutionDetail = dynamic(() => import("./execution-detail").then(m => m.ExecutionDetail), { ssr: false });
const PricingPanel = dynamic(() => import("./pricing/panel").then(m => m.PricingPanel), { ssr: false });
const PackageCatalog = dynamic(() => import("./packages").then(m => m.PackageCatalog), { ssr: false });
const UserQuotaModal = dynamic(() => import("./packages").then(m => m.UserQuotaModal), { ssr: false });

type LedgerRow = LedgerEntry & { id: number; user_id: string; user_email: string; admin_email: string | null };
type UserRow = Account & { active: boolean; package_name: string | null };
type AdminRow = { id: string; email: string; active: boolean; created_at: string };
type Collection = "users" | "admins" | "executions" | "ledger";
type View = "dashboard" | Collection | "package-plans" | "pricing" | "mcp" | "rag" | "skills" | AiView;
const isAi = (v: View): v is AiView => v.startsWith("ai-");
type Selection = { view: View; term?: string; ledgerExecution?: string };
type Row = UserRow | AdminRow | AdminExecutionRow | LedgerRow;

const aiLabels = { "ai-providers": "供应商与模型", "ai-models": "模型配置", "ai-speed": "模型测速", "ai-prompts": "Agent Prompt" };
const viewTitles: Record<View, string> = {
  dashboard: "控制台", ...aiLabels, mcp: "MCP 工具", rag: "知识库管理", skills: "Skill 技能", pricing: "积分定价", users: "用户管理", "package-plans": "套餐管理", admins: "管理员账号", executions: "执行记录", ledger: "积分流水",
};

const validViews = new Set<View>(["dashboard", "users", "package-plans", "pricing", "admins", "executions", "ledger", "ai-providers", "ai-models", "ai-speed", "ai-prompts", "mcp", "rag", "skills"]);

function groupOfView(v: View): string | null {
  if (v === "users" || v === "admins") return "accounts";
  if (v === "package-plans" || v === "pricing" || v === "ledger") return "billing";
  if (v === "mcp" || v === "rag" || v === "skills" || isAi(v)) return "ai";
  return null;
}

function readUrlState(): { view: View; executionId: string | null } {
  if (typeof window === "undefined") return { view: "dashboard", executionId: null };
  const params = new URLSearchParams(window.location.search);
  const rawView = params.get("view") as View | null;
  return {
    view: rawView && validViews.has(rawView) ? rawView : "dashboard",
    executionId: params.get("execution"),
  };
}

function writeUrlState(view: View, executionId: string | null, push = false) {
  try {
    const url = new URL(window.location.href);
    if (view === "dashboard") url.searchParams.delete("view");
    else url.searchParams.set("view", view);
    if (executionId) url.searchParams.set("execution", executionId);
    else url.searchParams.delete("execution");
    const nextUrl = url.pathname + url.search + url.hash;
    if (push) window.history.pushState(null, "", nextUrl);
    else window.history.replaceState(null, "", nextUrl);
  } catch {
    // Ignore history API errors in restricted contexts.
  }
}

export default function Home() {
  const [authState, setAuthState] = useState<"loading" | "authenticated" | "unauthenticated">("loading");
  const [current, setCurrent] = useState<Account | null>(null);
  const [selection, setSelection] = useState<Selection>({ view: "dashboard" });
  const { view, term } = selection;
  const [openKeys, setOpenKeys] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loginReady, setLoginReady] = useState(false);
  const [quotaUser, setQuotaUser] = useState<UserRow | null>(null);
  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  const [editUserBusy, setEditUserBusy] = useState(false);
  const [editUserError, setEditUserError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [executionId, setExecutionId] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const listRequest = useRef<AbortController | null>(null);
  const [toast, contextHolder] = message.useMessage();

  useEffect(() => {
    void fetchCapabilities().then(setCapabilities).catch(() => {});
  }, []);
  const mcpEnabled = hasModule(capabilities, "mcp");
  const ragEnabled = hasModule(capabilities, "rag");
  const skillsEnabled = hasModule(capabilities, "skills");
  const navigation = useMemo(() => [
    { key: "dashboard", label: "控制台", icon: <DashboardOutlined /> },
    { key: "executions", label: "执行记录", icon: <AuditOutlined /> },
    {
      key: "accounts",
      label: "账号管理",
      icon: <TeamOutlined />,
      children: [
        { key: "users", label: "用户管理" },
        { key: "admins", label: "管理员账号" },
      ],
    },
    {
      key: "billing",
      label: "计费与套餐",
      icon: <DollarOutlined />,
      children: [
        { key: "package-plans", label: "套餐管理" },
        { key: "pricing", label: "积分定价" },
        { key: "ledger", label: "积分流水" },
      ],
    },
    {
      key: "ai",
      label: "AI 能力",
      icon: <RobotOutlined />,
      children: [
        ...Object.entries(aiLabels).map(([key, label]) => ({ key, label })),
        ...(mcpEnabled ? [{ key: "mcp", label: "MCP 工具" }] : []),
        ...(ragEnabled ? [{ key: "rag", label: "知识库管理" }] : []),
        ...(skillsEnabled ? [{ key: "skills", label: "Skill 技能" }] : []),
      ],
    },
  ], [mcpEnabled, ragEnabled, skillsEnabled]);

  const load = useCallback(async (collection: Collection, term = "", ledgerExecution?: string) => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (ledgerExecution) params.set("execution_id", ledgerExecution);
      if (term) params.set("q", collection === "executions" ? executionSearchTerm(term) : term);
      const result = await api<Row[]>(`/admin/${collection}?${params}`, { signal: controller.signal });
      if (!controller.signal.aborted) setRows(result);
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof ApiError && cause.status === 401) {
          setCurrent(null);
          setAuthState("unauthenticated");
          setExecutionId(null);
        }
        setError(getErrorMessage(cause));
        setRows([]);
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }, []);

  useEffect(() => {
    setLoginReady(true);
    const initial = readUrlState();
    setSelection({ view: initial.view });
    setExecutionId(initial.executionId);
    void api<Account>("/auth/admin/me")
      .then(account => { setCurrent(account); setAuthState("authenticated"); })
      .catch(() => { setCurrent(null); setAuthState("unauthenticated"); });
    const onPopState = () => {
      const next = readUrlState();
      setSelection({ view: next.view });
      setExecutionId(next.executionId);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => onUnauthorized(() => {
    listRequest.current?.abort();
    setCurrent(null);
    setAuthState("unauthenticated");
    setExecutionId(null);
    setRows([]);
  }), []);

  useEffect(() => {
    const group = groupOfView(view);
    if (group) setOpenKeys(keys => (keys.includes(group) ? keys : [...keys, group]));
  }, [view]);

  useEffect(() => {
    if (current && selection.view !== "dashboard" && selection.view !== "package-plans" && selection.view !== "pricing" && selection.view !== "mcp" && selection.view !== "rag" && selection.view !== "skills" && !isAi(selection.view)) {
      void load(selection.view, selection.term, selection.ledgerExecution);
    }
    return () => listRequest.current?.abort();
  }, [current, selection, load]);

  function openExecution(id: string | null) {
    setExecutionId(id);
    writeUrlState(view, id, false);
  }

  function navigate(next: View, relatedExecution?: string) {
    listRequest.current?.abort();
    setExecutionId(null);
    setRows([]);
    setError("");
    setBusy(false);
    setQuery(relatedExecution ?? "");
    setSelection({ view: next, ledgerExecution: relatedExecution });
    writeUrlState(next, null, true);
  }

  async function signIn(values: { email: string; password: string }) {
    setBusy(true);
    setError("");
    try {
      const account = await api<Account>("/auth/admin/login", json("POST", values));
      setCurrent(account);
      setAuthState("authenticated");
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    try {
      await api("/auth/admin/logout", { method: "POST" });
      setCurrent(null);
      setAuthState("unauthenticated");
      setExecutionId(null);
      setRows([]);
      setBusy(false);
    } catch (cause) {
      toast.error(getErrorMessage(cause));
    }
  }

  async function createAdmin(values: { email: string; password: string }) {
    setBusy(true);
    setError("");
    try {
      await api<AdminRow>("/admin/admins", json("POST", values));
      setCreateOpen(false);
      toast.success("管理员账号已创建");
      await load("admins", term);
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function updateUser(values: { email: string; password?: string; active: boolean }) {
    if (!editingUser || editUserBusy) return;
    setEditUserBusy(true);
    setEditUserError("");
    try {
      const payload: { email: string; active: boolean; password?: string } = {
        email: values.email.trim(),
        active: values.active,
      };
      if (values.password) payload.password = values.password;
      const updated = await api<UserRow>(`/admin/users/${editingUser.id}`, json("PATCH", payload));
      setRows(items => items.map(item => item.id === updated.id ? updated : item));
      setEditingUser(null);
      toast.success("用户信息已更新");
    } catch (cause) {
      setEditUserError(getErrorMessage(cause));
    } finally {
      setEditUserBusy(false);
    }
  }

  const setAdminActive = useCallback(async (row: AdminRow, active: boolean) => {
    try {
      const updated = await api<AdminRow>(`/admin/admins/${row.id}`, json("PATCH", { active }));
      setRows(items => items.map(item => item.id === updated.id ? updated : item));
    } catch (cause) {
      toast.error(getErrorMessage(cause));
      await load("admins", term);
    }
  }, [load, term, toast]);

  const userColumns = useMemo<ColumnsType<UserRow>>(() => [
    { title: "邮箱", dataIndex: "email", key: "email" },
    { title: "用户 ID", dataIndex: "id", key: "id", ellipsis: true },
    { title: "可用积分", dataIndex: "balance", key: "balance", width: 120 },
    { title: "当前套餐", dataIndex: "package_name", width: 150, render: value => value || "无套餐" },
    { title: "状态", dataIndex: "active", key: "active", width: 100, render: active => <Tag color={active ? "green" : "default"}>{active ? "启用" : "已停用"}</Tag> },
    { title: "操作", key: "actions", width: 196, fixed: "right", render: (_, row) => <Space size="small">
      <Button size="small" onClick={() => { setEditUserError(""); setEditingUser(row); }}>编辑</Button>
      <Button size="small" onClick={() => setQuotaUser(row)}>套餐与额度</Button>
    </Space> },
  ], []);
  const adminColumns = useMemo<ColumnsType<AdminRow>>(() => [
    { title: "邮箱", dataIndex: "email", key: "email" },
    { title: "状态", dataIndex: "active", key: "active", width: 130, render: (active, row) => <Space>
      <Tag color={active ? "green" : "default"}>{active ? "启用" : "已停用"}</Tag>
      <Popconfirm title={active ? "停用这个管理员账号？" : "重新启用这个管理员账号？"} onConfirm={() => void setAdminActive(row, !active)}>
        <Switch size="small" checked={active} aria-label={`${active ? "停用" : "启用"}${row.email}`} />
      </Popconfirm>
    </Space> },
    { title: "创建时间", dataIndex: "created_at", key: "created_at", width: 190, render: formatDateTime },
  ], [setAdminActive]);
  const executionColumns = useMemo<ColumnsType<AdminExecutionRow>>(() => [
    { title: "状态", dataIndex: "status", key: "status", width: 100, render: (_, row) => <ExecutionStatusTag status={row.status} /> },
    { title: "执行内容", dataIndex: "input_preview", key: "input_preview", width: 320, ellipsis: true, render: value => value || "—" },
    { title: "用户账号", dataIndex: "user_email", key: "user_email", width: 200, ellipsis: true },
    { title: "预计扣费", dataIndex: "price", key: "price", width: 90 },
    { title: "错误信息", dataIndex: "error", key: "error", width: 170, ellipsis: true, render: value => value || "—" },
    { title: "创建时间", dataIndex: "created_at", key: "created_at", width: 190, render: formatDateTime },
    { title: "操作", key: "actions", width: 112, fixed: "right", render: (_, row) =>
      <Button icon={<AuditOutlined />} size="small" type="link" onClick={() => openExecution(row.id)}>查看详情</Button> },
  ], [view]);
  const ledgerColumns = useMemo<ColumnsType<LedgerRow>>(() => [
    { title: "用户账号", dataIndex: "user_email", key: "user_email" },
    { title: "用户 ID", dataIndex: "user_id", key: "user_id", ellipsis: true, width: 150 },
    { title: "变动", dataIndex: "amount", key: "amount", width: 100, render: amount => <span style={{ color: amount < 0 ? "#cf1322" : "#389e0d" }}>{amount > 0 ? "+" : ""}{amount}</span> },
    { title: "类型", dataIndex: "reason", key: "reason", width: 120, render: ledgerReason },
    { title: "原因", dataIndex: "note", key: "note", ellipsis: true, render: value => value || "—" },
    { title: "操作人", dataIndex: "admin_email", width: 200, ellipsis: true, render: value => value || "—" },
    { title: "时间", dataIndex: "created_at", key: "created_at", width: 190, render: formatDateTime },
    { title: "关联任务", dataIndex: "execution_id", key: "execution_id", width: 120, fixed: "right", render: (id: string | null) => id
      ? <Button icon={<AuditOutlined />} size="small" type="link" onClick={() => openExecution(id)}>查看任务</Button> : "—" },
  ], [view]);

  if (authState === "loading") return <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", background: "#f5f6f8" }}><Spin size="large" /></main>;

  if (!current) return <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", background: "#f5f6f8", padding: 24 }}>
    {contextHolder}
    <section style={{ width: "min(400px, 100%)", background: "white", padding: 32, border: "1px solid #edf0f2", borderRadius: 8 }}>
      <Typography.Title level={3} className="admin-login-brand"><Image src={brandMark} alt="" width={30} height={30} />{SITE_CONFIG.adminTitle}</Typography.Title>
      <Typography.Paragraph type="secondary">管理员账号登录</Typography.Paragraph>
      {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
      <Form method="post" layout="vertical" onFinish={signIn} requiredMark={false}>
        <Form.Item name="email" label="邮箱" rules={[{ required: true }, { type: "email" }]}><Input autoComplete="username" /></Form.Item>
        <Form.Item name="password" label="密码" rules={[{ required: true }]}><Input.Password autoComplete="current-password" /></Form.Item>
        <Button type="primary" htmlType="submit" block disabled={!loginReady || busy} loading={busy}>登录</Button>
      </Form>
      <noscript><p role="alert">登录需要 JavaScript。</p></noscript>
    </section>
  </main>;

  const columns = view === "users" ? userColumns : view === "admins" ? adminColumns : view === "executions" ? executionColumns : ledgerColumns;
  return <Layout style={{ minHeight: "100dvh", background: "#fff" }}>
    {contextHolder}
    <Layout.Sider breakpoint="lg" collapsedWidth={64} width={224} theme="light" style={{ borderRight: "1px solid #edf0f2" }}>
      <div className="admin-brand">
        <Image src={brandMark} alt="" width={30} height={30} />
        <span className="admin-brand-copy"><span>{SITE_CONFIG.appName}</span><span>{SITE_CONFIG.adminSubtitle}</span></span>
      </div>
      <Menu mode="inline" openKeys={openKeys} onOpenChange={keys => setOpenKeys(keys as string[])} selectedKeys={[view]} items={navigation} onClick={({ key }) => navigate(key as View)} />
      <div className="admin-side-footer"><span>管理后台</span><span>权限隔离</span></div>
    </Layout.Sider>
    <Layout style={{ minWidth: 0, background: "#fff" }}>
      <Layout.Header className="admin-header">
        <Typography.Title level={5} style={{ margin: 0 }}>{viewTitles[view]}</Typography.Title>
        <Space><Avatar size="small">{current.email.slice(0, 1).toUpperCase()}</Avatar><Typography.Text className="admin-email">{current.email}</Typography.Text><Button onClick={() => void signOut()}>退出</Button></Space>
      </Layout.Header>
      <Layout.Content className="admin-content">
        {view === "dashboard" ? (
          <DashboardPanel onNavigate={next => navigate(next)} onOpenExecution={openExecution} />
        ) : view === "pricing" ? <PricingPanel /> : view === "mcp" ? <McpPanel /> : view === "rag" ? <RagPanel /> : view === "skills" ? <SkillsPanel /> : isAi(view) ? <AiManagement key={view} view={view} /> : view === "package-plans" ? <PackageCatalog /> : <>
        <div className="admin-toolbar">
          <Input.Search
            aria-label="搜索"
            placeholder={view === "users" || view === "admins"
              ? "按邮箱搜索"
              : view === "executions" ? "按用户邮箱、执行 ID 或状态搜索" : "按用户邮箱、用户 ID 或执行 ID 搜索"}
            value={query}
            onChange={event => setQuery(event.target.value)}
            onSearch={value => setSelection({ view, term: value.trim() })}
            allowClear
          />
          {view === "admins" && <Button type="primary" onClick={() => { setError(""); setCreateOpen(true); }}>添加管理员</Button>}
        </div>
        {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
        <Spin spinning={busy}><Table key={view} rowKey="id" columns={columns as ColumnsType<Row>} dataSource={rows} pagination={{ pageSize: 20, showSizeChanger: false }} scroll={{ x: view === "ledger" || view === "executions" ? 1200 : 820 }} /></Spin>
        </>}
      </Layout.Content>
    </Layout>
    {executionId && <ExecutionDetail key={executionId} id={executionId} onClose={() => openExecution(null)} onLedger={id => navigate("ledger", id)} onTask={openExecution} />}
    {quotaUser && <UserQuotaModal key={quotaUser.id} user={quotaUser} onClose={() => setQuotaUser(null)} onChange={() => void load("users", term)} />}
    <Modal title="编辑用户" open={editingUser !== null} onCancel={() => { if (!editUserBusy) setEditingUser(null); }} footer={null} destroyOnHidden mask={{ closable: !editUserBusy }}>
      {editingUser && <Form key={editingUser.id} layout="vertical" initialValues={{ email: editingUser.email, active: editingUser.active, password: "" }} onFinish={updateUser} requiredMark={false}>
        <Form.Item label="用户 ID"><Typography.Text copyable>{editingUser.id}</Typography.Text></Form.Item>
        <Form.Item name="email" label="邮箱" rules={[{ required: true, message: "请输入邮箱" }, { type: "email", message: "请输入有效邮箱" }]}><Input autoComplete="off" maxLength={254} /></Form.Item>
        <Form.Item
          name="password"
          label="重置密码"
          extra="留空表示不修改；如需重置，请输入至少 10 位新密码，保存后该用户需重新登录。"
          rules={[{ validator: (_, value?: string) => !value || value.length >= 10 ? Promise.resolve() : Promise.reject(new Error("密码至少 10 位")) }]}
        >
          <Input.Password autoComplete="new-password" placeholder="留空则不修改密码" maxLength={256} />
        </Form.Item>
        <Form.Item name="active" label="账号状态" valuePropName="checked" extra="停用后该用户将立即下线且无法登录。"><Switch checkedChildren="启用" unCheckedChildren="停用" /></Form.Item>
        {editUserError && <Alert type="error" showIcon title={editUserError} style={{ marginBottom: 16 }} />}
        <div className="admin-modal-actions"><Button disabled={editUserBusy} onClick={() => setEditingUser(null)}>取消</Button><Button type="primary" htmlType="submit" loading={editUserBusy}>保存</Button></div>
      </Form>}
    </Modal>
    <Modal title="添加管理员账号" open={createOpen} onCancel={() => setCreateOpen(false)} footer={null} destroyOnHidden>
      <Form layout="vertical" onFinish={createAdmin} requiredMark={false}>
        <Form.Item name="email" label="邮箱" rules={[{ required: true }, { type: "email" }]}><Input autoComplete="off" /></Form.Item>
        <Form.Item name="password" label="初始密码" extra="至少 10 位；创建后不会再次显示。" rules={[{ required: true }, { min: 10, message: "密码至少 10 位" }]}><Input.Password autoComplete="new-password" /></Form.Item>
        {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
        <div className="admin-modal-actions"><Button onClick={() => setCreateOpen(false)}>取消</Button><Button type="primary" htmlType="submit" loading={busy}>创建账号</Button></div>
      </Form>
    </Modal>
  </Layout>;
}
