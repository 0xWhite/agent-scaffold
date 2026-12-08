"use client";

import {
  api,
  formatDateTime,
  getErrorMessage,
  json,
  type AdminMemoriesResponse,
  type AdminUserMemory,
  type MemoryCategoryItem,
  type UserMemory,
} from "@zomeli/api";
import { DeleteOutlined, EditOutlined, ReloadOutlined, TagsOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Divider,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

const CATEGORY_COLORS: Record<string, string> = {
  preference: "purple",
  profile: "blue",
  fact: "cyan",
  goal: "gold",
  other: "default",
};

const FALLBACK_CATEGORY_LABELS: Record<string, string> = {
  preference: "偏好习惯",
  profile: "背景身份",
  fact: "事实信息",
  goal: "长期目标",
  other: "其他",
};

const SOURCE_META: Record<UserMemory["source"], { label: string; color: string }> = {
  auto: { label: "自动提取", color: "purple" },
  tool: { label: "工具保存", color: "blue" },
  manual: { label: "手动添加", color: "default" },
};

type MemoryEditForm = {
  category: string;
  content: string;
  enabled: boolean;
};

export function MemoriesPanel() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";

  const [query, setQuery] = useState(initialQuery);
  const [appliedQuery, setAppliedQuery] = useState(initialQuery);
  const [category, setCategory] = useState<string>("");
  const [source, setSource] = useState<string>("");
  const [data, setData] = useState<AdminMemoriesResponse | null>(null);
  const [categories, setCategories] = useState<MemoryCategoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<AdminUserMemory | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<MemoryEditForm>();
  const [toast, contextHolder] = message.useMessage();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (appliedQuery.trim()) params.set("q", appliedQuery.trim());
      if (category) params.set("category", category);
      if (source) params.set("source", source);
      const qs = params.toString();
      const [res, catList] = await Promise.all([
        api<AdminMemoriesResponse>(`/admin/memories${qs ? `?${qs}` : ""}`),
        api<MemoryCategoryItem[]>("/admin/memory-categories").catch(() => []),
      ]);
      setData(res);
      setCategories(catList);
    } catch (cause) {
      setError(getErrorMessage(cause, "加载长期记忆失败"));
    } finally {
      setLoading(false);
    }
  }, [appliedQuery, category, source]);

  const categoryMap = useMemo(() => {
    const map: Record<string, { label: string; nameEn?: string; color: string }> = {};
    for (const [k, label] of Object.entries(FALLBACK_CATEGORY_LABELS)) {
      map[k] = { label, color: CATEGORY_COLORS[k] ?? "geekblue" };
    }
    for (const item of categories) {
      map[item.key] = {
        label: item.name,
        nameEn: item.name_en,
        color: CATEGORY_COLORS[item.key] ?? "geekblue",
      };
    }
    return map;
  }, [categories]);

  const categoryOptions = useMemo(() => {
    const list = categories.length > 0
      ? categories.map(c => ({
          value: c.key,
          label: c.name_en ? `${c.name} · ${c.name_en}` : c.name,
        }))
      : Object.entries(FALLBACK_CATEGORY_LABELS).map(([k, label]) => ({ value: k, label }));
    if (editing && !list.some(item => item.value === editing.category)) {
      list.push({ value: editing.category, label: editing.category });
    }
    return list;
  }, [categories, editing]);

  useEffect(() => {
    void load();
  }, [load]);

  function openEdit(row: AdminUserMemory) {
    setEditing(row);
    form.setFieldsValue({
      category: row.category,
      content: row.content,
      enabled: row.enabled,
    });
  }

  async function saveEdit(values: MemoryEditForm) {
    if (!editing) return;
    setSaving(true);
    try {
      await api<AdminUserMemory>(`/admin/memories/${editing.id}`, json("PATCH", values));
      toast.success("已更新记忆条目");
      setEditing(null);
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause, "更新记忆失败"));
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(row: AdminUserMemory, enabled: boolean) {
    try {
      await api<AdminUserMemory>(`/admin/memories/${row.id}`, json("PATCH", { enabled }));
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause));
    }
  }

  async function toggleUserAutoExtract(row: AdminUserMemory, autoExtract: boolean) {
    try {
      await api(`/admin/memories/users/${row.user_id}/settings`, json("PATCH", { auto_extract: autoExtract }));
      toast.success(`已${autoExtract ? "开启" : "关闭"} ${row.user_email} 的自动记忆提取`);
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause));
    }
  }

  async function remove(row: AdminUserMemory) {
    try {
      await api(`/admin/memories/${row.id}`, { method: "DELETE" });
      toast.success("已删除该条记忆");
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause));
    }
  }

  const columns: ColumnsType<AdminUserMemory> = [
    {
      title: "用户账号",
      dataIndex: "user_email",
      width: 210,
      render: (email: string, row) => (
        <Space orientation="vertical" size={2}>
          <Typography.Text strong>{email}</Typography.Text>
          <Space size={6}>
            <Tooltip title="控制该用户对话结束后是否自动提炼长期记忆">
              <Tag
                color={row.user_auto_extract ? "green" : "default"}
                style={{ cursor: "pointer", margin: 0, fontSize: 11 }}
                onClick={() => void toggleUserAutoExtract(row, !row.user_auto_extract)}
              >
                {row.user_auto_extract ? "自动提炼：开" : "自动提炼：关"}
              </Tag>
            </Tooltip>
          </Space>
        </Space>
      ),
    },
    {
      title: "分类",
      dataIndex: "category",
      width: 120,
      render: (cat: string) => {
        const meta = categoryMap[cat] ?? { label: cat, color: "geekblue" };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: "记忆内容",
      dataIndex: "content",
      render: (text: string) => (
        <Typography.Paragraph style={{ margin: 0, maxWidth: 460 }} ellipsis={{ rows: 2, tooltip: text }}>
          {text}
        </Typography.Paragraph>
      ),
    },
    {
      title: "来源 / 置信度",
      dataIndex: "source",
      width: 135,
      render: (src: UserMemory["source"], row) => {
        const meta = SOURCE_META[src] ?? SOURCE_META.manual;
        return (
          <Space size={4}>
            <Tag color={meta.color}>{meta.label}</Tag>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {Math.round((row.confidence ?? 1) * 100)}%
            </Typography.Text>
          </Space>
        );
      },
    },
    {
      title: "启用",
      dataIndex: "enabled",
      width: 80,
      render: (enabled: boolean, row) => (
        <Switch size="small" checked={enabled} onChange={checked => void toggleEnabled(row, checked)} />
      ),
    },
    {
      title: "更新时间",
      dataIndex: "updated_at",
      width: 170,
      render: (v: string | null) => (v ? formatDateTime(v) : "—"),
    },
    {
      title: "操作",
      key: "actions",
      width: 130,
      fixed: "right",
      render: (_, row) => (
        <Space size="small">
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(row)}>编辑</Button>
          <Popconfirm title="确认删除该用户的这条记忆？" onConfirm={() => void remove(row)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const summary = data?.summary;

  return (
    <Space orientation="vertical" size={16} style={{ width: "100%" }}>
      {contextHolder}
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic title="总记忆条目" value={summary?.total ?? 0} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic title="已启用条目" value={summary?.enabled ?? 0} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="自动提炼 / 工具保存"
              value={summary?.by_source.auto ?? 0}
              suffix={<Typography.Text type="secondary" style={{ fontSize: 13 }}>/ 工具 {summary?.by_source.tool ?? 0}</Typography.Text>}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic title="覆盖用户数" value={summary?.users_with_memories ?? 0} />
          </Card>
        </Col>
      </Row>

      <div className="admin-toolbar" style={{ flexWrap: "wrap", justifyContent: "space-between", gap: 10 }}>
        <Space wrap size={10}>
          <Input.Search
            aria-label="搜索记忆"
            placeholder="按用户邮箱或记忆内容搜索"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onSearch={val => setAppliedQuery(val)}
            allowClear
            style={{ width: 280 }}
          />
          <Select
            value={category}
            onChange={setCategory}
            style={{ width: 160 }}
            options={[
              { value: "", label: "全部分类" },
              ...categoryOptions,
            ]}
          />
          <Select
            value={source}
            onChange={setSource}
            style={{ width: 130 }}
            options={[
              { value: "", label: "全部来源" },
              ...Object.entries(SOURCE_META).map(([k, v]) => ({ value: k, label: v.label })),
            ]}
          />
        </Space>
        <Space wrap>
          <Button icon={<TagsOutlined />} onClick={() => router.push("/categories?tab=memory")}>分类管理</Button>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
        </Space>
      </div>

      {error && <Alert type="error" showIcon title={error} />}

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={data?.items ?? []}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        scroll={{ x: 1040 }}
      />

      <Modal
        title={editing ? `编辑用户记忆（${editing.user_email}）` : "编辑记忆"}
        open={editing !== null}
        onCancel={() => !saving && setEditing(null)}
        footer={null}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" onFinish={values => void saveEdit(values)} requiredMark={false}>
          <Form.Item name="category" label="分类" rules={[{ required: true }]}>
            <Select
              options={categoryOptions}
              popupRender={menu => (
                <>
                  {menu}
                  <Divider style={{ margin: "6px 0" }} />
                  <div style={{ padding: "0 6px 4px" }}>
                    <Button
                      type="link"
                      size="small"
                      icon={<TagsOutlined />}
                      onClick={() => {
                        setEditing(null);
                        router.push("/categories?tab=memory");
                      }}
                    >
                      管理记忆分类
                    </Button>
                  </div>
                </>
              )}
            />
          </Form.Item>
          <Form.Item name="content" label="记忆内容" rules={[{ required: true, whitespace: true, message: "请输入记忆内容" }]}>
            <Input.TextArea rows={4} maxLength={500} showCount />
          </Form.Item>
          <Form.Item name="enabled" label="启用状态" valuePropName="checked">
            <Switch checkedChildren="启用" unCheckedChildren="停用" />
          </Form.Item>
          <div className="admin-modal-actions">
            <Button disabled={saving} onClick={() => setEditing(null)}>取消</Button>
            <Button type="primary" htmlType="submit" loading={saving}>保存</Button>
          </div>
        </Form>
      </Modal>
    </Space>
  );
}
