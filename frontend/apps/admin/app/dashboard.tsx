"use client";

import {
  ApiOutlined,
  AuditOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  DashboardOutlined,
  GiftOutlined,
  ReloadOutlined,
  RobotOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { api, formatDateTime, getErrorMessage, type AdminDashboard, type AdminExecutionRow } from "@zomeli/api";
import { Alert, Button, Card, Col, Empty, Row, Segmented, Space, Spin, Statistic, Table, Tag, Tooltip, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useState } from "react";
import { ExecutionStatusTag } from "./execution-detail";

export type DashboardTarget =
  | "executions"
  | "users"
  | "package-plans"
  | "ledger"
  | "pricing"
  | "ai-providers"
  | "ai-models"
  | "ai-speed"
  | "ai-prompts";

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

export function DashboardPanel({
  onNavigate,
  onOpenExecution,
}: {
  onNavigate: (view: DashboardTarget) => void;
  onOpenExecution: (id: string) => void;
}) {
  const [days, setDays] = useState<number>(7);
  const [data, setData] = useState<AdminDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (period: number, signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const res = await api<AdminDashboard>(`/admin/dashboard?days=${period}`, { signal });
      if (!signal?.aborted) setData(res);
    } catch (cause) {
      if (!signal?.aborted) setError(getErrorMessage(cause));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(days, controller.signal);
    return () => controller.abort();
  }, [days, load]);

  const failureColumns: ColumnsType<AdminExecutionRow> = [
    { title: "状态", dataIndex: "status", key: "status", width: 96, render: (_, row) => <ExecutionStatusTag status={row.status} /> },
    { title: "用户账号", dataIndex: "user_email", key: "user_email", width: 200, ellipsis: true },
    { title: "输入摘要", dataIndex: "input_preview", key: "input_preview", ellipsis: true, render: v => v || "—" },
    { title: "错误信息", dataIndex: "error", key: "error", width: 240, ellipsis: true, render: v => v ? <Typography.Text type="danger">{v}</Typography.Text> : "—" },
    { title: "时间", dataIndex: "created_at", key: "created_at", width: 170, render: formatDateTime },
    {
      title: "操作",
      key: "op",
      width: 100,
      fixed: "right",
      render: (_, row) => (
        <Button size="small" type="link" icon={<AuditOutlined />} onClick={() => onOpenExecution(row.id)}>
          排查详情
        </Button>
      ),
    },
  ];

  const modelColumns: ColumnsType<AdminDashboard["usage"]["top_models"][number]> = [
    {
      title: "模型",
      dataIndex: "model",
      key: "model",
      ellipsis: true,
      render: (m: string, row) => (
        <Space size={6}>
          <code>{m}</code>
          <Tag>{row.provider_key || row.modality}</Tag>
        </Space>
      ),
    },
    { title: "调用", dataIndex: "calls", key: "calls", width: 72, align: "right" },
    {
      title: "总 Token",
      dataIndex: "total_tokens",
      key: "total_tokens",
      width: 100,
      align: "right",
      render: (v: number) => (v > 0 ? formatCompact(v) : "—"),
    },
    {
      title: "失败",
      dataIndex: "failed_calls",
      key: "failed_calls",
      width: 72,
      align: "right",
      render: (v: number) => (v > 0 ? <Tag color="red">{v}</Tag> : <Typography.Text type="secondary">0</Typography.Text>),
    },
    {
      title: "估算积分",
      dataIndex: "estimated_points",
      key: "estimated_points",
      width: 96,
      align: "right",
      render: (v: number | null) => (v !== null ? v : "—"),
    },
  ];

  const maxDaily = data ? Math.max(1, ...data.executions.daily.map(d => d.total)) : 1;

  return (
    <Space orientation="vertical" size={16} style={{ width: "100%" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Space wrap size={8}>
          <Segmented
            value={days}
            onChange={v => setDays(Number(v))}
            options={[
              { label: "近 24 小时", value: 1 },
              { label: "近 7 天", value: 7 },
              { label: "近 30 天", value: 30 },
            ]}
          />
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(days)}>
            刷新
          </Button>
        </Space>
        <Space wrap size={8}>
          <Button size="small" icon={<ThunderboltOutlined />} onClick={() => onNavigate("ai-speed")}>模型测速</Button>
          <Button size="small" icon={<ApiOutlined />} onClick={() => onNavigate("ai-providers")}>供应商与模型</Button>
          <Button size="small" icon={<TeamOutlined />} onClick={() => onNavigate("users")}>用户管理</Button>
          <Button size="small" icon={<GiftOutlined />} onClick={() => onNavigate("package-plans")}>套餐管理</Button>
        </Space>
      </div>

      {error && <Alert type="error" showIcon title={error} />}

      <Spin spinning={loading && !data}>
        {data && (
          <Space orientation="vertical" size={16} style={{ width: "100%" }}>
            <Row gutter={[16, 16]}>
              <Col xs={24} sm={12} xl={6}>
                <Card size="small" hoverable onClick={() => onNavigate("executions")} styles={{ body: { padding: 16 } }}>
                  <Statistic
                    title="执行次数"
                    value={data.executions.total}
                    suffix={<Typography.Text type="secondary" style={{ fontSize: 13 }}>成功率 {data.executions.success_rate}%</Typography.Text>}
                  />
                  <Space wrap size={6} style={{ marginTop: 10 }}>
                    <Tag color={data.executions.active > 0 ? "processing" : "default"}>进行中 {data.executions.active}</Tag>
                    <Tag color={data.executions.failed + data.executions.interrupted > 0 ? "red" : "green"}>
                      异常 {data.executions.failed + data.executions.interrupted}
                    </Tag>
                  </Space>
                </Card>
              </Col>

              <Col xs={24} sm={12} xl={6}>
                <Card size="small" styles={{ body: { padding: 16 } }}>
                  <Statistic
                    title="模型 Token 用量"
                    value={formatCompact(data.usage.total_tokens)}
                    suffix={<Typography.Text type="secondary" style={{ fontSize: 13 }}>{data.usage.calls} 次调用</Typography.Text>}
                  />
                  <Space wrap size={6} style={{ marginTop: 10 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      入 {formatCompact(data.usage.prompt_tokens)} / 出 {formatCompact(data.usage.completion_tokens)}
                    </Typography.Text>
                    {data.usage.fallback_count > 0 && <Tag color="gold">降级 {data.usage.fallback_count}</Tag>}
                  </Space>
                </Card>
              </Col>

              <Col xs={24} sm={12} xl={6}>
                <Card size="small" hoverable onClick={() => onNavigate("ledger")} styles={{ body: { padding: 16 } }}>
                  <Statistic
                    title="实扣积分"
                    value={data.points.charged_points}
                    suffix={<Typography.Text type="secondary" style={{ fontSize: 13 }}>积分</Typography.Text>}
                  />
                  <Space wrap size={6} style={{ marginTop: 10 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>发放 +{data.points.granted_points}</Typography.Text>
                    {data.usage.estimated_points !== null && <Tag color="blue">估算成本 {data.usage.estimated_points}</Tag>}
                  </Space>
                </Card>
              </Col>

              <Col xs={24} sm={12} xl={6}>
                <Card size="small" hoverable onClick={() => onNavigate("users")} styles={{ body: { padding: 16 } }}>
                  <Statistic
                    title="注册用户"
                    value={data.users.total}
                    suffix={<Typography.Text type="secondary" style={{ fontSize: 13 }}>活跃 {data.users.active_in_period}</Typography.Text>}
                  />
                  <Space wrap size={6} style={{ marginTop: 10 }}>
                    <Tag color="green">生效套餐 {data.users.active_packages}</Tag>
                    {data.users.expiring_soon > 0 && (
                      <Tag color="orange" icon={<WarningOutlined />}>7日内到期 {data.users.expiring_soon}</Tag>
                    )}
                  </Space>
                </Card>
              </Col>
            </Row>

            <Row gutter={[16, 16]}>
              <Col xs={24} lg={14}>
                <Space orientation="vertical" size={16} style={{ width: "100%" }}>
                  <Card
                    size="small"
                    title={<Space size={6}><DashboardOutlined /><span>每日执行趋势</span></Space>}
                    extra={<Button type="link" size="small" onClick={() => onNavigate("executions")}>全部记录</Button>}
                  >
                    {data.executions.daily.length === 0 ? (
                      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无执行数据" />
                    ) : (
                      <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 120, paddingTop: 12 }}>
                        {data.executions.daily.map(day => {
                          const totalH = day.total ? Math.max(8, Math.round((day.total / maxDaily) * 86)) : 3;
                          const failH = day.total ? Math.round((day.failed / day.total) * totalH) : 0;
                          const okH = Math.max(0, totalH - failH);
                          return (
                            <Tooltip
                              key={day.date}
                              title={`${day.date}：共 ${day.total} 次（成功 ${day.succeeded} / 异常 ${day.failed}）`}
                            >
                              <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                                <div style={{ width: "100%", maxWidth: 28, display: "flex", flexDirection: "column", justifyContent: "flex-end", height: 88 }}>
                                  {failH > 0 && (
                                    <div style={{ height: failH, background: "#ff7875", borderRadius: okH > 0 ? "3px 3px 0 0" : 3 }} />
                                  )}
                                  {okH > 0 && (
                                    <div
                                      style={{
                                        height: okH,
                                        background: day.total ? "#1677ff" : "#f0f0f0",
                                        borderRadius: failH > 0 ? "0 0 3px 3px" : 3,
                                      }}
                                    />
                                  )}
                                </div>
                                <Typography.Text type="secondary" style={{ fontSize: 11 }}>{day.date.slice(5)}</Typography.Text>
                              </div>
                            </Tooltip>
                          );
                        })}
                      </div>
                    )}
                  </Card>

                  <Card
                    size="small"
                    title="模型用量分布（Top 8）"
                    extra={<Button type="link" size="small" onClick={() => onNavigate("pricing")}>积分定价</Button>}
                  >
                    <Table
                      size="small"
                      rowKey={r => `${r.provider_key}:${r.model}`}
                      columns={modelColumns}
                      dataSource={data.usage.top_models}
                      pagination={false}
                      locale={{ emptyText: "周期内暂无模型调用记录" }}
                    />
                  </Card>
                </Space>
              </Col>

              <Col xs={24} lg={10}>
                <Space orientation="vertical" size={16} style={{ width: "100%" }}>
                  <Card
                    size="small"
                    title={
                      <Space size={6}>
                        <RobotOutlined />
                        <span>AI 能力路由</span>
                        <Tag color={data.ai.ready_providers > 0 ? "green" : "orange"}>
                          供应商就绪 {data.ai.ready_providers}/{data.ai.total_providers}
                        </Tag>
                      </Space>
                    }
                    extra={<Button type="link" size="small" onClick={() => onNavigate("ai-models")}>配置</Button>}
                  >
                    <Space orientation="vertical" size={10} style={{ width: "100%" }}>
                      {data.ai.slots.map(slot => (
                        <div
                          key={slot.slot}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            padding: "6px 10px",
                            borderRadius: 6,
                            background: "#fafafa",
                            border: "1px solid #f0f0f0",
                          }}
                        >
                          <Space size={6}>
                            {slot.ready ? (
                              <CheckCircleOutlined style={{ color: "#52c41a" }} />
                            ) : (
                              <CloseCircleOutlined style={{ color: "#ff4d4f" }} />
                            )}
                            <Typography.Text strong>{slot.label}</Typography.Text>
                          </Space>
                          <Space size={6} style={{ minWidth: 0 }}>
                            <Tag>{slot.provider_key}</Tag>
                            <Typography.Text code ellipsis style={{ maxWidth: 160 }}>{slot.model || "未配置"}</Typography.Text>
                          </Space>
                        </div>
                      ))}
                    </Space>
                  </Card>

                  <Card
                    size="small"
                    title={<Space size={6}><ThunderboltOutlined /><span>最近测速状态</span></Space>}
                    extra={<Button type="link" size="small" onClick={() => onNavigate("ai-speed")}>测速看板</Button>}
                  >
                    {data.ai.recent_probes.length === 0 ? (
                      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无测速记录" />
                    ) : (
                      <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                        {data.ai.recent_probes.map(probe => (
                          <div
                            key={`${probe.provider_key}:${probe.model}`}
                            style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
                          >
                            <Space size={6} style={{ minWidth: 0 }}>
                              <Tag color={probe.error ? "red" : "green"}>{probe.error ? "异常" : "正常"}</Tag>
                              <Typography.Text code ellipsis style={{ maxWidth: 170 }}>{probe.model}</Typography.Text>
                            </Space>
                            <Typography.Text type={probe.error ? "danger" : "secondary"} style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                              {probe.error ? probe.error.slice(0, 24) : `${probe.elapsed_ms} ms`}
                            </Typography.Text>
                          </div>
                        ))}
                      </Space>
                    )}
                  </Card>
                </Space>
              </Col>
            </Row>

            <Card
              size="small"
              title="最近异常任务（失败 / 中断）"
              extra={<Button type="link" size="small" onClick={() => onNavigate("executions")}>查看全部执行</Button>}
            >
              <Table
                size="small"
                rowKey="id"
                columns={failureColumns}
                dataSource={data.recent_failures}
                pagination={false}
                scroll={{ x: 860 }}
                locale={{ emptyText: "近期没有失败或中断任务" }}
              />
            </Card>
          </Space>
        )}
      </Spin>
    </Space>
  );
}
