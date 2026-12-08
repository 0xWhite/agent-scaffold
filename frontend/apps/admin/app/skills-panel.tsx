"use client";

import { api, formatDateTime, getErrorMessage, json, type AgentSkill, type AgentSkillFile } from "@zomeli/api";
import { DeleteOutlined, DownloadOutlined, EditOutlined, FolderOpenOutlined, PlusOutlined, ReloadOutlined, ThunderboltOutlined, UploadOutlined } from "@ant-design/icons";
import { Alert, Button, Drawer, Form, Input, Modal, Popconfirm, Radio, Select, Space, Switch, Table, Tag, Typography, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useRef, useState } from "react";

type SkillFormValues = {
  key?: string;
  name: string;
  name_en: string;
  category: string;
  category_en: string;
  description: string;
  description_en: string;
  content: string;
  scope: "global" | "restricted";
  user_ids: string[];
  enabled: boolean;
};

type AdminUserLite = { id: string; email: string };

export function SkillsPanel() {
  const [items, setItems] = useState<AgentSkill[]>([]);
  const [users, setUsers] = useState<AdminUserLite[]>([]);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AgentSkill | null>(null);
  const [saving, setSaving] = useState(false);

  const [genPrompt, setGenPrompt] = useState("");
  const [generating, setGenerating] = useState(false);

  const [filesDrawerSkill, setFilesDrawerSkill] = useState<AgentSkill | null>(null);
  const [drawerFiles, setDrawerFiles] = useState<AgentSkillFile[]>([]);
  const [drawerLoading, setDrawerLoading] = useState(false);

  const [form] = Form.useForm<SkillFormValues>();
  const scopeWatch = Form.useWatch("scope", form);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [toast, contextHolder] = message.useMessage();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [skillsList, usersList] = await Promise.all([
        api<AgentSkill[]>("/admin/skills"),
        api<AdminUserLite[]>("/admin/users").catch(() => []),
      ]);
      setItems(skillsList);
      setUsers(usersList);
    } catch (cause) {
      setError(getErrorMessage(cause, "加载技能列表失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setGenPrompt("");
    form.setFieldsValue({
      key: "",
      name: "",
      name_en: "",
      category: "通用",
      category_en: "General",
      description: "",
      description_en: "",
      content: "",
      scope: "global",
      user_ids: [],
      enabled: true,
    });
    setModalOpen(true);
  }

  function openEdit(row: AgentSkill) {
    setEditing(row);
    setGenPrompt("");
    form.setFieldsValue({
      key: row.key ?? "",
      name: row.name,
      name_en: row.name_en ?? "",
      category: row.category,
      category_en: row.category_en ?? "",
      description: row.description,
      description_en: row.description_en ?? "",
      content: row.content,
      scope: row.scope === "restricted" ? "restricted" : "global",
      user_ids: (row.granted_users ?? []).map(u => u.id),
      enabled: row.enabled,
    });
    setModalOpen(true);
  }

  async function handleImport(file: File | undefined) {
    if (!file) return;
    setImporting(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("scope", "global");
      const created = await api<AgentSkill & { skipped_files?: number }>("/admin/skills/import", {
        method: "POST",
        body: formData,
        timeoutMs: 60_000,
      });
      const extra = (created.file_count ?? 0) > 0 ? `（含 ${created.file_count} 个附属文件）` : "";
      toast.success(`已导入平台技能「${created.name}」${extra}`);
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause, "导入技能包失败"));
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleAiGenerate() {
    if (!genPrompt.trim()) return;
    setGenerating(true);
    try {
      const draft = await api<{
        name: string;
        name_en?: string;
        category: string;
        category_en?: string;
        description: string;
        description_en?: string;
        content: string;
      }>(
        "/admin/skills/generate",
        json("POST", { prompt: genPrompt.trim() }),
      );
      form.setFieldsValue({
        name: draft.name,
        name_en: draft.name_en || "",
        category: draft.category || "通用",
        category_en: draft.category_en || "General",
        description: draft.description || "",
        description_en: draft.description_en || "",
        content: draft.content,
      });
      toast.success("已生成技能草稿，请检查中英文信息后保存");
    } catch (cause) {
      toast.error(getErrorMessage(cause, "AI 生成草稿失败"));
    } finally {
      setGenerating(false);
    }
  }

  async function openFilesDrawer(row: AgentSkill) {
    setFilesDrawerSkill(row);
    setDrawerFiles([]);
    setDrawerLoading(true);
    try {
      setDrawerFiles(await api<AgentSkillFile[]>(`/admin/skills/${row.id}/files`));
    } catch (cause) {
      toast.error(getErrorMessage(cause, "读取附属文件失败"));
    } finally {
      setDrawerLoading(false);
    }
  }

  async function save(values: SkillFormValues) {
    setSaving(true);
    try {
      if (editing) {
        await api<AgentSkill>(`/admin/skills/${editing.id}`, json("PATCH", {
          name: values.name,
          name_en: values.name_en,
          category: values.category,
          category_en: values.category_en,
          description: values.description,
          description_en: values.description_en,
          content: values.content,
          scope: values.scope,
          user_ids: values.scope === "restricted" ? (values.user_ids ?? []) : [],
          enabled: values.enabled,
        }));
        toast.success("已更新平台技能");
      } else {
        await api<AgentSkill>("/admin/skills", json("POST", {
          key: values.key?.trim() || undefined,
          name: values.name,
          name_en: values.name_en,
          category: values.category,
          category_en: values.category_en,
          description: values.description,
          description_en: values.description_en,
          content: values.content,
          scope: values.scope,
          user_ids: values.scope === "restricted" ? (values.user_ids ?? []) : [],
          enabled: values.enabled,
        }));
        toast.success("已创建平台技能");
      }
      setModalOpen(false);
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause, "保存技能失败"));
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(row: AgentSkill, enabled: boolean) {
    try {
      await api<AgentSkill>(`/admin/skills/${row.id}`, json("PATCH", { enabled }));
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause));
    }
  }

  async function remove(row: AgentSkill) {
    try {
      await api(`/admin/skills/${row.id}`, { method: "DELETE" });
      toast.success("已删除平台技能");
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause));
    }
  }

  const columns: ColumnsType<AgentSkill> = [
    {
      title: "技能名称（中 / 英）",
      dataIndex: "name",
      width: 210,
      render: (name, row) => (
        <Space orientation="vertical" size={2}>
          <Typography.Text strong>{name}</Typography.Text>
          {row.name_en && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{row.name_en}</Typography.Text>}
          {row.key && <Typography.Text type="secondary" style={{ fontSize: 11 }}>{row.key}</Typography.Text>}
        </Space>
      ),
    },
    {
      title: "可见范围",
      dataIndex: "scope",
      width: 140,
      render: (scope, row) => scope === "builtin"
        ? <Tag color="blue">官方内置</Tag>
        : scope === "restricted"
          ? <Tag color="orange">指定用户 ({row.granted_users?.length ?? 0})</Tag>
          : <Tag color="purple">全员共享</Tag>,
    },
    {
      title: "分类",
      dataIndex: "category",
      width: 120,
      render: (v, row) => (
        <Space orientation="vertical" size={2}>
          <Tag>{v}</Tag>
          {row.category_en && <Typography.Text type="secondary" style={{ fontSize: 11 }}>{row.category_en}</Typography.Text>}
        </Space>
      ),
    },
    {
      title: "技能包",
      dataIndex: "file_count",
      width: 120,
      render: (count: number | undefined, row) => (count ?? 0) > 0 ? (
        <Button size="small" type="link" icon={<FolderOpenOutlined />} onClick={() => void openFilesDrawer(row)}>
          {count} 个文件
        </Button>
      ) : (
        <Typography.Text type="secondary">单文件</Typography.Text>
      ),
    },
    {
      title: "简介（中 / 英）",
      dataIndex: "description",
      ellipsis: true,
      render: (v, row) => (
        <Space orientation="vertical" size={2}>
          <Typography.Text>{v || "—"}</Typography.Text>
          {row.description_en && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{row.description_en}</Typography.Text>}
        </Space>
      ),
    },
    {
      title: "状态",
      dataIndex: "enabled",
      width: 90,
      render: (enabled, row) => row.scope === "builtin"
        ? <Tag color="green">启用</Tag>
        : <Switch size="small" checked={enabled} onChange={checked => void toggleEnabled(row, checked)} />,
    },
    { title: "更新时间", dataIndex: "updated_at", width: 165, render: v => v ? formatDateTime(v) : "内置" },
    {
      title: "操作",
      key: "actions",
      width: 190,
      fixed: "right",
      render: (_, row) => row.scope === "builtin" ? (
        <Typography.Text type="secondary">只读</Typography.Text>
      ) : (
        <Space size="small">
          <Button size="small" icon={<DownloadOutlined />} href={`/api/admin/skills/${row.id}/export`} target="_blank" />
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(row)}>编辑</Button>
          <Popconfirm title={`删除技能「${row.name}」？`} onConfirm={() => void remove(row)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {contextHolder}
      <input
        ref={fileInputRef}
        type="file"
        accept=".md,.markdown,.txt,.zip"
        style={{ display: "none" }}
        onChange={e => void handleImport(e.target.files?.[0])}
      />
      <div className="admin-toolbar" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <Typography.Text type="secondary">
          管理平台技能包（支持单文件 `.md` 与多文件 `.zip` 技能包、AI 总结生成及按用户定向授权）。
        </Typography.Text>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>刷新</Button>
          <Button icon={<UploadOutlined />} loading={importing} onClick={() => fileInputRef.current?.click()}>导入 .md / .zip</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建平台技能</Button>
        </Space>
      </div>
      {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
      <Table rowKey="id" loading={loading} columns={columns} dataSource={items} pagination={false} scroll={{ x: 1040 }} />

      <Modal
        title={editing ? `编辑平台技能：${editing.name}` : "新建平台技能"}
        open={modalOpen}
        onCancel={() => !saving && setModalOpen(false)}
        footer={null}
        width={680}
        destroyOnHidden
      >
        {!editing && (
          <div style={{ marginBottom: 16, padding: 12, borderRadius: 8, background: "#fafafa", border: "1px solid #f0f0f0" }}>
            <Typography.Text strong style={{ display: "block", marginBottom: 8 }}>
              <ThunderboltOutlined /> AI 辅助生成草稿
            </Typography.Text>
            <Space.Compact style={{ width: "100%" }}>
              <Input
                value={genPrompt}
                onChange={e => setGenPrompt(e.target.value)}
                placeholder="输入一句话需求或粘贴方法论要点，自动整理成下方表单…"
                onPressEnter={() => void handleAiGenerate()}
              />
              <Button type="default" loading={generating} onClick={() => void handleAiGenerate()}>
                生成
              </Button>
            </Space.Compact>
          </div>
        )}
        <Form form={form} layout="vertical" onFinish={values => void save(values)} requiredMark={false}>
          {!editing && (
            <Form.Item name="key" label="唯一标识（可选）" extra="小写字母、数字、下划线或短横线，如 weekly-report">
              <Input maxLength={60} placeholder="留空自动按 ID 索引" />
            </Form.Item>
          )}
          <Space style={{ display: "flex" }} size={12}>
            <Form.Item name="name" label="技能名称（中文）" rules={[{ required: true, whitespace: true, message: "请输入中文技能名称" }]} style={{ flex: 1 }}>
              <Input maxLength={80} placeholder="如：小红书爆款标题" />
            </Form.Item>
            <Form.Item name="name_en" label="技能名称（English）" rules={[{ required: true, whitespace: true, message: "请输入英文技能名称" }]} style={{ flex: 1 }}>
              <Input maxLength={80} placeholder="e.g. Viral Headline Writer" />
            </Form.Item>
          </Space>
          <Space style={{ display: "flex" }} size={12}>
            <Form.Item name="category" label="分类（中文）" rules={[{ required: true, whitespace: true, message: "请输入中文分类" }]} style={{ flex: 1 }}>
              <Input maxLength={40} placeholder="如：文案" />
            </Form.Item>
            <Form.Item name="category_en" label="分类（English）" rules={[{ required: true, whitespace: true, message: "请输入英文分类" }]} style={{ flex: 1 }}>
              <Input maxLength={40} placeholder="e.g. Copywriting" />
            </Form.Item>
          </Space>
          <Form.Item name="scope" label="可见范围">
            <Radio.Group>
              <Radio value="global">全员共享</Radio>
              <Radio value="restricted">仅指定用户可见</Radio>
            </Radio.Group>
          </Form.Item>
          {scopeWatch === "restricted" && (
            <Form.Item name="user_ids" label="授权用户">
              <Select
                mode="multiple"
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="选择可见该技能的用户"
                options={users.map(u => ({ value: u.id, label: u.email }))}
              />
            </Form.Item>
          )}
          <Form.Item name="description" label="简介（中文）" rules={[{ required: true, whitespace: true, message: "请输入中文简介" }]}>
            <Input maxLength={300} placeholder="一句话说明适用场景" />
          </Form.Item>
          <Form.Item name="description_en" label="简介（English）" rules={[{ required: true, whitespace: true, message: "请输入英文简介" }]}>
            <Input maxLength={300} placeholder="One-sentence English description" />
          </Form.Item>
          <Form.Item name="content" label="技能规范（Markdown）" rules={[{ required: true, message: "请输入技能内容" }]}>
            <Input.TextArea rows={8} maxLength={20000} />
          </Form.Item>
          <Form.Item name="enabled" label="启用状态" valuePropName="checked">
            <Switch checkedChildren="启用" unCheckedChildren="停用" />
          </Form.Item>
          <div className="admin-modal-actions">
            <Button disabled={saving} onClick={() => setModalOpen(false)}>取消</Button>
            <Button type="primary" htmlType="submit" loading={saving}>保存</Button>
          </div>
        </Form>
      </Modal>

      <Drawer
        title={filesDrawerSkill ? `技能包文件：${filesDrawerSkill.name}` : "技能包文件"}
        open={filesDrawerSkill !== null}
        onClose={() => setFilesDrawerSkill(null)}
        size="large"
      >
        {drawerLoading ? (
          <Typography.Text type="secondary">加载中…</Typography.Text>
        ) : (
          <Space orientation="vertical" style={{ width: "100%" }} size={16}>
            {filesDrawerSkill && (
              <div>
                <Typography.Text strong>SKILL.md（主规范）</Typography.Text>
                <pre style={{ marginTop: 8, padding: 12, background: "#f7f7f7", borderRadius: 6, overflow: "auto", maxHeight: 240, fontSize: 12 }}>
                  {filesDrawerSkill.content}
                </pre>
              </div>
            )}
            {drawerFiles.map(file => (
              <div key={file.id}>
                <Space style={{ justifyContent: "space-between", width: "100%" }}>
                  <Typography.Text code>{file.path}</Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>{file.size} B</Typography.Text>
                </Space>
                <pre style={{ marginTop: 8, padding: 12, background: "#f7f7f7", borderRadius: 6, overflow: "auto", maxHeight: 240, fontSize: 12 }}>
                  {file.content}
                </pre>
              </div>
            ))}
          </Space>
        )}
      </Drawer>
    </div>
  );
}
