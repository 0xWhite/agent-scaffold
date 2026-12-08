"use client";

import { api, ApiError, formatDateTime, getErrorMessage, json, ledgerReason, type Account, type AdminExecutionRow, type LedgerEntry } from "@zomeli/api";
import { AuditOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Form,
  Input,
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
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAdmin } from "./admin-shell";
import { ExecutionStatusTag, executionSearchTerm } from "./execution-detail";
import type { Collection } from "./routes";

const UserQuotaModal = dynamic(() => import("./packages").then(m => m.UserQuotaModal), { ssr: false });

type LedgerRow = LedgerEntry & { id: number; user_id: string; user_email: string; admin_email: string | null };
type UserRow = Account & { active: boolean; package_name: string | null };
type AdminRow = { id: string; email: string; active: boolean; created_at: string };
type Row = UserRow | AdminRow | AdminExecutionRow | LedgerRow;

export function CollectionPage({ collection }: { collection: Collection }) {
  const { openExecution, notifyUnauthorized } = useAdmin();
  const searchParams = useSearchParams();
  const urlExecutionId = collection === "ledger" ? searchParams.get("execution_id") ?? undefined : undefined;

  const [query, setQuery] = useState(urlExecutionId ?? "");
  const [term, setTerm] = useState<string>("");
  const [ledgerExecution, setLedgerExecution] = useState<string | undefined>(urlExecutionId);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [quotaUser, setQuotaUser] = useState<UserRow | null>(null);
  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  const [editUserBusy, setEditUserBusy] = useState(false);
  const [editUserError, setEditUserError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const listRequest = useRef<AbortController | null>(null);
  const [toast, contextHolder] = message.useMessage();

  useEffect(() => {
    if (collection === "ledger") {
      setLedgerExecution(urlExecutionId);
      setQuery(urlExecutionId ?? "");
      setTerm("");
    }
  }, [collection, urlExecutionId]);

  const load = useCallback(async (searchTerm = "", execFilter?: string) => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (execFilter) params.set("execution_id", execFilter);
      if (searchTerm) params.set("q", collection === "executions" ? executionSearchTerm(searchTerm) : searchTerm);
      const result = await api<Row[]>(`/admin/${collection}?${params}`, { signal: controller.signal });
      if (!controller.signal.aborted) setRows(result);
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof ApiError && cause.status === 401) {
          notifyUnauthorized();
        }
        setError(getErrorMessage(cause));
        setRows([]);
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }, [collection, notifyUnauthorized]);

  useEffect(() => {
    void load(term, ledgerExecution);
    return () => listRequest.current?.abort();
  }, [load, term, ledgerExecution]);

  async function createAdmin(values: { email: string; password: string }) {
    setBusy(true);
    setError("");
    try {
      await api<AdminRow>("/admin/admins", json("POST", values));
      setCreateOpen(false);
      toast.success("管理员账号已创建");
      await load(term);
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
      await load(term);
    }
  }, [load, term, toast]);

  const userColumns = useMemo<ColumnsType<UserRow>>(() => [
    { title: "邮箱", dataIndex: "email", key: "email" },
    { title: "用户 ID", dataIndex: "id", key: "id", ellipsis: true },
    { title: "可用积分", dataIndex: "balance", key: "balance", width: 120 },
    { title: "当前套餐", dataIndex: "package_name", width: 150, render: value => value || "无套餐" },
    { title: "状态", dataIndex: "active", key: "active", width: 100, render: active => <Tag color={active ? "green" : "default"}>{active ? "启用" : "已停用"}</Tag> },
    {
      title: "操作",
      key: "actions",
      width: 196,
      fixed: "right",
      render: (_, row) => (
        <Space size="small">
          <Button size="small" onClick={() => { setEditUserError(""); setEditingUser(row); }}>编辑</Button>
          <Button size="small" onClick={() => setQuotaUser(row)}>套餐与额度</Button>
        </Space>
      ),
    },
  ], []);

  const adminColumns = useMemo<ColumnsType<AdminRow>>(() => [
    { title: "邮箱", dataIndex: "email", key: "email" },
    {
      title: "状态",
      dataIndex: "active",
      key: "active",
      width: 130,
      render: (active, row) => (
        <Space>
          <Tag color={active ? "green" : "default"}>{active ? "启用" : "已停用"}</Tag>
          <Popconfirm title={active ? "停用这个管理员账号？" : "重新启用这个管理员账号？"} onConfirm={() => void setAdminActive(row, !active)}>
            <Switch size="small" checked={active} aria-label={`${active ? "停用" : "启用"}${row.email}`} />
          </Popconfirm>
        </Space>
      ),
    },
    { title: "创建时间", dataIndex: "created_at", key: "created_at", width: 190, render: formatDateTime },
  ], [setAdminActive]);

  const executionColumns = useMemo<ColumnsType<AdminExecutionRow>>(() => [
    { title: "状态", dataIndex: "status", key: "status", width: 100, render: (_, row) => <ExecutionStatusTag status={row.status} /> },
    { title: "执行内容", dataIndex: "input_preview", key: "input_preview", width: 320, ellipsis: true, render: value => value || "—" },
    { title: "用户账号", dataIndex: "user_email", key: "user_email", width: 200, ellipsis: true },
    { title: "预计扣费", dataIndex: "price", key: "price", width: 90 },
    { title: "错误信息", dataIndex: "error", key: "error", width: 170, ellipsis: true, render: value => value || "—" },
    { title: "创建时间", dataIndex: "created_at", key: "created_at", width: 190, render: formatDateTime },
    {
      title: "操作",
      key: "actions",
      width: 112,
      fixed: "right",
      render: (_, row) => (
        <Button icon={<AuditOutlined />} size="small" type="link" onClick={() => openExecution(row.id)}>
          查看详情
        </Button>
      ),
    },
  ], [openExecution]);

  const ledgerColumns = useMemo<ColumnsType<LedgerRow>>(() => [
    { title: "用户账号", dataIndex: "user_email", key: "user_email" },
    { title: "用户 ID", dataIndex: "user_id", key: "user_id", ellipsis: true, width: 150 },
    {
      title: "变动",
      dataIndex: "amount",
      key: "amount",
      width: 100,
      render: amount => <span style={{ color: amount < 0 ? "#cf1322" : "#389e0d" }}>{amount > 0 ? "+" : ""}{amount}</span>,
    },
    { title: "类型", dataIndex: "reason", key: "reason", width: 120, render: ledgerReason },
    { title: "原因", dataIndex: "note", key: "note", ellipsis: true, render: value => value || "—" },
    { title: "操作人", dataIndex: "admin_email", width: 200, ellipsis: true, render: value => value || "—" },
    { title: "时间", dataIndex: "created_at", key: "created_at", width: 190, render: formatDateTime },
    {
      title: "关联任务",
      dataIndex: "execution_id",
      key: "execution_id",
      width: 120,
      fixed: "right",
      render: (id: string | null) => id
        ? <Button icon={<AuditOutlined />} size="small" type="link" onClick={() => openExecution(id)}>查看任务</Button>
        : "—",
    },
  ], [openExecution]);

  const columns =
    collection === "users"
      ? userColumns
      : collection === "admins"
        ? adminColumns
        : collection === "executions"
          ? executionColumns
          : ledgerColumns;

  return (
    <>
      {contextHolder}
      <div className="admin-toolbar">
        <Input.Search
          aria-label="搜索"
          placeholder={
            collection === "users" || collection === "admins"
              ? "按邮箱搜索"
              : collection === "executions"
                ? "按用户邮箱、执行 ID 或状态搜索"
                : "按用户邮箱、用户 ID 或执行 ID 搜索"
          }
          value={query}
          onChange={event => setQuery(event.target.value)}
          onSearch={value => {
            setLedgerExecution(undefined);
            setTerm(value.trim());
          }}
          allowClear
        />
        {collection === "admins" && (
          <Button type="primary" onClick={() => { setError(""); setCreateOpen(true); }}>
            添加管理员
          </Button>
        )}
      </div>
      {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
      <Spin spinning={busy}>
        <Table
          key={collection}
          rowKey="id"
          columns={columns as ColumnsType<Row>}
          dataSource={rows}
          pagination={{ pageSize: 20, showSizeChanger: false }}
          scroll={{ x: collection === "ledger" || collection === "executions" ? 1200 : 820 }}
        />
      </Spin>

      {quotaUser && (
        <UserQuotaModal
          key={quotaUser.id}
          user={quotaUser}
          onClose={() => setQuotaUser(null)}
          onChange={() => void load(term)}
        />
      )}

      <Modal
        title="编辑用户"
        open={editingUser !== null}
        onCancel={() => { if (!editUserBusy) setEditingUser(null); }}
        footer={null}
        destroyOnHidden
        mask={{ closable: !editUserBusy }}
      >
        {editingUser && (
          <Form
            key={editingUser.id}
            layout="vertical"
            initialValues={{ email: editingUser.email, active: editingUser.active, password: "" }}
            onFinish={updateUser}
            requiredMark={false}
          >
            <Form.Item label="用户 ID"><Typography.Text copyable>{editingUser.id}</Typography.Text></Form.Item>
            <Form.Item name="email" label="邮箱" rules={[{ required: true, message: "请输入邮箱" }, { type: "email", message: "请输入有效邮箱" }]}>
              <Input autoComplete="off" maxLength={254} />
            </Form.Item>
            <Form.Item
              name="password"
              label="重置密码"
              extra="留空表示不修改；如需重置，请输入至少 10 位新密码，保存后该用户需重新登录。"
              rules={[{ validator: (_, value?: string) => !value || value.length >= 10 ? Promise.resolve() : Promise.reject(new Error("密码至少 10 位")) }]}
            >
              <Input.Password autoComplete="new-password" placeholder="留空则不修改密码" maxLength={256} />
            </Form.Item>
            <Form.Item name="active" label="账号状态" valuePropName="checked" extra="停用后该用户将立即下线且无法登录。">
              <Switch checkedChildren="启用" unCheckedChildren="停用" />
            </Form.Item>
            {editUserError && <Alert type="error" showIcon title={editUserError} style={{ marginBottom: 16 }} />}
            <div className="admin-modal-actions">
              <Button disabled={editUserBusy} onClick={() => setEditingUser(null)}>取消</Button>
              <Button type="primary" htmlType="submit" loading={editUserBusy}>保存</Button>
            </div>
          </Form>
        )}
      </Modal>

      <Modal title="添加管理员账号" open={createOpen} onCancel={() => setCreateOpen(false)} footer={null} destroyOnHidden>
        <Form layout="vertical" onFinish={createAdmin} requiredMark={false}>
          <Form.Item name="email" label="邮箱" rules={[{ required: true }, { type: "email" }]}>
            <Input autoComplete="off" />
          </Form.Item>
          <Form.Item name="password" label="初始密码" extra="至少 10 位；创建后不会再次显示。" rules={[{ required: true }, { min: 10, message: "密码至少 10 位" }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
          <div className="admin-modal-actions">
            <Button onClick={() => setCreateOpen(false)}>取消</Button>
            <Button type="primary" htmlType="submit" loading={busy}>创建账号</Button>
          </div>
        </Form>
      </Modal>
    </>
  );
}
