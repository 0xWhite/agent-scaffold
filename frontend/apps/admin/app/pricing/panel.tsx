"use client";

import { api, json, type AiModelSlot, type PriceBook, type PriceState, type RateModality } from "@zomeli/api";
import { Alert, Button, Card, Input, Modal, Popconfirm, Space, Spin, Tabs, Tag, message } from "antd";
import { useEffect, useState } from "react";
import { Catalog, modalities, SettingsBar } from "./catalog";
import { RateEditor, type Editor } from "./editor";
import { PriceHistory, when } from "./history";

const path = "/admin/pricing";

const hints: Record<RateModality, string> = {
  text: "支持 CNY / USD 原生录入，按单次输入 Token 数分档；可选择成本加成或固定积分。",
  image: "按模型与分辨率/画质配置单张成本与积分售价，支持固定积分或按成本自动换算。",
  video: "支持按秒、按百万 Token 或按次计价，区分分辨率与文生/图生规格，自由选择币种。",
  embedding: "知识库向量化按输入百万 Token 计费，用于核算 RAG 建库与检索成本。",
  tool: "外部数据源检索（如 search_notes）或付费工具调用，按次配置成本与积分。",
};

export function PricingPanel() {
  const [data, setData] = useState<PriceState | null>(null);
  const [models, setModels] = useState<AiModelSlot[]>([]);
  const [editor, edit] = useState<Editor | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [generation, refresh] = useState(0);
  const [publish, setPublish] = useState(false);
  const [note, setNote] = useState("");
  const [toast, holder] = message.useMessage();

  useEffect(() => {
    const ctl = new AbortController();
    setBusy(true);
    setError("");
    void api<PriceState>(path, { signal: ctl.signal })
      .then(setData)
      .catch((e) => {
        if (!ctl.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!ctl.signal.aborted) setBusy(false);
      });
    void api<AiModelSlot[]>("/admin/ai/models", { signal: ctl.signal })
      .then(setModels)
      .catch(() => {});
    return () => ctl.abort();
  }, [generation]);

  async function act(action: "draft" | "publish" | "discard", book?: PriceBook) {
    if (!data || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await api<PriceState>(
        `${path}/${action}`,
        json(action === "draft" ? "PUT" : "POST", {
          revision: data.revision,
          ...(book && { book }),
          ...(action === "publish" && { note: note.trim() }),
        }),
      );
      setData(next);
      edit(null);
      setPublish(false);
      setNote("");
      toast.success(
        action === "draft"
          ? "草稿已保存，尚未发布"
          : action === "publish"
            ? `费率卡 v${next.version} 已发布`
            : "草稿已放弃",
      );
    } catch (e) {
      const msg = (e as Error).message;
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
      {holder}
      {error && (
        <Alert
          showIcon
          type="error"
          title={error}
          action={
            <Button
              disabled={busy}
              onClick={() => {
                edit(null);
                setPublish(false);
                refresh((n) => n + 1);
              }}
            >
              刷新费率卡
            </Button>
          }
        />
      )}
      {!data ? (
        !error && <Spin />
      ) : (
        <Card
          title={
            <Space wrap>
              统一费率卡
              <Tag color={data.version ? "green" : "default"}>
                {data.version ? `已发布 v${data.version}` : "尚未发布"}
              </Tag>
              {data.draft && <Tag color="gold">正在查看草稿</Tag>}
            </Space>
          }
        >
          <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
            <SettingsBar data={data.book.settings} />
            <Space wrap>
              <Button disabled={busy} onClick={() => edit({ kind: "settings", index: 0 })}>
                编辑全局参数
              </Button>
              {data.draft && (
                <>
                  <Button type="primary" disabled={busy} onClick={() => setPublish(true)}>
                    发布费率
                  </Button>
                  <Popconfirm title="放弃所有未发布的费率修改？" onConfirm={() => act("discard")}>
                    <Button disabled={busy}>放弃草稿</Button>
                  </Popconfirm>
                </>
              )}
              {data.published && <span>上次发布：{when(data.published.created_at)}</span>}
            </Space>
            <Alert
              showIcon
              type="info"
              title="统一维护各能力上游成本与积分报价，用于执行成本核算与后续按量计费"
              description="修改先保存为草稿，发布后形成只读版本并实时用于执行链路积分估算。当前对话执行仍按固定积分结算。"
            />
            <Tabs
              items={[
                ...(Object.keys(modalities) as RateModality[]).map((kind) => ({
                  key: kind,
                  label: modalities[kind],
                  children: (
                    <>
                      <p>{hints[kind]}</p>
                      <Catalog
                        data={data}
                        modality={kind}
                        busy={busy}
                        edit={(index) => edit({ kind, index })}
                        remove={(index) => {
                          const book = structuredClone(data.book);
                          book.rates.splice(index, 1);
                          void act("draft", book);
                        }}
                      />
                    </>
                  ),
                })),
                {
                  key: "history",
                  label: "发布历史",
                  children: <PriceHistory key={`history-${data.revision}`} published />,
                },
                {
                  key: "audit",
                  label: "操作审计",
                  children: <PriceHistory key={`audit-${data.revision}`} published={false} />,
                },
              ]}
            />
          </Space>
          {editor && (
            <RateEditor
              editor={editor}
              book={data.book}
              models={models}
              busy={busy}
              close={() => edit(null)}
              save={(book) => void act("draft", book)}
            />
          )}
          <Modal
            open={publish}
            title="发布费率卡"
            okText="确认发布"
            cancelText="取消"
            okButtonProps={{ disabled: !note.trim() }}
            confirmLoading={busy}
            onCancel={() => {
              if (!busy) setPublish(false);
            }}
            onOk={() => act("publish")}
          >
            <p>将当前草稿保存为只读版本 v{data.version + 1}。不会修改用户余额或历史流水。</p>
            <Input.TextArea
              aria-label="发布备注"
              placeholder="说明本次调价原因（必填）"
              rows={3}
              maxLength={300}
              showCount
              style={{ marginBottom: 24 }}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Modal>
        </Card>
      )}
    </Space>
  );
}
