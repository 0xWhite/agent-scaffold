"use client";

import { GlobalOutlined, ReloadOutlined, ThunderboltOutlined } from "@ant-design/icons";
import {
  api,
  formatDateTime,
  getErrorMessage,
  json,
  type ProbeBoardCard,
  type ProbeBoardResponse,
  type ProbeTick,
} from "@zomeli/api";
import {
  Alert,
  Button,
  Card,
  Empty,
  Flex,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";

const AUTO_REFRESH_SECONDS = 60;

const VENDOR_STYLE: Record<string, { bg: string; color: string; short: string; tagColor?: string }> = {
  OpenAI: { bg: "#e6f9f0", color: "#059669", short: "AI", tagColor: "green" },
  Anthropic: { bg: "#fff3e6", color: "#d97706", short: "CL", tagColor: "orange" },
  Google: { bg: "#e8f2ff", color: "#2563eb", short: "GM", tagColor: "blue" },
  DeepSeek: { bg: "#eef2ff", color: "#4f46e5", short: "DS", tagColor: "geekblue" },
  xAI: { bg: "#f1f5f9", color: "#334155", short: "GK", tagColor: "default" },
  字节跳动: { bg: "#e6f7ff", color: "#0284c7", short: "DB", tagColor: "cyan" },
  "阿里云 / Qwen": { bg: "#f3e8ff", color: "#7c3aed", short: "QW", tagColor: "purple" },
  "智谱 / GLM": { bg: "#ecfeff", color: "#0891b2", short: "GL", tagColor: "cyan" },
  月之暗面: { bg: "#f5f3ff", color: "#6d28d9", short: "KM", tagColor: "purple" },
};

const STATUS_META: Record<ProbeBoardCard["status"], { label: string; color: string; dot: string }> = {
  healthy: { label: "正常", color: "green", dot: "#10b981" },
  degraded: { label: "较慢", color: "gold", dot: "#f59e0b" },
  down: { label: "异常", color: "red", dot: "#ef4444" },
  idle: { label: "待测", color: "default", dot: "#94a3b8" },
};

const OVERALL_META: Record<ProbeBoardResponse["overall_status"], { label: string; bg: string; color: string; dot: string }> = {
  healthy: { label: "健康", bg: "#ecfdf5", color: "#059669", dot: "#10b981" },
  degraded: { label: "部分较慢", bg: "#fffbeb", color: "#d97706", dot: "#f59e0b" },
  down: { label: "存在异常", bg: "#fef2f2", color: "#dc2626", dot: "#ef4444" },
  idle: { label: "待测试", bg: "#f8fafc", color: "#64748b", dot: "#94a3b8" },
};

function availabilityColor(pct: number | null) {
  if (pct === null) return "#94a3b8";
  if (pct >= 98) return "#16a34a";
  if (pct >= 90) return "#d97706";
  return "#dc2626";
}

function SpeedCard({
  card,
  days,
  probing,
  onProbe,
}: {
  card: ProbeBoardCard;
  days: number;
  probing: boolean;
  onProbe: () => void;
}) {
  const vendor = VENDOR_STYLE[card.vendor_group] ?? {
    bg: "#f1f5f9",
    color: "#475569",
    short: card.model_id.slice(0, 2).toUpperCase(),
  };
  const status = STATUS_META[card.status];
  const emptyCount = Math.max(0, 60 - card.ticks.length);
  const displayLatency = card.latest_ms ?? card.median_ms;

  return (
    <Card size="small" className="speed-card" styles={{ body: { padding: 16 } }}>
      <Flex vertical gap={14}>
        <div className="speed-card-header">
          <Flex gap={10} align="center" style={{ minWidth: 0, flex: 1 }}>
            <span className="speed-vendor-avatar" style={{ background: vendor.bg, color: vendor.color }}>
              {vendor.short}
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <Typography.Text strong ellipsis={{ tooltip: card.provider_name }} style={{ display: "block", fontSize: 15 }}>
                {card.provider_name}
              </Typography.Text>
              <Flex gap={6} align="center" wrap={false} style={{ marginTop: 2 }}>
                <Tag color={vendor.tagColor} style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "18px", paddingInline: 6 }}>
                  {card.vendor_group}
                </Tag>
                <Typography.Text
                  type="secondary"
                  code
                  ellipsis={{ tooltip: card.model_id }}
                  style={{ fontSize: 12, margin: 0, maxWidth: "100%" }}
                >
                  {card.model_id}
                </Typography.Text>
              </Flex>
            </div>
          </Flex>
          <Tag color={status.color} style={{ marginInlineEnd: 0, flexShrink: 0, borderRadius: 999, paddingInline: 10 }}>
            {status.label}
          </Tag>
        </div>

        <div className="speed-metrics-row">
          <Tooltip title={card.median_ms ? `窗口中位数 ${card.median_ms} ms` : "尚未测速"}>
            <div className="speed-metric-tile">
              <div className="speed-metric-label">
                <ThunderboltOutlined />
                <span>对话延迟</span>
              </div>
              <div className="speed-metric-value">
                {displayLatency !== null ? displayLatency : "--"}
                {displayLatency !== null && <span className="speed-metric-unit">ms</span>}
              </div>
            </div>
          </Tooltip>
          <div className="speed-metric-tile">
            <div className="speed-metric-label">
              <GlobalOutlined />
              <span>端点 PING</span>
            </div>
            <div className="speed-metric-value">
              {card.ping_ms !== null ? card.ping_ms : "--"}
              {card.ping_ms !== null && <span className="speed-metric-unit">ms</span>}
            </div>
          </div>
        </div>

        <div className="speed-availability-row">
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            可用性 · {days} 天{card.total_count > 0 ? `（${card.success_count}/${card.total_count}）` : ""}
          </Typography.Text>
          <span className="speed-availability-pct" style={{ color: availabilityColor(card.availability) }}>
            {card.availability !== null ? `${card.availability.toFixed(2)}%` : "--"}
          </span>
        </div>

        <Flex vertical gap={6}>
          <Flex justify="space-between" align="center">
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              近 60 次记录
            </Typography.Text>
            <Button
              type="link"
              size="small"
              style={{ paddingInline: 0, height: "auto", fontSize: 12 }}
              disabled={!card.ready}
              loading={probing}
              onClick={onProbe}
            >
              {probing ? "测速中..." : "立即测速"}
            </Button>
          </Flex>

          <div className="speed-heartbeat-bars" role="img" aria-label={`${card.model_id} 最近测速状态条`}>
            {Array.from({ length: emptyCount }, (_, idx) => (
              <span key={`empty-${idx}`} className="speed-bar" />
            ))}
            {card.ticks.map((tick: ProbeTick) => (
              <Tooltip
                key={tick.id}
                title={
                  <div>
                    <div>{formatDateTime(tick.created_at)}</div>
                    <div>对话延迟：{tick.elapsed_ms} ms</div>
                    {tick.ping_ms !== null && <div>端点 PING：{tick.ping_ms} ms</div>}
                    {tick.error && <div style={{ color: "#fca5a5" }}>错误：{tick.error}</div>}
                  </div>
                }
              >
                <span className={`speed-bar is-${tick.status}`} />
              </Tooltip>
            ))}
          </div>

          <div className="speed-heartbeat-footer">
            <span>PAST</span>
            <span>{card.last_checked_at ? `最近 ${formatDateTime(card.last_checked_at)}` : "NOW"}</span>
          </div>
        </Flex>

        {card.last_error && (
          <Typography.Text type="danger" ellipsis={{ tooltip: card.last_error }} style={{ fontSize: 12 }}>
            最近报错：{card.last_error}
          </Typography.Text>
        )}
      </Flex>
    </Card>
  );
}

export function SpeedBoardPanel() {
  const [days, setDays] = useState<7 | 15 | 30>(7);
  const [board, setBoard] = useState<ProbeBoardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [batchBusy, setBatchBusy] = useState(false);
  const [probingKey, setProbingKey] = useState<string | null>(null);
  const [schedBusy, setSchedBusy] = useState(false);
  const [countdown, setCountdown] = useState(AUTO_REFRESH_SECONDS);
  const [error, setError] = useState("");
  const [toast, holder] = message.useMessage();

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    const b = await api<ProbeBoardResponse>(`/admin/ai/probes/board?days=${days}`, { signal });
    if (!signal?.aborted) {
      setBoard(b);
      setCountdown(AUTO_REFRESH_SECONDS);
    }
  }, [days]);

  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    setError("");
    void loadAll(ctl.signal)
      .catch(e => { if (!ctl.signal.aborted) setError(getErrorMessage(e)); })
      .finally(() => { if (!ctl.signal.aborted) setLoading(false); });
    return () => ctl.abort();
  }, [loadAll]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          void loadAll().catch(() => {});
          return AUTO_REFRESH_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loadAll]);

  async function probeSingle(providerKey: string, modelId: string) {
    const k = `${providerKey}:${modelId}`;
    setProbingKey(k);
    setError("");
    try {
      await api("/admin/ai/probes", json("POST", { model: modelId, provider_key: providerKey }));
      toast.success(`已完成 ${modelId} 测速`);
      await loadAll();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setProbingKey(null);
    }
  }

  async function probeBatch() {
    setBatchBusy(true);
    setError("");
    try {
      const res = await api<{ ok: boolean; count: number }>("/admin/ai/probes/batch", {
        method: "POST",
        timeoutMs: 90_000,
      });
      toast.success(`已完成 ${res.count} 个文本模型测速`);
      await loadAll();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBatchBusy(false);
    }
  }

  async function updateSchedule(enabled: boolean, intervalMinutes: 15 | 30 | 60) {
    setSchedBusy(true);
    setError("");
    try {
      await api("/admin/ai/probes/schedule", json("PUT", { enabled, interval_minutes: intervalMinutes }));
      toast.success(enabled ? `已开启低频巡检（每 ${intervalMinutes} 分钟）` : "已关闭定时巡检");
      await loadAll();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setSchedBusy(false);
    }
  }

  const overall = OVERALL_META[board?.overall_status ?? "idle"];
  const schedule = board?.schedule ?? { enabled: false, interval_minutes: 30 as const, last_run_at: null };
  const readyCardCount = useMemo(() => (board?.cards ?? []).filter(c => c.ready).length, [board]);

  return (
    <Flex vertical gap={18}>
      {holder}
      {error && <Alert showIcon type="error" title={error} closable onClose={() => setError("")} />}

      <Flex justify="space-between" align="center" wrap gap={12}>
        <Space wrap size={10}>
          <Segmented<7 | 15 | 30>
            value={days}
            onChange={v => setDays(v)}
            options={[
              { label: "7 天", value: 7 },
              { label: "15 天", value: 15 },
              { label: "30 天", value: 30 },
            ]}
          />
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "4px 12px",
              borderRadius: 999,
              fontSize: 13,
              fontWeight: 500,
              background: overall.bg,
              color: overall.color,
            }}
          >
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: overall.dot }} />
            {overall.label}
          </span>
        </Space>

        <Space wrap size={10}>
          <Tooltip title="开启后后台将按设定间隔自动巡检所有已加入项目的文本模型（每次消耗极少量 Token）；默认关闭。">
            <Space size={6}>
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>定时巡检</Typography.Text>
              <Switch
                size="small"
                checked={schedule.enabled}
                loading={schedBusy}
                onChange={checked => void updateSchedule(checked, schedule.interval_minutes)}
              />
            </Space>
          </Tooltip>
          {schedule.enabled && (
            <Select<15 | 30 | 60>
              size="small"
              style={{ width: 98 }}
              disabled={schedBusy}
              value={schedule.interval_minutes}
              onChange={val => void updateSchedule(true, val)}
              options={[
                { value: 15, label: "每 15 分钟" },
                { value: 30, label: "每 30 分钟" },
                { value: 60, label: "每 60 分钟" },
              ]}
            />
          )}
          <Button
            type="primary"
            icon={<ThunderboltOutlined />}
            loading={batchBusy}
            disabled={loading || readyCardCount === 0}
            onClick={() => void probeBatch()}
          >
            一键测速全部
          </Button>
          <Button
            icon={<ReloadOutlined />}
            onClick={() => void loadAll().catch(e => setError(getErrorMessage(e)))}
          >
            自动刷新: {countdown}s
          </Button>
        </Space>
      </Flex>

      {loading && !board ? (
        <Spin />
      ) : (board?.cards.length ?? 0) === 0 ? (
        <Card>
          <Empty description="暂无已加入项目的文本模型，请先在「供应商与模型」中添加并加入文本模型" />
        </Card>
      ) : (
        <div className="speed-board-grid">
          {board!.cards.map(card => (
            <SpeedCard
              key={`${card.provider_key}:${card.model_id}`}
              card={card}
              days={days}
              probing={probingKey === `${card.provider_key}:${card.model_id}` || batchBusy}
              onProbe={() => void probeSingle(card.provider_key, card.model_id)}
            />
          ))}
        </div>
      )}
    </Flex>
  );
}
