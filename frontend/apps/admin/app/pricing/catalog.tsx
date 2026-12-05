import type {
  PriceSnapshot,
  RateBillingUnit,
  RateCard,
  RateModality,
  RatePricingMode,
  RateSettings,
} from "@zomeli/api";
import { Button, Descriptions, Input, Popconfirm, Space, Table, Tag, Typography } from "antd";
import { useMemo, useState } from "react";

export const modalities: Record<RateModality, string> = {
  text: "文本模型",
  image: "图片生成",
  video: "视频生成",
  embedding: "向量模型",
  tool: "工具与检索",
};

export const settingLabels: Record<keyof RateSettings, string> = {
  usd_cny: "美元汇率（USD/CNY）",
  points_per_cny: "积分面值（积分/元）",
  default_markup: "默认加成倍率",
};

export const unitLabels: Record<RateBillingUnit, string> = {
  per_1m_tokens: "每百万 Token",
  per_unit: "每次 / 每张",
  per_second: "每秒",
};

export const modeLabels: Record<RatePricingMode, string> = {
  markup: "成本加成",
  fixed: "固定积分",
};

export const fieldLabels: Record<string, string> = {
  ...settingLabels,
  modality: "能力类型",
  target: "模型 / 工具",
  spec: "规格分档",
  unit: "计费单位",
  currency: "成本币种",
  pricing_mode: "定价模式",
  markup: "专属倍率",
  min_tokens: "Token 下限",
  max_tokens: "Token 上限",
  input_cost: "输入成本",
  output_cost: "输出成本",
  unit_cost: "单次/每秒成本",
  fixed_input_points: "固定输入积分",
  fixed_output_points: "固定输出积分",
  fixed_points: "固定单价积分",
};

export function SettingsBar({ data }: { data: RateSettings }) {
  const unitValue = Number(data.points_per_cny) > 0 ? (1 / Number(data.points_per_cny)).toFixed(4).replace(/0+$/, "").replace(/\.$/, "") : "—";
  return (
    <Descriptions
      size="small"
      column={{ xs: 1, sm: 3 }}
      items={[
        { key: "usd_cny", label: settingLabels.usd_cny, children: data.usd_cny },
        {
          key: "points_per_cny",
          label: settingLabels.points_per_cny,
          children: `${data.points_per_cny}（1 积分 ≈ ¥${unitValue}）`,
        },
        { key: "default_markup", label: settingLabels.default_markup, children: `${data.default_markup}x` },
      ]}
    />
  );
}

type RowItem = {
  index: number;
  rate: RateCard;
  rangeText: string;
  costText: string;
  cnyText: string;
  priceText: string;
  effectiveMarkup: string;
};

function currencySymbol(currency: string): string {
  return currency === "USD" ? "$" : "¥";
}

export function Catalog({
  data,
  modality,
  edit,
  remove,
  busy,
}: {
  data: PriceSnapshot;
  modality: RateModality;
  edit?: (index: number) => void;
  remove?: (index: number) => void;
  busy?: boolean;
}) {
  const [filter, setFilter] = useState("");

  const rows = useMemo<RowItem[]>(() => {
    const out: RowItem[] = [];
    data.book.rates.forEach((rate, index) => {
      if (rate.modality !== modality) return;
      const quote = data.quotes[index];
      const sym = currencySymbol(rate.currency);
      const isToken = rate.unit === "per_1m_tokens";
      const rangeText = isToken
        ? `${rate.min_tokens.toLocaleString()} – ${rate.max_tokens !== null ? rate.max_tokens.toLocaleString() : "无上限"}`
        : "—";

      const costText = isToken
        ? modality === "embedding"
          ? `输入 ${sym}${rate.input_cost}`
          : `输入 ${sym}${rate.input_cost}\n输出 ${sym}${rate.output_cost}`
        : `${sym}${rate.unit_cost}`;

      const cnyText = !quote
        ? "—"
        : isToken
          ? modality === "embedding"
            ? `¥${quote.input_cny}`
            : `输入 ¥${quote.input_cny}\n输出 ¥${quote.output_cny}`
          : `¥${quote.unit_cny}`;

      const priceText = !quote
        ? "—"
        : isToken
          ? modality === "embedding"
            ? `${quote.input_points} 积分`
            : `输入 ${quote.input_points}\n输出 ${quote.output_points}`
          : `${quote.unit_points} 积分`;

      out.push({
        index,
        rate,
        rangeText,
        costText,
        cnyText,
        priceText,
        effectiveMarkup: quote?.effective_markup ?? data.book.settings.default_markup,
      });
    });
    return out;
  }, [data, modality]);

  const filteredRows = useMemo(() => {
    const keyword = filter.trim().toLowerCase();
    if (!keyword) return rows;
    return rows.filter(
      (item) =>
        item.rate.target.toLowerCase().includes(keyword) ||
        item.rate.spec.toLowerCase().includes(keyword),
    );
  }, [rows, filter]);

  return (
    <Space orientation="vertical" style={{ width: "100%" }} size="middle">
      <Space wrap>
        <Input
          aria-label="筛选模型或工具"
          placeholder="按模型 / 工具名或规格筛选"
          allowClear
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {edit && (
          <Button type="primary" disabled={busy} onClick={() => edit(-1)}>
            新增{modalities[modality]}费率
          </Button>
        )}
      </Space>
      <Table<RowItem>
        size="small"
        rowKey="index"
        pagination={{ pageSize: 10, hideOnSinglePage: true }}
        scroll={{ x: 860 }}
        locale={{ emptyText: filter ? "没有匹配的费率项" : "尚未配置费率" }}
        dataSource={filteredRows}
        columns={[
          {
            title: modality === "tool" ? "工具标识" : "模型 ID",
            key: "target",
            render: (_, row) => <Typography.Text strong>{row.rate.target}</Typography.Text>,
          },
          {
            title: "规格 / 分档",
            key: "spec",
            render: (_, row) => (
              <Space orientation="vertical" size={2}>
                <Tag>{row.rate.spec}</Tag>
                {row.rate.unit === "per_1m_tokens" && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {row.rangeText}
                  </Typography.Text>
                )}
              </Space>
            ),
          },
          {
            title: "计费方式",
            key: "mode",
            render: (_, row) => (
              <Space wrap size={4}>
                <Tag color="blue">{unitLabels[row.rate.unit]}</Tag>
                <Tag color={row.rate.pricing_mode === "fixed" ? "purple" : "cyan"}>
                  {row.rate.pricing_mode === "fixed"
                    ? modeLabels.fixed
                    : `${modeLabels.markup} ${row.effectiveMarkup}x`}
                </Tag>
              </Space>
            ),
          },
          {
            title: "上游成本（原币种）",
            dataIndex: "costText",
            render: (s: string) => <span style={{ whiteSpace: "pre-line" }}>{s}</span>,
          },
          {
            title: "折合成本（CNY）",
            dataIndex: "cnyText",
            render: (s: string) => (
              <Typography.Text type="secondary" style={{ whiteSpace: "pre-line" }}>
                {s}
              </Typography.Text>
            ),
          },
          {
            title: "对外积分售价",
            dataIndex: "priceText",
            render: (s: string) => (
              <Typography.Text strong style={{ whiteSpace: "pre-line" }}>
                {s}
              </Typography.Text>
            ),
          },
          ...(edit && remove
            ? [
                {
                  title: "操作",
                  key: "actions",
                  render: (_: unknown, row: RowItem) => (
                    <Space>
                      <Button size="small" disabled={busy} onClick={() => edit(row.index)}>
                        编辑
                      </Button>
                      <Popconfirm
                        title="从草稿中移除这条费率？"
                        onConfirm={() => remove(row.index)}
                      >
                        <Button danger size="small" disabled={busy}>
                          移除
                        </Button>
                      </Popconfirm>
                    </Space>
                  ),
                },
              ]
            : []),
        ]}
      />
    </Space>
  );
}
