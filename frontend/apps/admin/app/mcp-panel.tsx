"use client";

import { api, formatDateTime, getErrorMessage, json, type McpServer } from "@zomeli/api";
import { ApiOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import { Alert, Button, Form, Input, Modal, Popconfirm, Space, Switch, Table, Tag, Typography, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useState } from "react";

type ServerFormValues = {
  key: string;
  name: string;
  url: string;
  auth_token?: string;
  clear_auth?: boolean;
  enabled: boolean;
  requires_approval: boolean;
};

export function McpPanel() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<McpServer | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, contextHolder] = message.useMessage();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<McpServer[]>("/admin/mcp/servers");
      setServers(data);
    } catch (cause) {
      setError(getErrorMessage(cause, "加载 MCP 服务失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setModalOpen(true);
  }

  function openEdit(row: McpServer) {
    setEditing(row);
    setModalOpen(true);
  }

  async function save(values: ServerFormValues) {
    setSaving(true);
    try {
      if (editing) {
        await api<McpServer>(
          `/admin/mcp/servers/${editing.id}`,
          json("PATCH", {
            name: values.name,
            url: values.url,
            auth_token: values.auth_token?.trim() || undefined,
            clear_auth: Boolean(values.clear_auth),
            enabled: values.enabled,
            requires_approval: values.requires_approval,
          }),
        );
        toast.success("MCP 服务已更新");
      } else {
        await api<McpServer>(
          "/admin/mcp/servers",
          json("POST", {
            key: values.key.trim().toLowerCase(),
            name: values.name,
            url: values.url,
            auth_token: values.auth_token?.trim() || undefined,
            enabled: values.enabled,
            requires_approval: values.requires_approval,
          }),
        );
        toast.success("MCP 服务已创建");
      }
      setModalOpen(false);
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause, "保存失败"));
    } finally {
      setSaving(false);
    }
  }

  async function syncServer(row: McpServer) {
    setSyncingId(row.id);
    try {
      const updated = await api<McpServer>(`/admin/mcp/servers/${row.id}/sync`, { method: "POST" });
      setServers(prev => prev.map(item => (item.id === updated.id ? updated : item)));
      toast.success(`同步成功，共发现 ${updated.tool_count} 个工具`);
    } catch (cause) {
      toast.error(getErrorMessage(cause, "同步失败"));
      await load();
    } finally {
      setSyncingId(null);
    }
  }

  async function toggleField(row: McpServer, field: "enabled" | "requires_approval", value: boolean) {
    try {
      const updated = await api<McpServer>(`/admin/mcp/servers/${row.id}`, json("PATCH", { [field]: value }));
      setServers(prev => prev.map(item => (item.id === updated.id ? updated : item)));
    } catch (cause) {
      toast.error(getErrorMessage(cause, "更新失败"));
    }
  }

  async function removeServer(row: McpServer) {
    try {
      await api(`/admin/mcp/servers/${row.id}`, { method: "DELETE" });
      toast.success("已删除");
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause, "删除失败"));
    }
  }

  const columns: ColumnsType<McpServer> = [
    {
      title: "服务名称",
      dataIndex: "name",
      render: (name: string, row) => (
        <Space orientation="vertical" size={0}>
          <Typography.Text strong>{name}</Typography.Text>
          <Typography.Text type="secondary" code>{row.key}</Typography.Text>
        </Space>
      ),
    },
    {
      title: "连接地址",
      dataIndex: "url",
      ellipsis: true,
      render: (url: string, row) => (
        <Space orientation="vertical" size={0}>
          <Typography.Text>{url}</Typography.Text>
          {row.has_auth && <Typography.Text type="secondary" style={{ fontSize: 12 }}>鉴权：{row.auth_hint}</Typography.Text>}
        </Space>
      ),
    },
    {
      title: "已同步工具",
      dataIndex: "tool_count",
      width: 140,
      render: (count: number, row) => (
        <Space orientation="vertical" size={2}>
          <Tag color={count > 0 ? "blue" : "default"}>{count} 个工具</Tag>
          {row.last_synced_at && <Typography.Text type="secondary" style={{ fontSize: 11 }}>{formatDateTime(row.last_synced_at)}</Typography.Text>}
          {row.last_error && <Typography.Text type="danger" style={{ fontSize: 11 }}>{row.last_error}</Typography.Text>}
        </Space>
      ),
    },
    {
      title: "执行前确认",
      dataIndex: "requires_approval",
      width: 110,
      render: (val: boolean, row) => (
        <Switch size="small" checked={val} onChange={next => void toggleField(row, "requires_approval", next)} />
      ),
    },
    {
      title: "启用",
      dataIndex: "enabled",
      width: 80,
      render: (val: boolean, row) => (
        <Switch size="small" checked={val} onChange={next => void toggleField(row, "enabled", next)} />
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 248,
      fixed: "right",
      render: (_, row) => (
        <Space size="small">
          <Button size="small" icon={<ReloadOutlined />} loading={syncingId === row.id} onClick={() => void syncServer(row)}>同步工具</Button>
          <Button size="small" onClick={() => openEdit(row)}>编辑</Button>
          <Popconfirm title="确认删除该 MCP 服务？" onConfirm={() => void removeServer(row)}>
            <Button size="small" danger>删除</Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {contextHolder}
      <div className="admin-toolbar" style={{ justifyContent: "space-between" }}>
        <Space>
          <ApiOutlined />
          <Typography.Text type="secondary">
            接入标准 MCP Server（Streamable HTTP），同步后的工具将自动暴露给 Agent。
          </Typography.Text>
        </Space>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>添加 MCP 服务</Button>
      </div>
      {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={servers}
        pagination={false}
        scroll={{ x: 960 }}
        expandable={{
          expandedRowRender: row => (
            row.tools.length === 0 ? (
              <Typography.Text type="secondary">尚未同步到工具，请点击右侧「同步工具」。</Typography.Text>
            ) : (
              <Space orientation="vertical" size={6} style={{ width: "100%" }}>
                {row.tools.map(tool => (
                  <div key={tool.name} style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                    <Tag>{`mcp__${row.key}__${tool.name}`}</Tag>
                    <Typography.Text type="secondary">{tool.description || "无描述"}</Typography.Text>
                  </div>
                ))}
              </Space>
            )
          ),
        }}
      />

      <Modal
        title={editing ? "编辑 MCP 服务" : "添加 MCP 服务"}
        open={modalOpen}
        onCancel={() => { if (!saving) setModalOpen(false); }}
        footer={null}
        destroyOnHidden
      >
        <Form
          key={editing?.id ?? "create"}
          layout="vertical"
          initialValues={
            editing
              ? {
                  key: editing.key,
                  name: editing.name,
                  url: editing.url,
                  auth_token: "",
                  clear_auth: false,
                  enabled: editing.enabled,
                  requires_approval: editing.requires_approval,
                }
              : {
                  key: "",
                  name: "",
                  url: "",
                  auth_token: "",
                  clear_auth: false,
                  enabled: true,
                  requires_approval: false,
                }
          }
          onFinish={values => void save(values)}
          requiredMark={false}
        >
          <Form.Item
            name="key"
            label="唯一标识"
            extra="2-40 位小写字母、数字、连字符或下划线，用作工具命名空间前缀。"
            rules={[{ required: true, message: "请输入唯一标识" }]}
          >
            <Input disabled={editing !== null} placeholder="例如 github、feishu、company-crm" maxLength={40} />
          </Form.Item>
          <Form.Item name="name" label="显示名称" rules={[{ required: true, message: "请输入显示名称" }]}>
            <Input placeholder="例如 公司知识检索 MCP" maxLength={80} />
          </Form.Item>
          <Form.Item name="url" label="MCP 服务地址（Streamable HTTP）" rules={[{ required: true, message: "请输入服务地址" }]}>
            <Input placeholder="https://mcp.example.com/mcp" maxLength={300} />
          </Form.Item>
          <Form.Item
            name="auth_token"
            label="鉴权凭据（可选）"
            extra="支持直接填 Bearer Token，或自定义 Header（如 X-API-Key: xxx）。加密存储，留空保持不变。"
          >
            <Input.Password autoComplete="off" placeholder={editing?.has_auth ? `已配置（${editing.auth_hint}），留空不变` : "可选"} maxLength={1000} />
          </Form.Item>
          {editing?.has_auth && (
            <Form.Item name="clear_auth" label="清除已有鉴权凭据" valuePropName="checked">
              <Switch />
            </Form.Item>
          )}
          <Form.Item name="requires_approval" label="调用前需人工确认（HITL）" valuePropName="checked" extra="开启后，Agent 调用该服务的任何工具前会暂停并向用户弹出确认卡片。">
            <Switch />
          </Form.Item>
          <Form.Item name="enabled" label="启用该服务" valuePropName="checked">
            <Switch />
          </Form.Item>
          <div className="admin-modal-actions">
            <Button disabled={saving} onClick={() => setModalOpen(false)}>取消</Button>
            <Button type="primary" htmlType="submit" loading={saving}>保存</Button>
          </div>
        </Form>
      </Modal>
    </div>
  );
}
