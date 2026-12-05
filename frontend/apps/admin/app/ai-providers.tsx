"use client";

import { DeleteOutlined, DownOutlined, KeyOutlined, PlusOutlined, ReloadOutlined, UpOutlined } from "@ant-design/icons";
import {
  api,
  formatDateTime,
  getErrorMessage,
  json,
  type AiProviderSummary,
  type ProviderCatalogItem,
  type ProviderCatalogResponse,
} from "@zomeli/api";
import { Alert, Button, Card, Flex, Form, Input, Modal, Popconfirm, Select, Space, Spin, Table, Tag, Typography, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useMemo, useState } from "react";

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_./:@+\-]{0,199}$/;
const MODALITY_OPTIONS = [
  { value: "text", label: "文本供应商（文案 / 调研）" },
  { value: "embedding", label: "向量供应商（知识库 Embedding）" },
  { value: "image", label: "图片供应商（生图 / 封面）" },
  { value: "video", label: "视频供应商（视频生成）" },
];
const MODALITY_TAG_COLORS: Record<AiProviderSummary["modality"], string> = {
  text: "geekblue",
  embedding: "cyan",
  image: "purple",
  video: "volcano",
};

export function ProvidersPanel() {
  const [providers, setProviders] = useState<AiProviderSummary[]>([]);
  const [catalog, setCatalog] = useState<ProviderCatalogResponse>({ total: 0, groups: [], items: [] });
  const [loading, setLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [updatingIds, setUpdatingIds] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  const [catalogOpen, setCatalogOpen] = useState(true);
  const [providerFilter, setProviderFilter] = useState<string>("");
  const [groupFilter, setGroupFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [manualProvider, setManualProvider] = useState<AiProviderSummary | null>(null);
  const [manualBusy, setManualBusy] = useState(false);
  const [connProvider, setConnProvider] = useState<AiProviderSummary | null>(null);
  const [connBusy, setConnBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [toast, holder] = message.useMessage();

  const loadProviders = useCallback(async (signal?: AbortSignal) => {
    const list = await api<AiProviderSummary[]>("/admin/ai/providers", { signal });
    if (!signal?.aborted) setProviders(list);
  }, []);

  const loadCatalog = useCallback(async (signal?: AbortSignal) => {
    setCatalogLoading(true);
    try {
      const params = new URLSearchParams();
      if (providerFilter) params.set("provider", providerFilter);
      if (search.trim()) params.set("q", search.trim());
      if (groupFilter) params.set("group", groupFilter);
      if (statusFilter) params.set("status", statusFilter);
      const data = await api<ProviderCatalogResponse>(`/admin/ai/catalog?${params}`, { signal });
      if (!signal?.aborted) setCatalog(data);
    } finally {
      if (!signal?.aborted) setCatalogLoading(false);
    }
  }, [providerFilter, search, groupFilter, statusFilter]);

  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    setError("");
    void loadProviders(ctl.signal)
      .catch(e => { if (!ctl.signal.aborted) setError(getErrorMessage(e)); })
      .finally(() => { if (!ctl.signal.aborted) setLoading(false); });
    return () => ctl.abort();
  }, [loadProviders]);

  useEffect(() => {
    const ctl = new AbortController();
    void loadCatalog(ctl.signal).catch(e => {
      if (!ctl.signal.aborted) setError(getErrorMessage(e));
    });
    return () => ctl.abort();
  }, [loadCatalog]);

  async function syncProvider(provider: AiProviderSummary) {
    setSyncingKey(provider.key);
    setError("");
    try {
      const result = await api<{ ok: boolean; count: number }>(`/admin/ai/providers/${provider.key}/sync`, {
        method: "POST",
        timeoutMs: 35_000,
      });
      toast.success(`已从 ${provider.host} 读取 ${result.count} 个模型`);
      setProviderFilter(provider.key);
      setGroupFilter("");
      setCatalogOpen(true);
      await Promise.all([loadProviders(), loadCatalog()]);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setSyncingKey(null);
    }
  }

  async function toggleProjectModels(ids: number[], enabled: boolean) {
    if (!ids.length) return;
    setUpdatingIds(prev => new Set([...prev, ...ids]));
    setError("");
    try {
      await api("/admin/ai/catalog/project", json("POST", { ids, enabled }));
      toast.success(enabled ? `已加入 ${ids.length} 个模型到项目` : `已移出 ${ids.length} 个模型`);
      setSelectedIds(prev => prev.filter(id => !ids.includes(id)));
      await Promise.all([loadProviders(), loadCatalog()]);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setUpdatingIds(prev => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
    }
  }

  async function submitCreate(values: { modality: "text" | "embedding" | "image" | "video"; name?: string; base_url: string; api_key?: string }) {
    setCreateBusy(true);
    setError("");
    try {
      await api("/admin/ai/providers", json("POST", {
        modality: values.modality,
        name: values.name?.trim() || null,
        base_url: values.base_url.trim(),
        api_key: values.api_key?.trim() || null,
      }));
      toast.success("已新增供应商");
      setCreateOpen(false);
      await Promise.all([loadProviders(), loadCatalog()]);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setCreateBusy(false);
    }
  }

  async function deleteProvider(provider: AiProviderSummary) {
    setDeletingKey(provider.key);
    setError("");
    try {
      await api(`/admin/ai/providers/${provider.key}`, { method: "DELETE" });
      toast.success(`已删除供应商 ${provider.name || provider.host}`);
      if (providerFilter === provider.key) {
        setProviderFilter("");
        setGroupFilter("");
      }
      await Promise.all([loadProviders(), loadCatalog()]);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setDeletingKey(null);
    }
  }

  async function submitConnection(values: { name?: string; base_url: string; api_key?: string }) {
    if (!connProvider) return;
    setConnBusy(true);
    setError("");
    try {
      await api(`/admin/ai/providers/${connProvider.key}/connection`, json("PUT", {
        name: values.name?.trim() || "",
        base_url: values.base_url.trim(),
        api_key: values.api_key?.trim() || null,
      }));
      toast.success(`${connProvider.name || connProvider.label}连接配置已保存，新请求立即生效`);
      setConnProvider(null);
      await Promise.all([loadProviders(), loadCatalog()]);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setConnBusy(false);
    }
  }

  async function resetConnection() {
    if (!connProvider) return;
    setConnBusy(true);
    setError("");
    try {
      await api(`/admin/ai/providers/${connProvider.key}/connection`, { method: "DELETE" });
      toast.success(`${connProvider.label}已恢复环境默认配置`);
      setConnProvider(null);
      await Promise.all([loadProviders(), loadCatalog()]);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setConnBusy(false);
    }
  }

  async function submitManual(values: { model_id: string }) {
    if (!manualProvider) return;
    setManualBusy(true);
    setError("");
    try {
      await api("/admin/ai/catalog/manual", json("POST", {
        provider_key: manualProvider.key,
        model_id: values.model_id.trim(),
        enabled: true,
      }));
      toast.success(`已添加模型 ${values.model_id.trim()} 并加入项目`);
      setManualProvider(null);
      setProviderFilter(manualProvider.key);
      setCatalogOpen(true);
      await Promise.all([loadProviders(), loadCatalog()]);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setManualBusy(false);
    }
  }

  const columns = useMemo<ColumnsType<ProviderCatalogItem>>(() => [
    {
      title: "模型名称",
      dataIndex: "model_id",
      key: "model_id",
      render: value => <Typography.Text code>{value}</Typography.Text>,
    },
    {
      title: "供应商",
      key: "provider",
      width: 220,
      render: (_, row) => (
        <Space size={6}>
          <span>{row.provider_name || row.provider_host}</span>
          <Tag>{row.provider_label.replace("供应商", "")}</Tag>
        </Space>
      ),
    },
    {
      title: "分组",
      dataIndex: "vendor_group",
      key: "vendor_group",
      width: 140,
    },
    {
      title: "项目状态",
      dataIndex: "enabled",
      key: "enabled",
      width: 110,
      render: enabled => (
        <Tag color={enabled ? "green" : "default"}>{enabled ? "已加入" : "未加入"}</Tag>
      ),
    },
    {
      title: "操作",
      key: "action",
      width: 130,
      fixed: "right",
      render: (_, row) => (
        <Button
          size="small"
          type={row.enabled ? "default" : "primary"}
          ghost={!row.enabled}
          loading={updatingIds.has(row.id)}
          icon={row.enabled ? undefined : <PlusOutlined />}
          onClick={() => void toggleProjectModels([row.id], !row.enabled)}
        >
          {row.enabled ? "移出项目" : "加入项目"}
        </Button>
      ),
    },
  ], [updatingIds]);

  return (
    <Flex vertical gap={20}>
      {holder}
      {error && <Alert showIcon type="error" title={error} closable onClose={() => setError("")} />}
      <Flex justify="space-between" align="center" wrap gap={12}>
        <Typography.Text type="secondary">
          管理各供应商的连接地址与加密 API Key，支持为同一模态添加多个供应商；已加入项目的模型可在「模型配置」中直接下拉选择。
        </Typography.Text>
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => {
            setCreateOpen(true);
          }}
        >
          新增供应商
        </Button>
      </Flex>

      {loading ? <Spin /> : (
        <div className="ai-model-grid">
          {providers.map(provider => {
            const displayName = provider.name || provider.host;
            return (
              <Card
                key={provider.key}
                size="small"
                title={
                  <Typography.Text strong ellipsis={{ tooltip: displayName }} style={{ display: "block", maxWidth: "100%" }}>
                    {displayName}
                  </Typography.Text>
                }
                extra={
                  <Space size={4} style={{ flexShrink: 0 }}>
                    <Tag color={provider.ready ? "green" : "orange"} style={{ marginInlineEnd: 0 }}>
                      {provider.ready ? "已绑定 Key" : "未配置"}
                    </Tag>
                    {provider.builtin === false && (
                      <Popconfirm
                        title={`确定删除供应商「${displayName}」？`}
                        description="该供应商下已同步的模型目录也会一并清理。"
                        okText="删除"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => void deleteProvider(provider)}
                      >
                        <Button
                          type="text"
                          danger
                          size="small"
                          aria-label={`删除 ${displayName}`}
                          loading={deletingKey === provider.key}
                          icon={<DeleteOutlined />}
                        />
                      </Popconfirm>
                    )}
                  </Space>
                }
              >
                <Flex vertical gap={10}>
                  <Space wrap size={[4, 4]}>
                    <Tag color={MODALITY_TAG_COLORS[provider.modality]} style={{ marginInlineEnd: 0 }}>
                      {provider.label}
                    </Tag>
                    {provider.source === "admin" && (
                      <Tag style={{ marginInlineEnd: 0 }}>
                        {provider.builtin === false ? "自定义供应商" : "后台配置"}
                      </Tag>
                    )}
                    {provider.source === "env" && (
                      <Tag style={{ marginInlineEnd: 0 }}>环境默认</Tag>
                    )}
                  </Space>
                  <Typography.Text type="secondary" ellipsis={{ tooltip: provider.base_url }}>
                    {provider.base_url || "未配置连接地址"}{provider.key_hint ? ` · Key: ${provider.key_hint}` : ""}
                  </Typography.Text>
                  <Typography.Text>
                    {provider.last_synced_at
                      ? `已读取 ${provider.model_count} 个模型 · 已加入 ${provider.enabled_count} 个 · ${formatDateTime(provider.last_synced_at)}`
                      : "尚未读取模型目录"}
                  </Typography.Text>
                  <Space wrap>
                    <Button
                      icon={<KeyOutlined />}
                      onClick={() => {
                        setConnProvider(provider);
                      }}
                    >
                      连接与 Key 管理
                    </Button>
                    <Button
                      type="primary"
                      ghost
                      disabled={!provider.ready}
                      loading={syncingKey === provider.key}
                      onClick={() => void syncProvider(provider)}
                    >
                      读取模型
                    </Button>
                    <Button
                      disabled={provider.model_count === 0}
                      onClick={() => {
                        setProviderFilter(provider.key);
                        setGroupFilter("");
                        setCatalogOpen(true);
                      }}
                    >
                      查看目录
                    </Button>
                    <Button
                      icon={<PlusOutlined />}
                      onClick={() => {
                                          setManualProvider(provider);
                      }}
                    >
                      手动添加
                    </Button>
                  </Space>
                </Flex>
              </Card>
            );
          })}
        </div>
      )}

      <Card
        size="small"
        title={
          <Space size={12}>
            <span>供应商模型目录</span>
            <Typography.Text type="secondary" style={{ fontSize: 13, fontWeight: 400 }}>
              筛选结果 {catalog.items.length} 个 · 已选择 {selectedIds.length} 个
            </Typography.Text>
          </Space>
        }
        extra={
          <Button
            type="text"
            size="small"
            icon={catalogOpen ? <UpOutlined /> : <DownOutlined />}
            onClick={() => setCatalogOpen(open => !open)}
          >
            {catalogOpen ? "收起" : "展开"}
          </Button>
        }
      >
        {catalogOpen && (
          <Flex vertical gap={14}>
            <Space wrap size={[6, 8]}>
              <Button
                size="small"
                shape="round"
                type={groupFilter === "" ? "primary" : "default"}
                onClick={() => setGroupFilter("")}
              >
                全部 ({catalog.total})
              </Button>
              {catalog.groups.map(group => (
                <Button
                  key={group.name}
                  size="small"
                  shape="round"
                  type={groupFilter === group.name ? "primary" : "default"}
                  onClick={() => setGroupFilter(group.name)}
                >
                  {group.name} ({group.count})
                </Button>
              ))}
            </Space>

            <Space wrap>
              <Input.Search
                aria-label="搜索模型名称"
                placeholder="搜索模型名称"
                allowClear
                style={{ width: 240 }}
                value={search}
                onChange={e => setSearch(e.target.value)}
                onSearch={value => setSearch(value)}
              />
              <Select
                aria-label="按供应商筛选"
                style={{ width: 210 }}
                value={providerFilter}
                onChange={value => { setProviderFilter(value); setGroupFilter(""); }}
                options={[
                  { value: "", label: "全部供应商" },
                  ...providers.map(p => ({ value: p.key, label: `${p.name || p.host} (${p.label.replace("供应商", "")})` })),
                ]}
              />
              <Select
                aria-label="按项目状态筛选"
                style={{ width: 130 }}
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: "", label: "全部状态" },
                  { value: "enabled", label: "已加入" },
                  { value: "disabled", label: "未加入" },
                ]}
              />
              <Button
                icon={<ReloadOutlined />}
                aria-label="刷新目录"
                onClick={() => void Promise.all([loadProviders(), loadCatalog()])}
              />
              <Button
                type="primary"
                icon={<PlusOutlined />}
                disabled={selectedIds.length === 0}
                onClick={() => void toggleProjectModels(selectedIds, true)}
              >
                加入项目 ({selectedIds.length})
              </Button>
              {selectedIds.length > 0 && (
                <Button onClick={() => void toggleProjectModels(selectedIds, false)}>
                  移出项目 ({selectedIds.length})
                </Button>
              )}
            </Space>

            <Table<ProviderCatalogItem>
              size="small"
              rowKey="id"
              loading={catalogLoading}
              dataSource={catalog.items}
              columns={columns}
              rowSelection={{
                selectedRowKeys: selectedIds,
                onChange: keys => setSelectedIds(keys.map(Number)),
              }}
              pagination={{ pageSize: 15, showSizeChanger: false }}
              scroll={{ x: 680 }}
              locale={{ emptyText: "暂无模型，请先点击上方供应商卡片的「读取模型」或「手动添加」" }}
            />
          </Flex>
        )}
      </Card>

      <Modal
        title="新增供应商"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        footer={null}
        destroyOnHidden
      >
        <Form layout="vertical" initialValues={{ modality: "text" }} onFinish={submitCreate} requiredMark={false}>
          <Form.Item
            name="modality"
            label="供应商类型"
            rules={[{ required: true, message: "请选择供应商类型" }]}
          >
            <Select options={MODALITY_OPTIONS} />
          </Form.Item>
          <Form.Item
            name="name"
            label="显示名称（可选）"
            extra="留空则自动使用连接域名作为名称，例如「主力文案」「封面生图」。"
          >
            <Input placeholder="例如：主力文案 / 封面生图" maxLength={80} />
          </Form.Item>
          <Form.Item
            name="base_url"
            label="连接地址（Base URL）"
            extra="外部地址需使用 https://；本地调试可使用 http://127.0.0.1。"
            rules={[{ required: true, message: "请输入供应商连接地址" }]}
          >
            <Input placeholder="例如：https://api.example.com/v1" maxLength={300} />
          </Form.Item>
          <Form.Item
            name="api_key"
            label="API Key"
            extra="Key 将在服务端加密存储，保存后不会回显明文。"
          >
            <Input.Password autoComplete="new-password" placeholder="输入供应商 API Key" maxLength={500} />
          </Form.Item>
          <div className="admin-modal-actions">
            <Button onClick={() => setCreateOpen(false)}>取消</Button>
            <Button type="primary" htmlType="submit" loading={createBusy}>创建供应商</Button>
          </div>
        </Form>
      </Modal>

      <Modal
        title={connProvider ? `连接与 Key 管理 · ${connProvider.name || connProvider.label}` : "连接与 Key 管理"}
        open={connProvider !== null}
        onCancel={() => setConnProvider(null)}
        footer={null}
        destroyOnHidden
      >
        {connProvider && (
          <Form
            key={connProvider.key}
            layout="vertical"
            initialValues={{
              name: connProvider.name && connProvider.name !== connProvider.host ? connProvider.name : "",
              base_url: connProvider.base_url || "",
              api_key: "",
            }}
            onFinish={submitConnection}
            requiredMark={false}
          >
          <Form.Item
            name="name"
            label="显示名称（可选）"
            extra="留空则显示连接域名。"
          >
            <Input placeholder="例如：主力文案 / 火山方舟视频" maxLength={80} />
          </Form.Item>
          <Form.Item
            name="base_url"
            label="连接地址（Base URL）"
            extra="外部地址需使用 https://；本地调试可使用 http://127.0.0.1。"
            rules={[{ required: true, message: "请输入供应商连接地址" }]}
          >
            <Input placeholder="例如：https://api.example.com/v1" maxLength={300} />
          </Form.Item>
          <Form.Item
            name="api_key"
            label="API Key"
            extra={connProvider?.key_hint
              ? `当前已绑定：${connProvider.key_hint}。留空保存则保持现有 Key 不变；Key 在服务端加密存储，不回显明文。`
              : "Key 将在服务端加密存储，保存后不会回显明文。"}
          >
            <Input.Password
              autoComplete="new-password"
              placeholder={connProvider?.ready ? "留空保持现有 Key 不变，或输入新 Key 覆盖" : "输入供应商 API Key"}
              maxLength={500}
            />
          </Form.Item>
          <div className="admin-modal-actions" style={{ justifyContent: "space-between" }}>
            <div>
              {connProvider?.source === "admin" && connProvider.builtin !== false && (
                <Popconfirm title="清除后台连接配置并恢复环境变量默认？" onConfirm={() => void resetConnection()}>
                  <Button danger disabled={connBusy}>恢复环境默认</Button>
                </Popconfirm>
              )}
            </div>
            <Space>
              <Button onClick={() => setConnProvider(null)}>取消</Button>
              <Button type="primary" htmlType="submit" loading={connBusy}>保存连接</Button>
            </Space>
          </div>
        </Form>
        )}
      </Modal>

      <Modal
        title={manualProvider ? `手动添加模型 · ${manualProvider.name || manualProvider.label}` : "手动添加模型"}
        open={manualProvider !== null}
        onCancel={() => setManualProvider(null)}
        footer={null}
        destroyOnHidden
      >
        <Form key={manualProvider?.key ?? "manual"} layout="vertical" onFinish={submitManual} requiredMark={false}>
          <Form.Item
            name="model_id"
            label="模型 ID"
            rules={[
              { required: true, message: "请输入模型 ID" },
              { pattern: idPattern, message: "模型 ID 格式不正确" },
            ]}
          >
            <Input placeholder="例如：claude-sonnet-4 或 doubao-seedance-2-0-fast-260128" maxLength={200} />
          </Form.Item>
          <div className="admin-modal-actions">
            <Button onClick={() => setManualProvider(null)}>取消</Button>
            <Button type="primary" htmlType="submit" loading={manualBusy}>添加并加入项目</Button>
          </div>
        </Form>
      </Modal>
    </Flex>
  );
}
