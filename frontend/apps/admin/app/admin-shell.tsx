"use client";

import { api, fetchCapabilities, getErrorMessage, hasModule, json, onUnauthorized, SITE_CONFIG, type Account, type Capabilities } from "@zomeli/api";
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
  Space,
  Spin,
  Typography,
  message,
} from "antd";
import type { MenuProps } from "antd";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import brandMark from "../../../assets/brand/zomeli-mark.svg";
import { AI_LABELS, groupOfView, isValidView, pathForView, VIEW_PATHS, VIEW_TITLES, viewFromPathname, type AdminView } from "./routes";

const ExecutionDetail = dynamic(() => import("./execution-detail").then(m => m.ExecutionDetail), { ssr: false });

type AdminContextValue = {
  current: Account;
  capabilities: Capabilities | null;
  openExecution: (id: string | null) => void;
  navigateTo: (view: AdminView, opts?: { executionId?: string }) => void;
  notifyUnauthorized: () => void;
};

const AdminContext = createContext<AdminContextValue | null>(null);

export function useAdmin() {
  const value = useContext(AdminContext);
  if (!value) throw new Error("useAdmin must be used inside AdminShell");
  return value;
}

export function AdminShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const activeView = viewFromPathname(pathname);

  const [authState, setAuthState] = useState<"loading" | "authenticated" | "unauthenticated">("loading");
  const [current, setCurrent] = useState<Account | null>(null);
  const [loginReady, setLoginReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [openKeys, setOpenKeys] = useState<string[]>(() => {
    const group = groupOfView(viewFromPathname(pathname));
    return group ? [group] : [];
  });
  const [toast, contextHolder] = message.useMessage();

  const executionId = searchParams.get("execution");

  // Backward compatibility: redirect legacy /?view=<name> URLs to real path routes
  useEffect(() => {
    if (pathname !== "/") return;
    const legacyView = searchParams.get("view");
    if (!isValidView(legacyView)) return;
    const exec = searchParams.get("execution") ?? undefined;
    router.replace(pathForView(legacyView, { execution: exec }));
  }, [pathname, searchParams, router]);

  useEffect(() => {
    setLoginReady(true);
    void fetchCapabilities().then(setCapabilities).catch(() => {});
    void api<Account>("/auth/admin/me")
      .then(account => {
        setCurrent(account);
        setAuthState("authenticated");
      })
      .catch(() => {
        setCurrent(null);
        setAuthState("unauthenticated");
      });
  }, []);

  const notifyUnauthorized = useCallback(() => {
    setCurrent(null);
    setAuthState("unauthenticated");
  }, []);

  useEffect(() => onUnauthorized(notifyUnauthorized), [notifyUnauthorized]);

  useEffect(() => {
    const group = groupOfView(activeView);
    if (group) setOpenKeys(keys => (keys.includes(group) ? keys : [...keys, group]));
  }, [activeView]);

  const openExecution = useCallback((id: string | null) => {
    const nextParams = new URLSearchParams(searchParams.toString());
    if (id) nextParams.set("execution", id);
    else nextParams.delete("execution");
    const qs = nextParams.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  const navigateTo = useCallback((view: AdminView, opts?: { executionId?: string }) => {
    router.push(pathForView(view, { executionId: opts?.executionId }));
  }, [router]);

  const mcpEnabled = hasModule(capabilities, "mcp");
  const ragEnabled = hasModule(capabilities, "rag");
  const skillsEnabled = hasModule(capabilities, "skills");
  const memoryEnabled = hasModule(capabilities, "memory");
  const categoriesEnabled = skillsEnabled || memoryEnabled || ragEnabled;

  const navigation = useMemo<MenuProps["items"]>(() => [
    { key: "dashboard", label: <Link href={VIEW_PATHS.dashboard}>控制台</Link>, icon: <DashboardOutlined /> },
    { key: "executions", label: <Link href={VIEW_PATHS.executions}>执行记录</Link>, icon: <AuditOutlined /> },
    {
      key: "accounts",
      label: "账号管理",
      icon: <TeamOutlined />,
      children: [
        { key: "users", label: <Link href={VIEW_PATHS.users}>用户管理</Link> },
        { key: "admins", label: <Link href={VIEW_PATHS.admins}>管理员账号</Link> },
      ],
    },
    {
      key: "billing",
      label: "计费与套餐",
      icon: <DollarOutlined />,
      children: [
        { key: "package-plans", label: <Link href={VIEW_PATHS["package-plans"]}>套餐管理</Link> },
        { key: "pricing", label: <Link href={VIEW_PATHS.pricing}>积分定价</Link> },
        { key: "ledger", label: <Link href={VIEW_PATHS.ledger}>积分流水</Link> },
      ],
    },
    {
      key: "ai",
      label: "AI 能力",
      icon: <RobotOutlined />,
      children: [
        ...(Object.entries(AI_LABELS) as [keyof typeof AI_LABELS, string][]).map(([key, label]) => ({
          key,
          label: <Link href={VIEW_PATHS[key]}>{label}</Link>,
        })),
        ...(mcpEnabled ? [{ key: "mcp", label: <Link href={VIEW_PATHS.mcp}>MCP 工具</Link> }] : []),
        ...(ragEnabled ? [{ key: "rag", label: <Link href={VIEW_PATHS.rag}>知识库管理</Link> }] : []),
        ...(skillsEnabled ? [{ key: "skills", label: <Link href={VIEW_PATHS.skills}>Skill 技能</Link> }] : []),
        ...(memoryEnabled ? [{ key: "memories", label: <Link href={VIEW_PATHS.memories}>长期记忆</Link> }] : []),
        ...(categoriesEnabled ? [{ key: "categories", label: <Link href={VIEW_PATHS.categories}>分类管理</Link> }] : []),
      ],
    },
  ], [mcpEnabled, ragEnabled, skillsEnabled, memoryEnabled, categoriesEnabled]);

  async function signIn(values: { email: string; password: string }) {
    setSigningIn(true);
    setLoginError("");
    try {
      const account = await api<Account>("/auth/admin/login", json("POST", values));
      setCurrent(account);
      setAuthState("authenticated");
    } catch (cause) {
      setLoginError(getErrorMessage(cause));
    } finally {
      setSigningIn(false);
    }
  }

  async function signOut() {
    try {
      await api("/auth/admin/logout", { method: "POST" });
      setCurrent(null);
      setAuthState("unauthenticated");
    } catch (cause) {
      toast.error(getErrorMessage(cause));
    }
  }

  const contextValue = useMemo<AdminContextValue | null>(
    () => (current ? { current, capabilities, openExecution, navigateTo, notifyUnauthorized } : null),
    [current, capabilities, openExecution, navigateTo, notifyUnauthorized],
  );

  if (authState === "loading") {
    return (
      <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", background: "#f5f6f8" }}>
        <Spin size="large" />
      </main>
    );
  }

  if (!current || !contextValue) {
    return (
      <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", background: "#f5f6f8", padding: 24 }}>
        {contextHolder}
        <section style={{ width: "min(400px, 100%)", background: "white", padding: 32, border: "1px solid #edf0f2", borderRadius: 8 }}>
          <Typography.Title level={3} className="admin-login-brand">
            <Image src={brandMark} alt="" width={30} height={30} />{SITE_CONFIG.adminTitle}
          </Typography.Title>
          <Typography.Paragraph type="secondary">管理员账号登录</Typography.Paragraph>
          {loginError && <Alert type="error" showIcon title={loginError} style={{ marginBottom: 16 }} />}
          <Form method="post" layout="vertical" onFinish={signIn} requiredMark={false}>
            <Form.Item name="email" label="邮箱" rules={[{ required: true }, { type: "email" }]}>
              <Input autoComplete="username" />
            </Form.Item>
            <Form.Item name="password" label="密码" rules={[{ required: true }]}>
              <Input.Password autoComplete="current-password" />
            </Form.Item>
            <Button type="primary" htmlType="submit" block disabled={!loginReady || signingIn} loading={signingIn}>
              登录
            </Button>
          </Form>
          <noscript><p role="alert">登录需要 JavaScript。</p></noscript>
        </section>
      </main>
    );
  }

  return (
    <AdminContext.Provider value={contextValue}>
      <Layout style={{ minHeight: "100dvh", background: "#fff" }}>
        {contextHolder}
        <Layout.Sider breakpoint="lg" collapsedWidth={64} width={224} theme="light" style={{ borderRight: "1px solid #edf0f2" }}>
          <Link href={VIEW_PATHS.dashboard} className="admin-brand">
            <Image src={brandMark} alt="" width={30} height={30} />
            <span className="admin-brand-copy"><span>{SITE_CONFIG.appName}</span><span>{SITE_CONFIG.adminSubtitle}</span></span>
          </Link>
          <Menu
            mode="inline"
            openKeys={openKeys}
            onOpenChange={keys => setOpenKeys(keys as string[])}
            selectedKeys={[activeView]}
            items={navigation}
          />
          <div className="admin-side-footer"><span>管理后台</span><span>权限隔离</span></div>
        </Layout.Sider>
        <Layout style={{ minWidth: 0, background: "#fff" }}>
          <Layout.Header className="admin-header">
            <Typography.Title level={5} style={{ margin: 0 }}>{VIEW_TITLES[activeView]}</Typography.Title>
            <Space>
              <Avatar size="small">{current.email.slice(0, 1).toUpperCase()}</Avatar>
              <Typography.Text className="admin-email">{current.email}</Typography.Text>
              <Button onClick={() => void signOut()}>退出</Button>
            </Space>
          </Layout.Header>
          <Layout.Content className="admin-content">{children}</Layout.Content>
        </Layout>
        {executionId && (
          <ExecutionDetail
            key={executionId}
            id={executionId}
            onClose={() => openExecution(null)}
            onLedger={id => navigateTo("ledger", { executionId: id })}
            onTask={openExecution}
          />
        )}
      </Layout>
    </AdminContext.Provider>
  );
}
