import type {
  AiModelSlot,
  PriceBook,
  RateBillingUnit,
  RateCard,
  RateModality,
  RatePricingMode,
  RateSettings,
} from "@zomeli/api";
import { Alert, AutoComplete, Col, Collapse, Form, InputNumber, Modal, Row, Select } from "antd";
import { useMemo } from "react";
import { modalities, modeLabels, settingLabels, unitLabels } from "./catalog";

export type Editor = { kind: RateModality | "settings"; index: number };

const required = [{ required: true, message: "请填写此项" }];
const nameRules = [{ required: true, whitespace: true, message: "请填写此项" }];

const DEFAULT_CARDS: Record<RateModality, Partial<RateCard>> = {
  text: {
    modality: "text",
    spec: "标准",
    unit: "per_1m_tokens",
    currency: "USD",
    pricing_mode: "markup",
    min_tokens: 0,
    max_tokens: null,
  },
  image: {
    modality: "image",
    spec: "1024x1024 · 默认",
    unit: "per_unit",
    currency: "CNY",
    pricing_mode: "fixed",
    min_tokens: 0,
    max_tokens: null,
    fixed_points: "10",
  },
  video: {
    modality: "video",
    spec: "720p · 图生视频",
    unit: "per_second",
    currency: "CNY",
    pricing_mode: "markup",
    min_tokens: 0,
    max_tokens: null,
  },
  embedding: {
    modality: "embedding",
    spec: "标准",
    unit: "per_1m_tokens",
    currency: "CNY",
    pricing_mode: "markup",
    min_tokens: 0,
    max_tokens: null,
  },
  tool: {
    modality: "tool",
    target: "search_notes",
    spec: "按次调用",
    unit: "per_unit",
    currency: "CNY",
    pricing_mode: "fixed",
    min_tokens: 0,
    max_tokens: null,
    fixed_points: "2",
  },
};

const UNIT_OPTIONS: Record<RateModality, RateBillingUnit[]> = {
  text: ["per_1m_tokens"],
  embedding: ["per_1m_tokens"],
  image: ["per_unit"],
  video: ["per_second", "per_1m_tokens", "per_unit"],
  tool: ["per_unit"],
};

const SPEC_OPTIONS: Record<RateModality, { value: string; label: string }[]> = {
  text: [
    { value: "标准", label: "标准（不区分上下文长度）" },
    { value: "短上下文（≤128k）", label: "短上下文（≤128k）" },
    { value: "长上下文（>128k）", label: "长上下文（>128k）" },
    { value: "短上下文（≤200k）", label: "短上下文（≤200k）" },
    { value: "长上下文（>200k）", label: "长上下文（>200k）" },
  ],
  image: [
    { value: "1K · 标准", label: "1K · 标准" },
    { value: "1K · 高清", label: "1K · 高清" },
    { value: "2K · 高清", label: "2K · 高清" },
    { value: "4K · 超清", label: "4K · 超清" },
    { value: "960x1280 · 3:4 封面", label: "960x1280 · 3:4 封面" },
    { value: "1024x1024 · 默认", label: "1024x1024 · 默认" },
  ],
  video: [
    { value: "480p · 文生视频", label: "480p · 文生视频" },
    { value: "720p · 文生视频", label: "720p · 文生视频" },
    { value: "720p · 图生视频", label: "720p · 图生视频（含参考图）" },
    { value: "1080p · 文生视频", label: "1080p · 文生视频" },
    { value: "1080p · 图生视频", label: "1080p · 图生视频（含参考图）" },
  ],
  embedding: [
    { value: "标准", label: "标准" },
    { value: "高维（3072 维）", label: "高维（3072 维）" },
  ],
  tool: [
    { value: "按次调用", label: "按次调用" },
    { value: "深度检索", label: "深度检索" },
  ],
};

const SPEC_TOKEN_PRESETS: Record<string, { min_tokens: number; max_tokens: number | null }> = {
  标准: { min_tokens: 0, max_tokens: null },
  "短上下文（≤128k）": { min_tokens: 0, max_tokens: 128000 },
  "长上下文（>128k）": { min_tokens: 128001, max_tokens: null },
  "短上下文（≤200k）": { min_tokens: 0, max_tokens: 200000 },
  "长上下文（>200k）": { min_tokens: 200001, max_tokens: null },
};

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return Number(n.toFixed(4)).toLocaleString("zh-CN", { maximumFractionDigits: 4 });
}

function NumberField({
  name,
  label,
  decimal = false,
  min = 0,
  optional = false,
  placeholder,
  extra,
}: {
  name: string;
  label: string;
  decimal?: boolean;
  min?: number;
  optional?: boolean;
  placeholder?: string;
  extra?: string;
}) {
  return (
    <Form.Item name={name} label={label} extra={extra} rules={optional ? [] : required}>
      <InputNumber
        stringMode={decimal}
        min={min}
        max={decimal ? 999999.999999 : 2147483647}
        placeholder={placeholder ?? (optional ? "选填" : "请输入数字")}
        style={{ width: "100%" }}
      />
    </Form.Item>
  );
}

export function RateEditor({
  editor: { kind, index },
  book,
  models,
  busy,
  close,
  save,
}: {
  editor: Editor;
  book: PriceBook;
  models: AiModelSlot[];
  busy: boolean;
  close: () => void;
  save: (book: PriceBook) => void;
}) {
  const [form] = Form.useForm();
  const existing = kind === "settings" ? undefined : book.rates[index];
  const initial = kind === "settings" ? book.settings : (existing ?? DEFAULT_CARDS[kind]);

  const unit: RateBillingUnit =
    Form.useWatch("unit", form) ??
    (kind === "settings" ? "per_1m_tokens" : (existing?.unit ?? DEFAULT_CARDS[kind].unit ?? "per_1m_tokens"));
  const currency = Form.useWatch("currency", form) ?? (kind === "settings" ? "CNY" : (existing?.currency ?? DEFAULT_CARDS[kind].currency ?? "CNY"));
  const pricingMode: RatePricingMode =
    Form.useWatch("pricing_mode", form) ??
    (kind === "settings" ? "markup" : (existing?.pricing_mode ?? DEFAULT_CARDS[kind].pricing_mode ?? "markup"));
  const watchMarkup = Form.useWatch("markup", form);
  const watchIn = Form.useWatch("input_cost", form);
  const watchOut = Form.useWatch("output_cost", form);
  const watchUnitCost = Form.useWatch("unit_cost", form);
  const watchFixedIn = Form.useWatch("fixed_input_points", form);
  const watchFixedOut = Form.useWatch("fixed_output_points", form);
  const watchFixedPts = Form.useWatch("fixed_points", form);

  const sym = currency === "USD" ? "$" : "¥";

  const previewText = useMemo(() => {
    if (kind === "settings") return "";
    const fx = currency === "USD" ? Number(book.settings.usd_cny || 7.2) : 1;
    const ptsPerCny = Number(book.settings.points_per_cny || 100);
    const markup = watchMarkup ? Number(watchMarkup) : Number(book.settings.default_markup || 1.5);
    if (unit === "per_1m_tokens") {
      const inCny = Number(watchIn || 0) * fx;
      const outCny = Number(watchOut || 0) * fx;
      const inPts = pricingMode === "fixed" ? Number(watchFixedIn || 0) : inCny * markup * ptsPerCny;
      const outPts = pricingMode === "fixed" ? Number(watchFixedOut || 0) : outCny * markup * ptsPerCny;
      if (kind === "embedding") {
        return `输入：折合 ¥${fmtNum(inCny)} / 百万 Token → 售价 ${fmtNum(inPts)} 积分 / 百万 Token`;
      }
      return `输入：¥${fmtNum(inCny)} → ${fmtNum(inPts)} 积分/百万 Token ｜ 输出：¥${fmtNum(outCny)} → ${fmtNum(outPts)} 积分/百万 Token`;
    }
    const unitLabel = unit === "per_second" ? "秒" : kind === "image" ? "张" : "次";
    const cny = Number(watchUnitCost || 0) * fx;
    const pts = pricingMode === "fixed" ? Number(watchFixedPts || 0) : cny * markup * ptsPerCny;
    return `单${unitLabel}折合成本 ¥${fmtNum(cny)} → 对外售价 ${fmtNum(pts)} 积分 / ${unitLabel}`;
  }, [
    kind,
    currency,
    unit,
    pricingMode,
    watchMarkup,
    watchIn,
    watchOut,
    watchUnitCost,
    watchFixedIn,
    watchFixedOut,
    watchFixedPts,
    book.settings,
  ]);

  const hasAdvancedValues = Boolean(
    existing &&
      (existing.markup !== null ||
        existing.min_tokens > 0 ||
        existing.max_tokens !== null ||
        (kind === "text" && existing.spec !== "标准")),
  );

  async function submit() {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    const next = structuredClone(book);

    if (kind === "settings") {
      next.settings = {
        usd_cny: String(v.usd_cny),
        points_per_cny: String(v.points_per_cny),
        default_markup: String(v.default_markup),
      } as RateSettings;
      save(next);
      return;
    }

    const target = String(v.target ?? "").trim();
    const spec = String(v.spec ?? "").trim() || (DEFAULT_CARDS[kind].spec ?? "标准");
    const cardUnit = (v.unit as RateBillingUnit) || (DEFAULT_CARDS[kind].unit ?? "per_1m_tokens");
    const cardMode = (v.pricing_mode as RatePricingMode) || "markup";
    const minTokens = cardUnit === "per_1m_tokens" ? Number(v.min_tokens ?? 0) : 0;
    const maxTokens =
      cardUnit === "per_1m_tokens" && v.max_tokens !== undefined && v.max_tokens !== null && v.max_tokens !== ""
        ? Number(v.max_tokens)
        : null;

    if (cardUnit === "per_1m_tokens" && maxTokens !== null && maxTokens < minTokens) {
      form.setFields([{ name: "max_tokens", errors: ["上限不能小于下限"] }]);
      return;
    }

    const other = (i: number) => i !== index;
    const duplicateSpec = book.rates.some(
      (r, i) => other(i) && r.modality === kind && r.target === target && r.spec === spec,
    );
    if (duplicateSpec) {
      form.setFields([{ name: "target", errors: ["该模型/工具已存在相同规格，请在高级设置中区分规格名称"] }]);
      return;
    }
    if (cardUnit === "per_1m_tokens") {
      const overlap = book.rates.some(
        (r, i) =>
          other(i) &&
          r.modality === kind &&
          r.target === target &&
          r.unit === "per_1m_tokens" &&
          r.min_tokens <= (maxTokens ?? Infinity) &&
          minTokens <= (r.max_tokens ?? Infinity),
      );
      if (overlap) {
        form.setFields([{ name: "target", errors: ["同一模型的输入 Token 区间不能重叠，请检查高级设置中的上下限"] }]);
        return;
      }
    }

    const strOrNull = (val: unknown) =>
      val === undefined || val === null || val === "" ? null : String(val);

    const card: RateCard = {
      modality: kind,
      target,
      spec,
      unit: cardUnit,
      currency: v.currency || "CNY",
      pricing_mode: cardMode,
      markup: cardMode === "markup" ? strOrNull(v.markup) : null,
      min_tokens: minTokens,
      max_tokens: maxTokens,
      input_cost: cardUnit === "per_1m_tokens" ? String(v.input_cost ?? "0") : "0",
      output_cost: cardUnit === "per_1m_tokens" && kind !== "embedding" ? String(v.output_cost ?? "0") : "0",
      unit_cost: cardUnit !== "per_1m_tokens" ? String(v.unit_cost ?? "0") : "0",
      fixed_input_points: cardMode === "fixed" && cardUnit === "per_1m_tokens" ? strOrNull(v.fixed_input_points) : null,
      fixed_output_points:
        cardMode === "fixed" && cardUnit === "per_1m_tokens" && kind !== "embedding"
          ? strOrNull(v.fixed_output_points)
          : null,
      fixed_points: cardMode === "fixed" && cardUnit !== "per_1m_tokens" ? strOrNull(v.fixed_points) : null,
    };

    const dest = index < 0 ? next.rates.length : index;
    next.rates[dest] = card;
    save(next);
  }

  const slotOptions =
    kind === "settings"
      ? []
      : kind === "tool"
        ? [{ value: "search_notes" }]
        : [
            ...new Set(
              models
                .filter((m) =>
                  kind === "text"
                    ? ["chat", "research", "skill_generate", "memory_extract"].includes(m.key)
                    : m.key === kind,
                )
                .map((m) => m.effective)
                .filter((v): v is string => !!v),
            ),
          ].map((value) => ({ value }));

  const showUnitSelect = kind !== "settings" && UNIT_OPTIONS[kind].length > 1;
  const showSpecInMain = kind === "image" || kind === "video";

  return (
    <Modal
      open
      title={
        kind === "settings"
          ? "编辑全局定价参数"
          : `${index < 0 ? "新增" : "编辑"}${modalities[kind]}费率`
      }
      okText="保存草稿"
      cancelText="取消"
      confirmLoading={busy}
      onCancel={() => {
        if (!busy) close();
      }}
      onOk={submit}
      width={560}
    >
      <Form form={form} layout="vertical" initialValues={initial}>
        {kind === "settings" ? (
          <>
            <NumberField
              name="usd_cny"
              label={settingLabels.usd_cny}
              decimal
              min={0.000001}
              extra="仅用于把美元（USD）报价的模型自动折算为人民币。"
            />
            <NumberField
              name="points_per_cny"
              label={settingLabels.points_per_cny}
              decimal
              min={0.000001}
              extra="推荐 100（即 1 积分 = 1 分钱，方便核算成本）。"
            />
            <NumberField
              name="default_markup"
              label={settingLabels.default_markup}
              decimal
              min={0.000001}
              extra="成本加成模式下的默认倍数，例如 1.5 表示按上游成本的 1.5 倍定价。"
            />
          </>
        ) : (
          <>
            <Row gutter={12}>
              <Col span={showSpecInMain ? 14 : 24}>
                <Form.Item name="target" label={kind === "tool" ? "工具标识" : "模型 ID"} rules={nameRules}>
                  <AutoComplete
                    options={slotOptions}
                    maxLength={200}
                    placeholder={kind === "tool" ? "例如：search_notes" : "选择当前在用模型，或输入模型 ID"}
                  />
                </Form.Item>
              </Col>
              {showSpecInMain && (
                <Col span={10}>
                  <Form.Item name="spec" label="规格" rules={nameRules}>
                    <AutoComplete
                      options={SPEC_OPTIONS[kind]}
                      maxLength={200}
                      placeholder="下拉选择，或输入自定义规格"
                    />
                  </Form.Item>
                </Col>
              )}
            </Row>

            <Row gutter={12}>
              {showUnitSelect && (
                <Col span={8}>
                  <Form.Item name="unit" label="计费单位" rules={required}>
                    <Select options={UNIT_OPTIONS[kind].map((u) => ({ value: u, label: unitLabels[u] }))} />
                  </Form.Item>
                </Col>
              )}
              <Col span={showUnitSelect ? 8 : 12}>
                <Form.Item name="currency" label="供应商报价币种" rules={required}>
                  <Select
                    options={[
                      { value: "CNY", label: "人民币（¥ CNY）" },
                      { value: "USD", label: "美元（$ USD）" },
                    ]}
                  />
                </Form.Item>
              </Col>
              <Col span={showUnitSelect ? 8 : 12}>
                <Form.Item name="pricing_mode" label="定价方式" rules={required}>
                  <Select
                    options={[
                      { value: "markup", label: "按成本加成（推荐）" },
                      { value: "fixed", label: "直接定固定积分" },
                    ]}
                  />
                </Form.Item>
              </Col>
            </Row>

            {unit === "per_1m_tokens" ? (
              <>
                <Row gutter={12}>
                  <Col span={kind === "embedding" ? 24 : 12}>
                    <NumberField
                      name="input_cost"
                      label={`输入成本（${sym} / 百万 Token）`}
                      decimal
                      min={0}
                      placeholder={currency === "USD" ? "例如 2.5" : "例如 2"}
                    />
                  </Col>
                  {kind !== "embedding" && (
                    <Col span={12}>
                      <NumberField
                        name="output_cost"
                        label={`输出成本（${sym} / 百万 Token）`}
                        decimal
                        min={0}
                        placeholder={currency === "USD" ? "例如 10" : "例如 8"}
                      />
                    </Col>
                  )}
                </Row>
                {pricingMode === "fixed" && (
                  <Row gutter={12}>
                    <Col span={kind === "embedding" ? 24 : 12}>
                      <NumberField
                        name="fixed_input_points"
                        label="输入售价（积分 / 百万 Token）"
                        decimal
                        min={0}
                        placeholder="例如 2000"
                      />
                    </Col>
                    {kind !== "embedding" && (
                      <Col span={12}>
                        <NumberField
                          name="fixed_output_points"
                          label="输出售价（积分 / 百万 Token）"
                          decimal
                          min={0}
                          placeholder="例如 8000"
                        />
                      </Col>
                    )}
                  </Row>
                )}
              </>
            ) : (
              <Row gutter={12}>
                <Col span={pricingMode === "fixed" ? 12 : 24}>
                  <NumberField
                    name="unit_cost"
                    label={unit === "per_second" ? `上游成本（${sym} / 秒）` : `上游成本（${sym} / ${kind === "image" ? "张" : "次"}）`}
                    decimal
                    min={0}
                    optional={pricingMode === "fixed"}
                    placeholder="不知道可填 0"
                  />
                </Col>
                {pricingMode === "fixed" && (
                  <Col span={12}>
                    <NumberField
                      name="fixed_points"
                      label={unit === "per_second" ? "固定售价（积分 / 秒）" : `固定售价（积分 / ${kind === "image" ? "张" : "次"}）`}
                      decimal
                      min={0.000001}
                      placeholder={kind === "image" ? "例如 10" : "例如 2"}
                    />
                  </Col>
                )}
              </Row>
            )}

            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              title="实时算价预览"
              description={previewText}
            />

            <Collapse
              ghost
              size="small"
              defaultActiveKey={hasAdvancedValues ? ["advanced"] : []}
              items={[
                {
                  key: "advanced",
                  label: "高级设置（阶梯分档 / Token 区间 / 专属倍率，一般不用改）",
                  forceRender: true,
                  children: (
                    <>
                      {!showSpecInMain && (
                        <Form.Item name="spec" label="规格 / 分档" rules={nameRules}>
                          <AutoComplete
                            options={SPEC_OPTIONS[kind]}
                            maxLength={200}
                            placeholder="下拉选择，或输入自定义分档"
                            onSelect={(value: string) => {
                              const preset = SPEC_TOKEN_PRESETS[value];
                              if (preset && unit === "per_1m_tokens") {
                                form.setFieldsValue(preset);
                              }
                            }}
                          />
                        </Form.Item>
                      )}
                      {pricingMode === "markup" && (
                        <NumberField
                          name="markup"
                          label="专属加成倍率（留空继承全局默认）"
                          decimal
                          min={0.000001}
                          optional
                          placeholder={`默认 ${book.settings.default_markup}x`}
                        />
                      )}
                      {unit === "per_1m_tokens" && (
                        <Row gutter={12}>
                          <Col span={12}>
                            <NumberField name="min_tokens" label="输入 Token 下限（含）" min={0} />
                          </Col>
                          <Col span={12}>
                            <NumberField
                              name="max_tokens"
                              label="输入 Token 上限（含）"
                              min={0}
                              optional
                              placeholder="留空表示无上限"
                            />
                          </Col>
                        </Row>
                      )}
                    </>
                  ),
                },
              ]}
            />
          </>
        )}
      </Form>
    </Modal>
  );
}
