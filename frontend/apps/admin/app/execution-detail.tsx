"use client";

import { AuditOutlined, CreditCardOutlined, DownloadOutlined, ReloadOutlined } from "@ant-design/icons";
import { api, ARTIFACT_LABELS, formatDateTime, type AdminExecutionDetail, type Execution } from "@zomeli/api";
import { Alert, Button, Collapse, Descriptions, Drawer, Image, Space, Spin, Tag, Typography } from "antd";
import { useEffect, useState } from "react";

const states: Record<Execution["status"], { label: string; color: string }> = {
  queued: { label: "排队中", color: "default" },
  running: { label: "执行中", color: "blue" },
  waiting_approval: { label: "待人工确认", color: "gold" },
  succeeded: { label: "成功", color: "green" },
  failed: { label: "失败", color: "red" },
  cancelled: { label: "已停止", color: "default" },
  interrupted: { label: "已中断", color: "orange" },
};
const traceStates: Record<string, { label: string; color: string }> = {
  succeeded: { label: "成功", color: "green" },
  fallback: { label: "降级成功", color: "gold" },
  failed: { label: "失败", color: "red" },
};
const targetFields = { title: "标题", body: "正文", angle: "创作角度", image: "封面图片" };
const artifactKinds = ARTIFACT_LABELS;

export function executionSearchTerm(input: string) {
  return Object.entries(states).find(([, state]) => state.label === input)?.[0] ?? input;
}

export function ExecutionStatusTag({ status }: { status: Execution["status"] }) {
  return <Tag color={states[status]?.color}>{states[status]?.label ?? status}</Tag>;
}

function ExecutionContent({ run, onLedger, onTask }: {
  run: AdminExecutionDetail;
  onLedger: (id: string) => void;
  onTask: (id: string) => void;
}) {
  const { target, target_revision, attachments, text } = run.input;
  const parentId = run.parent_id;
  const usage = run.usage_summary;
  const traces = run.traces ?? [];
  return <div className="admin-execution-detail">
    <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[
      { key: "status", label: "状态", children: <ExecutionStatusTag status={run.status} /> },
      { key: "account", label: "用户账号", children: run.user_email },
      { key: "created", label: "创建时间", children: formatDateTime(run.created_at) },
      { key: "updated", label: "更新时间", children: formatDateTime(run.updated_at) },
      { key: "price", label: "预计扣费", children: `${run.price} 积分` },
      { key: "charged", label: "实扣积分", children: <Space wrap size={6}>
        <Typography.Text strong>{run.charged_points === null ? "待结算" : run.charged_points ? `${run.charged_points} 积分` : "未扣费"}</Typography.Text>
        {run.ledger_id !== null && <Button type="link" size="small" icon={<CreditCardOutlined />} onClick={() => onLedger(run.id)}>查看扣费流水</Button>}
      </Space> },
      ...(usage && usage.calls > 0 ? [
        {
          key: "tokens",
          label: "Token 用量",
          children: `${usage.total_tokens.toLocaleString()}（输入 ${usage.prompt_tokens.toLocaleString()} / 输出 ${usage.completion_tokens.toLocaleString()}${usage.cached_tokens ? ` / 缓存 ${usage.cached_tokens.toLocaleString()}` : ""}）`,
        },
        {
          key: "cost",
          label: "调用与估算",
          children: <Space wrap size={6}>
            <span>{usage.calls} 次调用 · {(usage.total_elapsed_ms / 1000).toFixed(2)}s</span>
            {usage.estimated_points !== null && <Tag color="blue">估算 {usage.estimated_points} 积分</Tag>}
            {usage.fallback_count > 0 && <Tag color="gold">自动降级 {usage.fallback_count} 次</Tag>}
          </Space>,
        },
      ] : []),
    ]} />
    {run.error && <Alert type="error" showIcon title="错误信息" description={run.error} />}
    <section aria-label="用户输入">
      <Typography.Title level={5}>用户输入 {text && <Typography.Text copyable={{ text }} />}</Typography.Title>
      <pre className="admin-execution-text">{text || "暂无输入记录"}</pre>
      {attachments.length > 0 && <>
        <Typography.Text strong>本次提交的附件</Typography.Text>
        <ul className="admin-execution-attachments">{attachments.map((attachment, index) => {
          const isImage = Boolean(attachment.mime?.startsWith("image/"));
          const isVideo = Boolean(attachment.mime?.startsWith("video/"));
          const assetUrl = `/api/admin/assets/${encodeURIComponent(attachment.id)}`;
          return <li key={`${attachment.id}-${index}`}>
            <div className="admin-execution-attachment-meta">
              <span>{attachment.name || "附件名称不可用"}</span>
              {attachment.mime && <Typography.Text type="secondary">{attachment.mime}</Typography.Text>}
              <Typography.Text type="secondary" copyable={{ text: attachment.id }}><code>{attachment.id}</code></Typography.Text>
              {attachment.mime && <Button type="link" size="small" icon={<DownloadOutlined />} href={`${assetUrl}?download=true`}>下载</Button>}
            </div>
            {isImage && <div className="admin-execution-attachment-media">
              <Image
                src={`${assetUrl}?thumbnail=true`}
                alt={attachment.name || "附件图片"}
                height={120}
                style={{ objectFit: "contain", borderRadius: 6, background: "#f5f6f8" }}
                preview={{ src: assetUrl }}
              />
            </div>}
            {isVideo && <div className="admin-execution-attachment-media">
              <video
                className="admin-execution-video"
                src={assetUrl}
                poster={`${assetUrl}?thumbnail=true`}
                controls
                playsInline
                preload="metadata"
              />
            </div>}
          </li>;
        })}</ul>
      </>}
    </section>
    <section aria-label="Agent 回复">
      <Typography.Title level={5}>Agent 回复</Typography.Title>
      {run.replies.length ? run.replies.map((reply, index) => <pre className="admin-execution-text" key={index}>{reply}</pre>)
        : <Typography.Text type="secondary">暂无回复</Typography.Text>}
    </section>
    <Collapse items={[
      ...(run.history.length ? [{ key: "history", label: `此前对话（最近 ${run.history.length} 条）`, children: run.history.map(({ role, content }, index) =>
        <div className="admin-execution-message" key={index}>
          <Typography.Text strong>{role === "user" ? "用户" : "Agent"}</Typography.Text>
          <pre className="admin-execution-text">{content}</pre>
        </div>) }] : []),
      ...(target ? [{ key: "target", label: "引用的成果版本", children: <Space orientation="vertical" style={{ width: "100%" }}>
        <Typography.Text copyable={{ text: target.artifact_id }}>成果 {target.artifact_id} · v{target.version}</Typography.Text>
        {target.field && <Typography.Text>选中范围：{targetFields[target.field]}{target.item_id ? ` · ${target.item_id}` : ""}</Typography.Text>}
        {target.excerpt && <pre className="admin-execution-text">{target.excerpt}</pre>}
        {target_revision && <pre className="admin-execution-text">{JSON.stringify(target_revision.data, null, 2)}</pre>}
      </Space> }] : []),
      ...run.artifacts.map((artifact, index) => ({ key: `artifact-${index}`,
        label: `本次产出 · ${artifactKinds[artifact.kind] ?? artifact.kind} · v${artifact.version}`,
        children: <Space orientation="vertical" style={{ width: "100%" }}>
          {(artifact.kind === "image" || artifact.kind === "cover") && artifact.data.images.length > 0 && (
            <Image.PreviewGroup>
              <Space wrap size={8}>
                {artifact.data.images.map(img => (
                  <Image
                    key={img.id}
                    src={`/api/admin/assets/${encodeURIComponent(img.id)}?thumbnail=true`}
                    alt={img.label}
                    height={120}
                    style={{ objectFit: "contain", borderRadius: 6, background: "#f5f6f8" }}
                    preview={{ src: `/api/admin/assets/${encodeURIComponent(img.id)}` }}
                  />
                ))}
              </Space>
            </Image.PreviewGroup>
          )}
          {artifact.kind === "video" && (
            <video
              className="admin-execution-video"
              src={`/api/admin/assets/${encodeURIComponent(artifact.data.video.id)}`}
              poster={`/api/admin/assets/${encodeURIComponent(artifact.data.video.id)}?thumbnail=true`}
              controls
              playsInline
              preload="metadata"
            />
          )}
          <pre className="admin-execution-text">{JSON.stringify(artifact.data, null, 2)}</pre>
        </Space>,
      })),
      ...(traces.length ? [{
        key: "traces",
        label: `模型调用 Trace（${traces.length} 步）`,
        children: <Space orientation="vertical" size={12} style={{ width: "100%" }}>
          {traces.map(trace => {
            const st = traceStates[trace.status] ?? { label: trace.status, color: "default" };
            return <div key={trace.id} style={{ border: "1px solid #f0f0f0", borderRadius: 8, padding: 12 }}>
              <Space wrap size={6} style={{ marginBottom: 6 }}>
                <Typography.Text strong>#{trace.seq} {trace.step}</Typography.Text>
                <Tag>{trace.modality}</Tag>
                <Tag color={st.color}>{st.label}</Tag>
                {trace.provider_key && <Tag color="geekblue">{trace.provider_key}</Tag>}
                {trace.model && <code>{trace.model}</code>}
                <Typography.Text type="secondary">{trace.elapsed_ms} ms</Typography.Text>
                {trace.total_tokens > 0 && (
                  <Typography.Text type="secondary">
                    Token: {trace.total_tokens}（in {trace.prompt_tokens} / out {trace.completion_tokens}{trace.cached_tokens ? ` / cache ${trace.cached_tokens}` : ""}）
                  </Typography.Text>
                )}
                {trace.unit_count > 0 && <Typography.Text type="secondary">数量: {trace.unit_count}</Typography.Text>}
                {trace.estimated_points !== null && <Tag color="blue">估算 {trace.estimated_points} 积分</Tag>}
                {trace.fallback_from && <Tag color="orange">自 {trace.fallback_from} 降级</Tag>}
              </Space>
              {trace.error && <Alert type="error" showIcon title={trace.error} style={{ marginBottom: 8 }} />}
              {(trace.request_preview || trace.response_preview) && (
                <Collapse size="small" items={[
                  ...(trace.request_preview ? [{ key: "req", label: "请求预览", children: <pre className="admin-execution-text">{trace.request_preview}</pre> }] : []),
                  ...(trace.response_preview ? [{ key: "res", label: "响应预览", children: <pre className="admin-execution-text">{trace.response_preview}</pre> }] : []),
                ]} />
              )}
            </div>;
          })}
        </Space>,
      }] : []),
      { key: "references", label: "排查标识", children: <Descriptions size="small" column={1} items={[
        { key: "execution", label: "执行 ID", children: <Typography.Text copyable>{run.id}</Typography.Text> },
        { key: "request", label: "请求 ID", children: <Typography.Text copyable>{run.request_id}</Typography.Text> },
        { key: "user", label: "用户 ID", children: <Typography.Text copyable>{run.user_id}</Typography.Text> },
        { key: "conversation", label: "对话 ID", children: <Typography.Text copyable>{run.conversation_id}</Typography.Text> },
        ...(parentId ? [{ key: "parent", label: "原执行", children: <Button type="link" size="small" icon={<AuditOutlined />}
          onClick={() => onTask(parentId)}>查看原任务</Button> }] : []),
      ]} /> },
    ]} />
  </div>;
}

export function ExecutionDetail({ id, onClose, onLedger, onTask }: {
  id: string;
  onClose: () => void;
  onLedger: (id: string) => void;
  onTask: (id: string) => void;
}) {
  const [result, setResult] = useState<{ run: AdminExecutionDetail } | { error: string }>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api<AdminExecutionDetail>(`/admin/executions/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(run => { if (!controller.signal.aborted) setResult({ run }); })
      .catch((cause: Error) => { if (!controller.signal.aborted) setResult({ error: cause.message }); });
    return () => controller.abort();
  }, [id, revision]);
  return <Drawer title="执行详情" open onClose={onClose} size="min(760px, 100vw)" extra={
    <Button icon={<ReloadOutlined />} disabled={!result} onClick={() => { setResult(undefined); setRevision(value => value + 1); }}>刷新</Button>
  }>
    {!result ? <Spin delay={150} /> : "error" in result ? <Alert type="error" showIcon title={result.error} />
      : <ExecutionContent run={result.run} onLedger={onLedger} onTask={onTask} />}
  </Drawer>;
}
