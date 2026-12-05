"use client";

import { api, json, type PackagePlan, type PackageTerms, type UserQuota } from "@zomeli/api";
import { Alert, Button, Form, Input, InputNumber, Modal, Select, Space, Spin, Switch, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useRef, useState } from "react";

const defaultTerms = { active: true, description: "", duration_days: 30 };
const maxPoints = 10_000_000;
const signed = (amount: number) => amount > 0 ? `+${amount}` : String(amount);
const requiredText = { required: true, whitespace: true };
const formatDate = (date: string) => new Date(date).toLocaleString("zh-CN");

export function PackageCatalog() {
  const [plans, setPlans] = useState<PackagePlan[]>([]);
  const [editing, setEditing] = useState<PackagePlan | "new" | null>(null);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const result = await api<PackagePlan[]>("/admin/package-plans", { signal });
      if (!signal?.aborted) setPlans(result);
    } catch (cause) {
      if (!signal?.aborted) setError((cause as Error).message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function open(plan: PackagePlan | "new") { setFormError(""); setEditing(plan); }

  async function save(values: PackageTerms) {
    if (!editing || saving) return;
    setSaving(true); setFormError("");
    try {
      const creating = editing === "new";
      await api(`/admin/package-plans${creating ? "" : `/${editing.id}`}`, json(creating ? "POST" : "PUT", values));
      setEditing(null);
      await load();
    } catch (cause) { setFormError((cause as Error).message); }
    finally { setSaving(false); }
  }

  const columns: ColumnsType<PackagePlan> = [
    { title: "套餐名称", dataIndex: "name", width: 180 },
    { title: "说明", dataIndex: "description", ellipsis: true, render: value => value || "—" },
    { title: "积分", dataIndex: "points", width: 100 },
    { title: "有效期", dataIndex: "duration_days", width: 110, render: days => `${days} 天` },
    { title: "状态", dataIndex: "active", width: 110, render: active => <Tag color={active ? "green" : "default"}>{active ? "已上架" : "已下架"}</Tag> },
    { title: "操作", key: "actions", width: 100, fixed: "right", render: (_, row) => <Button size="small" onClick={() => open(row)}>编辑</Button> },
  ];

  return <>
    <div className="admin-toolbar">
      <Typography.Text type="secondary">套餐修改或下架不影响已开通的用户。</Typography.Text>
      <Button type="primary" onClick={() => open("new")}>新建套餐</Button>
    </div>
    {error && <Alert type="error" showIcon title={error} action={<Button onClick={() => void load()}>重试</Button>} />}
    <Table rowKey="id" columns={columns} dataSource={plans} loading={loading} pagination={{ pageSize: 20, showSizeChanger: false }} scroll={{ x: 735 }} />
    <Modal title={editing === "new" ? "新建套餐" : "编辑套餐"} open={editing !== null} onCancel={() => { if (!saving) setEditing(null); }} footer={null} destroyOnHidden mask={{ closable: !saving }}>
      {editing && <Form method="post" layout="vertical" key={editing === "new" ? "new" : editing.id} initialValues={editing === "new" ? defaultTerms : editing} onFinish={save}>
        <Form.Item name="name" label="套餐名称" rules={[requiredText]}><Input maxLength={80} /></Form.Item>
        <Form.Item name="description" label="套餐说明"><Input.TextArea maxLength={300} rows={2} /></Form.Item>
        <Form.Item name="points" label="套餐积分" rules={[{ required: true, type: "integer", min: 1, max: maxPoints }]}><InputNumber min={1} max={maxPoints} precision={0} /></Form.Item>
        <Form.Item name="duration_days" label="有效天数" rules={[{ required: true, type: "integer", min: 1, max: 3650 }]}><InputNumber min={1} max={3650} precision={0} /></Form.Item>
        <Form.Item name="active" label="上架" valuePropName="checked"><Switch /></Form.Item>
        {formError && <Alert type="error" showIcon title={formError} />}
        <div className="admin-modal-actions"><Button disabled={saving} onClick={() => setEditing(null)}>取消</Button><Button type="primary" htmlType="submit" loading={saving}>保存套餐</Button></div>
      </Form>}
    </Modal>
  </>;
}

type QuotaChange = { note: string } & ({ amount: number } | { plan_id: string });

export function UserQuotaModal({ user, onClose, onChange }: {
  user: { id: string; email: string }; onClose: () => void; onChange: () => void;
}) {
  const [quota, setQuota] = useState<UserQuota | null>(null);
  const [plans, setPlans] = useState<PackagePlan[]>([]);
  const [mode, setMode] = useState<"quota" | "packages">("quota");
  const [error, setError] = useState("");
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<QuotaChange>();
  const previous = useRef<{ key: string; id: string } | null>(null);
  const path = `/admin/users/${user.id}`;
  const current = quota?.grants.find(grant => grant.active);
  const load = useCallback(async (signal?: AbortSignal) => {
    setError("");
    try {
      const [limits, allPlans] = await Promise.all([
        api<UserQuota>(`${path}/quota`, { signal }), api<PackagePlan[]>("/admin/package-plans", { signal }),
      ]);
      if (!signal?.aborted) { setQuota(limits); setPlans(allPlans.filter(plan => plan.active)); }
    } catch (cause) { if (!signal?.aborted) setError((cause as Error).message); }
  }, [path]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function choose(next: typeof mode) {
    setMode(next); form.resetFields(); setFailure(""); setNotice("");
  }

  async function submit(values: QuotaChange) {
    if (saving) return;
    const payload = { ...values, note: values.note.trim() };
    const key = JSON.stringify([mode, payload]);
    const id = previous.current?.key === key ? previous.current.id : crypto.randomUUID().replaceAll("-", "");
    previous.current = { key, id };
    setSaving(true); setFailure(""); setNotice("");
    try {
      await api(`${path}/${mode}`, json("POST", { ...payload, operation_id: id }));
      previous.current = null;
      form.resetFields();
      onChange();
      await load();
      setNotice(mode === "quota" && "amount" in values ? `已调整长期积分 ${signed(values.amount)}` : "套餐已开通");
    } catch (cause) { setFailure((cause as Error).message); }
    finally { setSaving(false); }
  }

  return <Modal title="套餐与额度" open width={620} onCancel={() => { if (!saving) onClose(); }} footer={null} mask={{ closable: !saving }}>
    <Typography.Paragraph strong>{user.email}</Typography.Paragraph>
    {error && <Alert type="error" showIcon title={error} action={<Button onClick={() => void load()}>重试</Button>} />}
    {!quota && !error && <Spin />}
    {quota && <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
      <Alert type="info" title={`长期可用 ${quota.permanent_points} 积分`} description={current
        ? `${current.plan_name} · 套餐可用 ${current.available} / ${current.points} 积分 · ${formatDate(current.expires_at)} 到期`
        : "当前没有生效套餐。"} />
      <Space wrap>
        <Button disabled={saving} type={mode === "quota" ? "primary" : "default"} onClick={() => choose("quota")}>增减长期积分</Button>
        <Button disabled={saving} type={mode === "packages" ? "primary" : "default"} onClick={() => choose("packages")}>开通套餐</Button>
      </Space>
      {failure && <Alert type="error" showIcon title={failure} />}
      {notice && <Alert type="success" showIcon title={notice} />}
      {mode === "packages" && (current || !plans.length) ? <Typography.Paragraph type="secondary">
        {current ? "用户已有生效套餐，到期后才可再次开通。" : "没有已上架的套餐，请先在「套餐管理」上架一个套餐。"}
      </Typography.Paragraph> : <Form method="post" layout="vertical" form={form} onFinish={submit} disabled={saving} preserve={false}>
        {mode === "quota" ? <Form.Item name="amount" label="积分变动" extra="正数增加，负数扣减；不会改动套餐积分。"
          rules={[{ required: true, type: "integer", min: -maxPoints, max: maxPoints }, { validator: (_, value) => value === 0 ? Promise.reject(new Error("变动不能为 0")) : Promise.resolve() }]}>
          <InputNumber min={-maxPoints} max={maxPoints} precision={0} placeholder="例如 50 或 -10" style={{ width: "100%" }} />
        </Form.Item> : <Form.Item name="plan_id" label="选择套餐" rules={[{ required: true }]}>
          <Select options={plans.map(plan => ({ value: plan.id, label: `${plan.name} · ${plan.points} 积分 / ${plan.duration_days} 天` }))} />
        </Form.Item>}
        <Form.Item name="note" label="操作原因" extra="用户可在积分明细看到此原因。" rules={[requiredText]}><Input.TextArea maxLength={300} rows={2} /></Form.Item>
        <div className="admin-modal-actions"><Button type="primary" htmlType="submit" loading={saving}>{mode === "quota" ? "确认调整" : "确认开通"}</Button></div>
      </Form>}
      {quota.grants.length > 0 && <section aria-label="套餐开通记录">
        <Typography.Text strong>套餐开通记录</Typography.Text>
        <Table size="small" rowKey="id" dataSource={quota.grants} pagination={{ pageSize: 5, showSizeChanger: false }} scroll={{ x: 430 }} columns={[
          { title: "套餐", dataIndex: "plan_name" }, { title: "发放积分", dataIndex: "points" },
          { title: "到期时间", dataIndex: "expires_at", render: formatDate },
          { title: "状态", dataIndex: "active", render: active => active ? "生效中" : "已到期" },
        ]} />
      </section>}
    </Space>}
  </Modal>;
}
