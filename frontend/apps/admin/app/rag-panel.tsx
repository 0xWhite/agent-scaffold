"use client";

import { api, formatDateTime, getErrorMessage, json, type Account, type AdminRagDocument, type AdminRagDocumentDetail, type RagCategory } from "@zomeli/api";
import { BookOutlined, PlusOutlined, SyncOutlined, TagsOutlined, UploadOutlined } from "@ant-design/icons";
import { Alert, Button, Divider, Drawer, Form, Input, Modal, Popconfirm, Radio, Segmented, Select, Space, Spin, Table, Tag, Typography, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type ScopeFilter = "all" | "global" | "restricted" | "personal";

type TextFormValues = {
  title: string;
  category: string;
  content: string;
  scope: "global" | "restricted";
  user_ids?: string[];
};

type EditFormValues = {
  title: string;
  category: string;
  scope: "global" | "restricted";
  user_ids?: string[];
};

const scopeTags: Record<AdminRagDocument["scope"], { label: string; color: string }> = {
  global: { label: "公共知识库", color: "green" },
  restricted: { label: "指定用户", color: "blue" },
  personal: { label: "用户私有", color: "default" },
};

export function RagPanel() {
  const router = useRouter();
  const [docs, setDocs] = useState<AdminRagDocument[]>([]);
  const [categories, setCategories] = useState<RagCategory[]>([]);
  const [users, setUsers] = useState<Account[]>([]);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [textOpen, setTextOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadCategory, setUploadCategory] = useState<string>("通用");
  const [uploadScope, setUploadScope] = useState<"global" | "restricted">("global");
  const [uploadUserIds, setUploadUserIds] = useState<string[]>([]);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [editing, setEditing] = useState<AdminRagDocument | null>(null);
  const [saving, setSaving] = useState(false);
  const [reindexingId, setReindexingId] = useState<string | null>(null);
  const [reindexingAll, setReindexingAll] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerDoc, setViewerDoc] = useState<AdminRagDocumentDetail | null>(null);
  const [viewerEditing, setViewerEditing] = useState(false);
  const [viewerTitle, setViewerTitle] = useState("");
  const [viewerContent, setViewerContent] = useState("");
  const [viewerSaving, setViewerSaving] = useState(false);
  const [textScope, setTextScope] = useState<"global" | "restricted">("global");
  const [editScope, setEditScope] = useState<"global" | "restricted">("global");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [toast, contextHolder] = message.useMessage();

  const load = useCallback(async (filter: ScopeFilter = scopeFilter, catFilter: string = categoryFilter) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (filter !== "all") params.set("scope", filter);
      if (catFilter) params.set("category", catFilter);
      const qs = params.toString() ? `?${params.toString()}` : "";
      const [docList, userList, catList] = await Promise.all([
        api<AdminRagDocument[]>(`/admin/rag/documents${qs}`),
        api<Account[]>("/admin/users"),
        api<RagCategory[]>("/admin/rag-categories").catch(() => []),
      ]);
      setDocs(docList);
      setUsers(userList);
      setCategories(catList);
    } catch (cause) {
      setError(getErrorMessage(cause, "加载知识库失败"));
    } finally {
      setLoading(false);
    }
  }, [scopeFilter, categoryFilter]);

  useEffect(() => {
    void load(scopeFilter, categoryFilter);
  }, [load, scopeFilter, categoryFilter]);

  const defaultCategory = categories[0]?.name ?? "通用";

  const categoryOptions = useMemo(() => {
    const opts = categories.map(c => ({
      value: c.name,
      label: c.name_en ? `${c.name} · ${c.name_en}` : c.name,
    }));
    if (opts.length === 0) {
      opts.push({ value: "通用", label: "通用 · General" });
    }
    if (editing?.category && !opts.some(o => o.value === editing.category)) {
      opts.push({
        value: editing.category,
        label: editing.category_en ? `${editing.category} · ${editing.category_en}` : editing.category,
      });
    }
    return opts;
  }, [categories, editing]);

  function resolveCategoryEn(catName: string): string {
    const found = categories.find(c => c.name === catName);
    if (found?.name_en) return found.name_en;
    return catName === "通用" ? "General" : catName;
  }

  function renderCategoryDropdown(menu: React.ReactNode) {
    return (
      <>
        {menu}
        <Divider style={{ margin: "6px 0" }} />
        <div style={{ padding: "0 6px 4px" }}>
          <Button
            type="link"
            size="small"
            icon={<TagsOutlined />}
            onClick={() => {
              setTextOpen(false);
              setUploadOpen(false);
              setEditing(null);
              router.push("/categories?tab=rag");
            }}
          >
            管理知识库分类
          </Button>
        </div>
      </>
    );
  }

  async function createText(values: TextFormValues) {
    setSaving(true);
    try {
      const cat = values.category || defaultCategory;
      await api<AdminRagDocument>(
        "/admin/rag/documents/text",
        json("POST", {
          title: values.title.trim(),
          content: values.content.trim(),
          category: cat,
          category_en: resolveCategoryEn(cat),
          scope: values.scope,
          user_ids: values.scope === "restricted" ? (values.user_ids ?? []) : [],
        }),
      );
      toast.success("知识库文档已创建并索引");
      setTextOpen(false);
      await load(scopeFilter, categoryFilter);
    } catch (cause) {
      toast.error(getErrorMessage(cause, "创建失败"));
    } finally {
      setSaving(false);
    }
  }

  async function submitUpload() {
    if (!uploadFile) {
      toast.error("请先选择要上传的文档");
      return;
    }
    setSaving(true);
    try {
      const form = new FormData();
      form.append("file", uploadFile);
      form.append("category", uploadCategory || defaultCategory);
      form.append("scope", uploadScope);
      form.append("user_ids", uploadScope === "restricted" ? uploadUserIds.join(",") : "");
      await api<AdminRagDocument>("/admin/rag/documents", { method: "POST", body: form, timeoutMs: 60_000 });
      toast.success("文档已上传并完成索引");
      setUploadOpen(false);
      setUploadFile(null);
      setUploadUserIds([]);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await load(scopeFilter, categoryFilter);
    } catch (cause) {
      toast.error(getErrorMessage(cause, "上传失败"));
    } finally {
      setSaving(false);
    }
  }

  function openEdit(row: AdminRagDocument) {
    setEditing(row);
    setEditScope(row.scope === "restricted" ? "restricted" : "global");
  }

  async function saveEdit(values: EditFormValues) {
    if (!editing) return;
    setSaving(true);
    try {
      const cat = values.category || defaultCategory;
      await api<AdminRagDocument>(
        `/admin/rag/documents/${editing.id}`,
        json("PATCH", {
          title: values.title.trim(),
          category: cat,
          category_en: resolveCategoryEn(cat),
          ...(editing.scope !== "personal"
            ? { scope: values.scope, user_ids: values.scope === "restricted" ? (values.user_ids ?? []) : [] }
            : {}),
        }),
      );
      toast.success("已更新知识库权限与信息");
      setEditing(null);
      await load(scopeFilter, categoryFilter);
    } catch (cause) {
      toast.error(getErrorMessage(cause, "更新失败"));
    } finally {
      setSaving(false);
    }
  }

  async function openViewer(row: AdminRagDocument) {
    setViewerOpen(true);
    setViewerLoading(true);
    setViewerEditing(false);
    setViewerDoc(null);
    try {
      const detail = await api<AdminRagDocumentDetail>(`/admin/rag/documents/${row.id}`);
      setViewerDoc(detail);
      setViewerTitle(detail.title);
      setViewerContent(detail.content);
    } catch (cause) {
      toast.error(getErrorMessage(cause, "加载文档内容失败"));
      setViewerOpen(false);
    } finally {
      setViewerLoading(false);
    }
  }

  async function saveViewerContent() {
    if (!viewerDoc || !viewerTitle.trim() || !viewerContent.trim()) return;
    setViewerSaving(true);
    try {
      await api<AdminRagDocument>(
        `/admin/rag/documents/${viewerDoc.id}`,
        json("PATCH", { title: viewerTitle.trim(), content: viewerContent.trim() }),
      );
      toast.success("已保存并重新建立索引");
      const refreshed = await api<AdminRagDocumentDetail>(`/admin/rag/documents/${viewerDoc.id}`);
      setViewerDoc(refreshed);
      setViewerTitle(refreshed.title);
      setViewerContent(refreshed.content);
      setViewerEditing(false);
      await load(scopeFilter);
    } catch (cause) {
      toast.error(getErrorMessage(cause, "保存失败"));
    } finally {
      setViewerSaving(false);
    }
  }

  async function removeDoc(row: AdminRagDocument) {
    try {
      await api(`/admin/rag/documents/${row.id}`, { method: "DELETE" });
      toast.success("已删除");
      await load(scopeFilter);
    } catch (cause) {
      toast.error(getErrorMessage(cause, "删除失败"));
    }
  }

  async function reindexDoc(row: AdminRagDocument) {
    setReindexingId(row.id);
    try {
      const updated = await api<AdminRagDocument>(`/admin/rag/documents/${row.id}/reindex`, { method: "POST", timeoutMs: 60_000 });
      setDocs(prev => prev.map(item => (item.id === updated.id ? updated : item)));
      toast.success(`已使用 ${updated.embedding_model ?? "向量模型"} 重建索引`);
    } catch (cause) {
      toast.error(getErrorMessage(cause, "重建向量失败"));
    } finally {
      setReindexingId(null);
    }
  }

  async function reindexAll() {
    setReindexingAll(true);
    try {
      const res = await api<{ model: string; total: number; succeeded: number; failed: number }>(
        "/admin/rag/reindex-all",
        { method: "POST", timeoutMs: 120_000 },
      );
      if (res.total === 0) {
        toast.info(`所有文档均已使用最新向量模型（${res.model}），无需重建`);
      } else if (res.failed === 0) {
        toast.success(`已成功为 ${res.succeeded} 份文档重建向量（${res.model}）`);
      } else {
        toast.warning(`重建完成：成功 ${res.succeeded} 份，失败 ${res.failed} 份`);
      }
      await load(scopeFilter);
    } catch (cause) {
      toast.error(getErrorMessage(cause, "批量重建向量失败"));
    } finally {
      setReindexingAll(false);
    }
  }

  const userOptions = users.map(u => ({ value: u.id, label: u.email }));

  const columns: ColumnsType<AdminRagDocument> = [
    {
      title: "文档标题",
      dataIndex: "title",
      render: (title: string, row) => (
        <Space orientation="vertical" size={0}>
          <Typography.Link strong onClick={() => void openViewer(row)}>{title}</Typography.Link>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {row.chunk_count} 个片段 · {(row.size / 1024).toFixed(1)} KB
            {row.embedding_model ? ` · 向量 (${row.embedding_model})` : " · 混合关键词"}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: "分类",
      dataIndex: "category",
      width: 120,
      render: (cat: string | undefined, row) => (
        <Space orientation="vertical" size={2}>
          <Tag>{cat || "通用"}</Tag>
          {row.category_en && <Typography.Text type="secondary" style={{ fontSize: 11 }}>{row.category_en}</Typography.Text>}
        </Space>
      ),
    },
    {
      title: "可见范围",
      dataIndex: "scope",
      width: 120,
      render: (scope: AdminRagDocument["scope"]) => (
        <Tag color={scopeTags[scope]?.color}>{scopeTags[scope]?.label ?? scope}</Tag>
      ),
    },
    {
      title: "归属 / 授权用户",
      key: "access",
      render: (_, row) => {
        if (row.scope === "global") {
          return <Typography.Text type="secondary">所有用户均可检索{row.admin_email ? `（由 ${row.admin_email} 创建）` : ""}</Typography.Text>;
        }
        if (row.scope === "personal") {
          return <Tag>{row.owner_email ?? row.owner_user_id}</Tag>;
        }
        if (row.granted_users.length === 0) {
          return <Typography.Text type="warning">暂未授权任何用户</Typography.Text>;
        }
        return (
          <Space size={[4, 4]} wrap>
            {row.granted_users.map(u => <Tag key={u.id}>{u.email}</Tag>)}
          </Space>
        );
      },
    },
    {
      title: "创建时间",
      dataIndex: "created_at",
      width: 170,
      render: formatDateTime,
    },
    {
      title: "操作",
      key: "actions",
      width: 248,
      fixed: "right",
      render: (_, row) => (
        <Space size="small">
          <Button size="small" loading={reindexingId === row.id} onClick={() => void reindexDoc(row)}>
            重建向量
          </Button>
          <Button size="small" onClick={() => openEdit(row)}>
            {row.scope === "personal" ? "重命名" : "权限设置"}
          </Button>
          <Popconfirm title="确认删除该知识库文档及其全部索引切片？" onConfirm={() => void removeDoc(row)}>
            <Button size="small" danger>删除</Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {contextHolder}
      <div className="admin-toolbar" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <Space wrap>
          <BookOutlined />
          <Segmented<ScopeFilter>
            value={scopeFilter}
            onChange={setScopeFilter}
            options={[
              { label: "全部", value: "all" },
              { label: "公共知识库", value: "global" },
              { label: "指定用户", value: "restricted" },
              { label: "用户私有", value: "personal" },
            ]}
          />
          <Select
            value={categoryFilter}
            onChange={setCategoryFilter}
            style={{ width: 160 }}
            options={[
              { value: "", label: "全部分类" },
              ...categoryOptions,
            ]}
          />
        </Space>
        <Space wrap>
          <Button icon={<TagsOutlined />} onClick={() => router.push("/categories?tab=rag")}>分类管理</Button>
          <Popconfirm
            title="重建缺失或过期的知识库向量？"
            description="将使用当前配置的向量模型，为所有尚未匹配该模型的文档（含公共与用户文档）生成向量。"
            onConfirm={() => void reindexAll()}
          >
            <Button icon={<SyncOutlined />} loading={reindexingAll}>重建向量</Button>
          </Popconfirm>
          <Button
            icon={<UploadOutlined />}
            onClick={() => {
              setUploadCategory(defaultCategory);
              setUploadScope("global");
              setUploadUserIds([]);
              setUploadFile(null);
              setUploadOpen(true);
            }}
          >
            上传文档
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => { setTextScope("global"); setTextOpen(true); }}>
            新建文本文档
          </Button>
        </Space>
      </div>
      {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={docs}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        scroll={{ x: 1080 }}
      />

      <Modal title="新建共享知识库文档" open={textOpen} onCancel={() => { if (!saving) setTextOpen(false); }} footer={null} destroyOnHidden>
        <Form
          layout="vertical"
          initialValues={{ title: "", category: defaultCategory, content: "", scope: "global", user_ids: [] }}
          onValuesChange={(changed: Partial<TextFormValues>) => { if (changed.scope) setTextScope(changed.scope); }}
          onFinish={values => void createText(values)}
          requiredMark={false}
        >
          <Form.Item name="title" label="文档标题" rules={[{ required: true, message: "请输入标题" }]}>
            <Input placeholder="例如：2026 品牌通用规范 / 客服 FAQ" maxLength={200} />
          </Form.Item>
          <Form.Item name="category" label="文档分类" rules={[{ required: true, message: "请选择文档分类" }]}>
            <Select options={categoryOptions} popupRender={renderCategoryDropdown} />
          </Form.Item>
          <Form.Item name="scope" label="可见范围">
            <Radio.Group>
              <Radio value="global">全员可见（公共知识库）</Radio>
              <Radio value="restricted">仅指定用户可见</Radio>
            </Radio.Group>
          </Form.Item>
          {textScope === "restricted" && (
            <Form.Item name="user_ids" label="授权用户" extra="仅选中的用户及其 Agent 对话可检索该文档。">
              <Select mode="multiple" showSearch optionFilterProp="label" placeholder="选择可访问的用户" options={userOptions} />
            </Form.Item>
          )}
          <Form.Item name="content" label="正文内容" rules={[{ required: true, message: "请输入正文内容" }]}>
            <Input.TextArea rows={6} placeholder="粘贴文档内容，保存后自动切分并建立索引..." />
          </Form.Item>
          <div className="admin-modal-actions">
            <Button disabled={saving} onClick={() => setTextOpen(false)}>取消</Button>
            <Button type="primary" htmlType="submit" loading={saving}>保存并索引</Button>
          </div>
        </Form>
      </Modal>

      <Modal title="上传共享知识库文档" open={uploadOpen} onCancel={() => { if (!saving) setUploadOpen(false); }} footer={null} destroyOnHidden>
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <div>
            <Typography.Text strong style={{ display: "block", marginBottom: 8 }}>选择文件（PDF / MD / TXT / CSV，≤ 16 MB）</Typography.Text>
            <input ref={fileInputRef} type="file" accept=".txt,.md,.csv,.pdf" onChange={e => setUploadFile(e.target.files?.[0] ?? null)} />
          </div>
          <div>
            <Typography.Text strong style={{ display: "block", marginBottom: 8 }}>文档分类</Typography.Text>
            <Select
              style={{ width: "100%" }}
              value={uploadCategory}
              onChange={setUploadCategory}
              options={categoryOptions}
              popupRender={renderCategoryDropdown}
            />
          </div>
          <div>
            <Typography.Text strong style={{ display: "block", marginBottom: 8 }}>可见范围</Typography.Text>
            <Radio.Group value={uploadScope} onChange={e => setUploadScope(e.target.value)}>
              <Radio value="global">全员可见（公共知识库）</Radio>
              <Radio value="restricted">仅指定用户可见</Radio>
            </Radio.Group>
          </div>
          {uploadScope === "restricted" && (
            <div>
              <Typography.Text strong style={{ display: "block", marginBottom: 8 }}>授权用户</Typography.Text>
              <Select
                mode="multiple"
                showSearch
                optionFilterProp="label"
                style={{ width: "100%" }}
                placeholder="选择可访问的用户"
                options={userOptions}
                value={uploadUserIds}
                onChange={setUploadUserIds}
              />
            </div>
          )}
          <div className="admin-modal-actions">
            <Button disabled={saving} onClick={() => setUploadOpen(false)}>取消</Button>
            <Button type="primary" loading={saving} disabled={!uploadFile} onClick={() => void submitUpload()}>上传并索引</Button>
          </div>
        </Space>
      </Modal>

      <Modal title={editing?.scope === "personal" ? "编辑文档信息" : "编辑知识库信息与权限"} open={editing !== null} onCancel={() => { if (!saving) setEditing(null); }} footer={null} destroyOnHidden>
        {editing && (
          <Form
            key={editing.id}
            layout="vertical"
            initialValues={{
              title: editing.title,
              category: editing.category || defaultCategory,
              scope: editing.scope === "restricted" ? "restricted" : "global",
              user_ids: editing.granted_users.map(u => u.id),
            }}
            onValuesChange={(changed: Partial<EditFormValues>) => { if (changed.scope) setEditScope(changed.scope); }}
            onFinish={values => void saveEdit(values)}
            requiredMark={false}
          >
            <Form.Item name="title" label="文档标题" rules={[{ required: true, message: "请输入标题" }]}>
              <Input maxLength={200} />
            </Form.Item>
            <Form.Item name="category" label="文档分类" rules={[{ required: true, message: "请选择文档分类" }]}>
              <Select options={categoryOptions} popupRender={renderCategoryDropdown} />
            </Form.Item>
            {editing.scope !== "personal" && (
              <>
                <Form.Item name="scope" label="可见范围">
                  <Radio.Group>
                    <Radio value="global">全员可见（公共知识库）</Radio>
                    <Radio value="restricted">仅指定用户可见</Radio>
                  </Radio.Group>
                </Form.Item>
                {editScope === "restricted" && (
                  <Form.Item name="user_ids" label="授权用户">
                    <Select mode="multiple" showSearch optionFilterProp="label" placeholder="选择可访问的用户" options={userOptions} />
                  </Form.Item>
                )}
              </>
            )}
            <div className="admin-modal-actions">
              <Button disabled={saving} onClick={() => setEditing(null)}>取消</Button>
              <Button type="primary" htmlType="submit" loading={saving}>保存</Button>
            </div>
          </Form>
        )}
      </Modal>

      <Drawer
        title={viewerDoc ? viewerDoc.title : "文档详情"}
        open={viewerOpen}
        size={640}
        onClose={() => { if (!viewerSaving) setViewerOpen(false); }}
        extra={
          viewerDoc?.editable && (
            viewerEditing ? (
              <Space>
                <Button size="small" disabled={viewerSaving} onClick={() => { setViewerEditing(false); setViewerTitle(viewerDoc.title); setViewerContent(viewerDoc.content); }}>取消</Button>
                <Button size="small" type="primary" loading={viewerSaving} disabled={!viewerTitle.trim() || !viewerContent.trim()} onClick={() => void saveViewerContent()}>保存并重索引</Button>
              </Space>
            ) : (
              <Button size="small" onClick={() => setViewerEditing(true)}>编辑正文</Button>
            )
          )
        }
      >
        <Spin spinning={viewerLoading}>
          {viewerDoc && (
            viewerEditing ? (
              <Space orientation="vertical" size={12} style={{ width: "100%" }}>
                <div>
                  <Typography.Text strong style={{ display: "block", marginBottom: 6 }}>文档标题</Typography.Text>
                  <Input value={viewerTitle} onChange={e => setViewerTitle(e.target.value)} maxLength={200} />
                </div>
                <div>
                  <Typography.Text strong style={{ display: "block", marginBottom: 6 }}>正文内容（保存后自动重新切分与建向量）</Typography.Text>
                  <Input.TextArea rows={16} value={viewerContent} onChange={e => setViewerContent(e.target.value)} />
                </div>
              </Space>
            ) : (
              <Space orientation="vertical" size={12} style={{ width: "100%" }}>
                <Space wrap size={6}>
                  <Tag color={scopeTags[viewerDoc.scope]?.color}>{scopeTags[viewerDoc.scope]?.label}</Tag>
                  <Tag>{viewerDoc.category || "通用"}</Tag>
                  <Tag>{viewerDoc.chunk_count} 个片段</Tag>
                  <Tag color={viewerDoc.embedding_model ? "cyan" : "default"}>
                    {viewerDoc.embedding_model ? `向量 (${viewerDoc.embedding_model})` : "关键词索引"}
                  </Tag>
                  {!viewerDoc.editable && <Tag>PDF 只读</Tag>}
                </Space>
                {viewerDoc.chunks.map(chunk => (
                  <div key={chunk.chunk_index} style={{ border: "1px solid #edf0f2", borderRadius: 10, padding: 12 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 6 }}>
                      片段 #{chunk.chunk_index + 1} · 约 {chunk.token_estimate} tokens
                    </Typography.Text>
                    <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: "pre-wrap" }}>
                      {chunk.content}
                    </Typography.Paragraph>
                  </div>
                ))}
              </Space>
            )
          )}
        </Spin>
      </Drawer>
    </div>
  );
}
