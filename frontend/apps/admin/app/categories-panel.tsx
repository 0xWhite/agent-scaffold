"use client";

import { api, getErrorMessage, hasModule, json, type MemoryCategoryItem, type RagCategory, type SkillCategory } from "@zomeli/api";
import { DeleteOutlined, EditOutlined, ReloadOutlined, TranslationOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAdmin } from "./admin-shell";

type CategoryTab = "skill" | "memory" | "rag";

type GenericCategory = {
  id: string;
  key?: string;
  name: string;
  name_en: string;
  sort_order: number;
  usage_count: number;
  system?: boolean;
};

type CategoryFormValues = {
  key?: string;
  name: string;
  name_en: string;
  sort_order: number;
};

function CategoryManager({
  endpoint,
  countField,
  countLabel,
  hasKey,
  translateContext,
  placeholderZh,
  placeholderEn,
  cascadeHint,
}: {
  endpoint: string;
  countField: "skill_count" | "memory_count" | "document_count";
  countLabel: string;
  hasKey?: boolean;
  translateContext: string;
  placeholderZh: string;
  placeholderEn: string;
  cascadeHint: string;
}) {
  const [items, setItems] = useState<GenericCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<GenericCategory | null>(null);
  const [saving, setSaving] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [form] = Form.useForm<CategoryFormValues>();
  const [toast, contextHolder] = message.useMessage();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const raw = await api<(SkillCategory | MemoryCategoryItem | RagCategory)[]>(endpoint);
      const mapped: GenericCategory[] = raw.map(item => ({
        id: item.id,
        key: "key" in item ? item.key : undefined,
        name: item.name,
        name_en: item.name_en,
        sort_order: item.sort_order,
        usage_count: Number((item as Record<string, unknown>)[countField] ?? 0),
        system: "system" in item ? Boolean(item.system) : false,
      }));
      setItems(mapped);
    } catch (cause) {
      setError(getErrorMessage(cause, "加载分类列表失败"));
    } finally {
      setLoading(false);
    }
  }, [endpoint, countField]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!editing) {
      form.setFieldsValue({
        key: "",
        name: "",
        name_en: "",
        sort_order: (items.length + 1) * 10,
      });
    }
  }, [items.length, editing, form]);

  function startEdit(row: GenericCategory) {
    setEditing(row);
    form.setFieldsValue({
      key: row.key ?? "",
      name: row.name,
      name_en: row.name_en,
      sort_order: row.sort_order,
    });
  }

  function resetForm() {
    setEditing(null);
    form.setFieldsValue({
      key: "",
      name: "",
      name_en: "",
      sort_order: (items.length + 1) * 10,
    });
  }

  async function translateToEn() {
    const name = String(form.getFieldValue("name") ?? "").trim();
    if (!name) {
      toast.warning("请先输入中文分类名称");
      return;
    }
    setTranslating(true);
    try {
      const res = await api<{ translations: Record<string, string> }>(
        "/admin/translate",
        json("POST", { fields: { name }, source_lang: "zh", target_lang: "en", context: translateContext }),
      );
      if (res.translations.name) {
        form.setFieldValue("name_en", res.translations.name);
        toast.success("已自动翻译英文分类名称");
      }
    } catch (cause) {
      toast.error(getErrorMessage(cause, "自动翻译失败"));
    } finally {
      setTranslating(false);
    }
  }

  async function submit(values: CategoryFormValues) {
    setSaving(true);
    try {
      if (editing) {
        await api(`${endpoint}/${editing.id}`, json("PATCH", {
          name: values.name,
          name_en: values.name_en,
          sort_order: values.sort_order,
        }));
        toast.success("分类已更新");
      } else {
        await api(endpoint, json("POST", {
          ...(hasKey && values.key?.trim() ? { key: values.key.trim() } : {}),
          name: values.name,
          name_en: values.name_en,
          sort_order: values.sort_order,
        }));
        toast.success("分类已新增");
      }
      resetForm();
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause, "保存分类失败"));
    } finally {
      setSaving(false);
    }
  }

  async function remove(row: GenericCategory) {
    try {
      await api(`${endpoint}/${row.id}`, { method: "DELETE" });
      toast.success(`已删除分类「${row.name}」`);
      if (editing?.id === row.id) resetForm();
      await load();
    } catch (cause) {
      toast.error(getErrorMessage(cause, "删除分类失败"));
    }
  }

  const columns: ColumnsType<GenericCategory> = [
    ...(hasKey
      ? [{
          title: "标识 Key",
          dataIndex: "key",
          width: 150,
          render: (val: string, row: GenericCategory) => (
            <Space size={6}>
              <code>{val}</code>
              {row.system && <Tag color="blue" style={{ margin: 0 }}>系统兜底</Tag>}
            </Space>
          ),
        }]
      : []),
    { title: "中文名称", dataIndex: "name", width: 160, render: v => <Tag>{v}</Tag> },
    { title: "英文名称（English）", dataIndex: "name_en", width: 200 },
    { title: "排序值", dataIndex: "sort_order", width: 90 },
    { title: countLabel, dataIndex: "usage_count", width: 110 },
    {
      title: "操作",
      key: "actions",
      width: 150,
      fixed: "right",
      render: (_, row) => (
        <Space size="small">
          <Button size="small" icon={<EditOutlined />} onClick={() => startEdit(row)}>编辑</Button>
          <Popconfirm
            title={`确认删除分类「${row.name}」？`}
            onConfirm={() => void remove(row)}
          >
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              disabled={row.system || row.usage_count > 0}
            />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Space orientation="vertical" size={16} style={{ width: "100%" }}>
      {contextHolder}
      <Card size="small" style={{ background: "#fafafa" }}>
        <Form form={form} layout="vertical" onFinish={values => void submit(values)} requiredMark={false}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <Space size={8}>
              <Typography.Text strong>{editing ? `编辑分类：${editing.name}` : "新增分类"}</Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{cascadeHint}</Typography.Text>
            </Space>
            <Space size={8}>
              <Button size="small" icon={<TranslationOutlined />} loading={translating} onClick={() => void translateToEn()}>
                一键翻译英文名
              </Button>
              {editing && <Button size="small" onClick={resetForm}>取消编辑</Button>}
              <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
            </Space>
          </div>
          <Space style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start" }} size={12}>
            {hasKey && !editing && (
              <Form.Item
                name="key"
                label="标识 Key（可选）"
                extra="留空按英文名自动生成"
                style={{ width: 170, marginBottom: 4 }}
              >
                <Input maxLength={32} placeholder="如 brand_voice" />
              </Form.Item>
            )}
            <Form.Item
              name="name"
              label="中文名称"
              rules={[{ required: true, whitespace: true, message: "请输入中文分类名称" }]}
              style={{ flex: 1, minWidth: 160, marginBottom: 4 }}
            >
              <Input maxLength={40} placeholder={placeholderZh} />
            </Form.Item>
            <Form.Item
              name="name_en"
              label="英文名称（English）"
              rules={[{ required: true, whitespace: true, message: "请输入英文分类名称" }]}
              style={{ flex: 1, minWidth: 160, marginBottom: 4 }}
            >
              <Input maxLength={40} placeholder={placeholderEn} />
            </Form.Item>
            <Form.Item
              name="sort_order"
              label="排序"
              rules={[{ required: true, type: "integer" }]}
              style={{ width: 95, marginBottom: 4 }}
            >
              <InputNumber min={-1000} max={10000} precision={0} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item label=" " style={{ marginBottom: 4 }}>
              <Button type="primary" htmlType="submit" loading={saving}>
                {editing ? "保存修改" : "添加分类"}
              </Button>
            </Form.Item>
          </Space>
        </Form>
      </Card>

      {error && <Alert type="error" showIcon title={error} />}

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={items}
        pagination={false}
        scroll={{ x: 760 }}
      />
    </Space>
  );
}

export function CategoriesPanel() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { capabilities } = useAdmin();
  const skillsEnabled = hasModule(capabilities, "skills");
  const memoryEnabled = hasModule(capabilities, "memory");
  const ragEnabled = hasModule(capabilities, "rag");

  const tabItems = useMemo(() => {
    const items: { key: CategoryTab; label: string; children: React.ReactNode }[] = [];
    if (skillsEnabled) {
      items.push({
        key: "skill",
        label: "Skill 技能分类",
        children: (
          <CategoryManager
            endpoint="/admin/skill-categories"
            countField="skill_count"
            countLabel="关联技能数"
            translateContext="Short 1-2 word category label for an AI agent skill library"
            placeholderZh="如：营销"
            placeholderEn="e.g. Marketing"
            cascadeHint="修改名称会自动同步已关联的 Skill 技能；仍有关联技能时不可删除。"
          />
        ),
      });
    }
    if (memoryEnabled) {
      items.push({
        key: "memory",
        label: "长期记忆分类",
        children: (
          <CategoryManager
            endpoint="/admin/memory-categories"
            countField="memory_count"
            countLabel="关联记忆数"
            hasKey
            translateContext="Short 1-2 word category label for user long-term memory in an AI assistant"
            placeholderZh="如：品牌调性"
            placeholderEn="e.g. Brand Voice"
            cascadeHint="自定义分类会自动注入会话记忆提炼提示词与前后台筛选；系统兜底分类 other 不可删除。"
          />
        ),
      });
    }
    if (ragEnabled) {
      items.push({
        key: "rag",
        label: "知识库文档分类",
        children: (
          <CategoryManager
            endpoint="/admin/rag-categories"
            countField="document_count"
            countLabel="关联文档数"
            translateContext="Short 1-2 word category label for an enterprise knowledge base"
            placeholderZh="如：竞品分析"
            placeholderEn="e.g. Competitor Analysis"
            cascadeHint="修改名称会自动同步已关联的知识库文档；仍有关联文档时不可删除。"
          />
        ),
      });
    }
    return items;
  }, [skillsEnabled, memoryEnabled, ragEnabled]);

  const rawTab = searchParams.get("tab") as CategoryTab | null;
  const activeTab: CategoryTab = (rawTab && tabItems.some(t => t.key === rawTab))
    ? rawTab
    : (tabItems[0]?.key ?? "skill");

  if (tabItems.length === 0) {
    return <Alert type="info" showIcon title="当前未启用技能、长期记忆或知识库模块，暂无可管理的分类字典。" />;
  }

  return (
    <Space orientation="vertical" size={12} style={{ width: "100%" }}>
      <Typography.Text type="secondary">
        统一管理全站业务分类字典（支持中英双语、自定义排序与一键翻译），修改后前后台下拉选项与 AI 提炼分类同步生效。
      </Typography.Text>
      <Tabs
        activeKey={activeTab}
        onChange={next => router.replace(`/categories?tab=${next}`, { scroll: false })}
        items={tabItems}
      />
    </Space>
  );
}
