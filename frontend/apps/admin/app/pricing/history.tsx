import { api, type PriceChange, type PriceDetail, type PriceEvent, type RateModality } from "@zomeli/api";
import { Alert, Button, Drawer, Empty, Space, Table, Tabs, Tag } from "antd";
import { useEffect, useState } from "react";
import { Catalog, fieldLabels, modalities, modeLabels, SettingsBar, unitLabels } from "./catalog";

const labels = { save: "保存草稿", publish: "发布费率", discard: "放弃草稿" };
export const when = (s: string) => new Date(s).toLocaleString("zh-CN", { hour12: false });

function formatFieldValue(key: string, val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (key === "modality" && typeof val === "string") return modalities[val as RateModality] ?? val;
  if (key === "unit" && typeof val === "string") return unitLabels[val as keyof typeof unitLabels] ?? val;
  if (key === "pricing_mode" && typeof val === "string") return modeLabels[val as keyof typeof modeLabels] ?? val;
  return String(val);
}

function display(value: PriceChange["after"]) {
  if (value === null) return "—";
  if (typeof value === "string") return value;
  return Object.entries(value)
    .filter(([, v]) => v !== null && v !== "0" && v !== 0)
    .map(([k, v]) => `${fieldLabels[k] ?? k}：${formatFieldValue(k, v)}`)
    .join("；");
}

export function PriceHistory({ published }: { published: boolean }) {
  const [page, setPage] = useState(1);
  const [list, setList] = useState<{ items: PriceEvent[]; total: number }>({ items: [], total: 0 });
  const [selected, select] = useState<number | null>(null);
  const [detail, setDetail] = useState<PriceDetail | null>(null);
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    setError("");
    void api<typeof list>(`/admin/pricing/events?published=${published}&offset=${(page - 1) * 20}`, {
      signal: ctl.signal,
    })
      .then(setList)
      .catch((e) => {
        if (!ctl.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [page, published, retry]);

  useEffect(() => {
    if (selected === null) return;
    const ctl = new AbortController();
    setDetail(null);
    setDetailError("");
    void api<PriceDetail>(`/admin/pricing/events/${selected}`, { signal: ctl.signal })
      .then(setDetail)
      .catch((e) => {
        if (!ctl.signal.aborted) setDetailError(e.message);
      });
    return () => ctl.abort();
  }, [selected]);

  return (
    <>
      {error && (
        <Alert
          type="error"
          title={error}
          action={<Button onClick={() => setRetry((v) => v + 1)}>重试</Button>}
        />
      )}
      <Table<PriceEvent>
        size="small"
        rowKey="revision"
        dataSource={list.items}
        loading={loading}
        scroll={{ x: 650 }}
        locale={{ emptyText: published ? "暂无发布记录" : "暂无操作记录" }}
        pagination={{
          current: page,
          pageSize: 20,
          total: list.total,
          onChange: setPage,
          hideOnSinglePage: true,
          showSizeChanger: false,
        }}
        columns={[
          { title: "时间", dataIndex: "created_at", render: when },
          { title: "管理员账号", dataIndex: "actor" },
          { title: "操作", render: (_, e) => <Tag>{labels[e.action]}</Tag> },
          { title: "已发布版本", render: (_, e) => (e.version ? `v${e.version}` : "未发布") },
          { title: "备注", render: (_, e) => e.note || "—" },
          {
            title: "详情",
            render: (_, e) => (
              <Button type="link" onClick={() => select(e.revision)}>
                {published ? "查看版本" : "查看变更"}
              </Button>
            ),
          },
        ]}
      />
      <Drawer
        open={selected !== null}
        onClose={() => select(null)}
        title={published ? "已发布费率快照" : "操作详情"}
        size="large"
        loading={!detail && !detailError}
      >
        {detailError && <Alert type="error" title={detailError} />}
        {detail && (
          <Space orientation="vertical" size="large" style={{ width: "100%" }}>
            <div>
              <strong>{labels[detail.event.action]}</strong> · {detail.event.actor} ·{" "}
              {when(detail.event.created_at)}
              {detail.event.note && <p>{detail.event.note}</p>}
            </div>
            <SettingsBar data={detail.book.settings} />
            <Tabs
              defaultActiveKey={published ? "text" : "changes"}
              items={[
                {
                  key: "changes",
                  label: "变更对比",
                  children: (
                    <Table<PriceChange>
                      size="small"
                      rowKey="key"
                      dataSource={detail.changes.map((c, i) => ({ ...c, key: i }))}
                      locale={{ emptyText: <Empty description="无有效费率差异" /> }}
                      columns={[
                        { title: "对象", dataIndex: "object" },
                        { title: "变更前", dataIndex: "before", render: display },
                        { title: "变更后", dataIndex: "after", render: display },
                      ]}
                    />
                  ),
                },
                ...(Object.keys(modalities) as RateModality[]).map((k) => ({
                  key: k,
                  label: modalities[k],
                  children: <Catalog data={detail} modality={k} />,
                })),
              ]}
            />
          </Space>
        )}
      </Drawer>
    </>
  );
}
