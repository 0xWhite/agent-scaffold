"use client";

import { api, getErrorMessage, json, type AiModelSlot, type AgentPrompt } from "@zomeli/api";
import { Alert, Button, Card, Collapse, Flex, Form, Input, Popconfirm, Select, Space, Spin, Tabs, Tag, Typography, message } from "antd";
import { useEffect, useMemo, useState } from "react";
import { ProvidersPanel } from "./ai-providers";
import { SpeedBoardPanel } from "./ai-speed";

export type AiView = "ai-providers" | "ai-models" | "ai-speed" | "ai-prompts";
type ModelCategory = "all" | "text" | "embedding" | "image" | "video";

const MODEL_CATEGORIES: { key: ModelCategory; label: string; description: string; slotKeys?: string[] }[] = [
  { key: "all", label: "全部", description: "按用途选择当前供应商下的模型，新执行自动使用新配置。连接地址与密钥由服务端管理。" },
  { key: "text", label: "文案", description: "用于对话分派、写作、调研整理、Skill 总结生成与长期记忆提炼的文本模型配置。", slotKeys: ["chat", "research", "skill_generate", "memory_extract"] },
  { key: "embedding", label: "知识库向量", description: "用于知识库（RAG）文档切片向量化与语义混合检索；未配置时自动使用关键词混合检索。", slotKeys: ["embedding"] },
  { key: "image", label: "图片", description: "用于普通生图、封面候选生成与封面定向修改的图片模型配置。", slotKeys: ["image"] },
  { key: "video", label: "视频", description: "用于文生视频与图生视频的视频模型配置。", slotKeys: ["video"] },
];
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_./:@+\-]{0,199}$/;
const path = "/admin/ai";

function SlotEditor({ slot, busy, save }: { slot: AiModelSlot; busy: boolean; save: (model: string | null, providerKey?: string | null) => void }) {
  const options = slot.project_model_options ?? [];
  const projectModels = slot.project_models ?? [];
  const hasOptions = options.length > 0 || projectModels.length > 0;
  const [value, setValue] = useState(slot.override ?? "");
  const [providerKey, setProviderKey] = useState<string | null>(slot.selected_provider_key ?? null);
  const [manual, setManual] = useState(!hasOptions);
  const name = value.trim();
  const useDropdown = !manual && hasOptions;
  const selectOptions = useMemo(() => {
    if (options.length > 0) {
      const list = options.map(opt => ({
        value: `${opt.provider_key}::${opt.model_id}`,
        label: `${opt.model_id} · ${opt.provider_name}`,
        model_id: opt.model_id,
        provider_key: opt.provider_key,
      }));
      if (slot.override && !list.some(item => item.model_id === slot.override && item.provider_key === slot.selected_provider_key)) {
        list.unshift({
          value: `${slot.selected_provider_key ?? ""}::${slot.override}`,
          label: slot.override,
          model_id: slot.override,
          provider_key: slot.selected_provider_key ?? "",
        });
      }
      return list;
    }
    const items = [...projectModels];
    if (slot.override && !items.includes(slot.override)) items.unshift(slot.override);
    return items.map(modelId => ({ value: `::${modelId}`, label: modelId, model_id: modelId, provider_key: "" }));
  }, [options, projectModels, slot.override, slot.selected_provider_key]);

  const currentSelectValue = useMemo(() => {
    if (!value) return undefined;
    const exact = selectOptions.find(opt => opt.model_id === value && (!providerKey || opt.provider_key === providerKey));
    return exact?.value ?? selectOptions.find(opt => opt.model_id === value)?.value;
  }, [selectOptions, value, providerKey]);

  const unchanged = name === (slot.override ?? "") && (providerKey ?? null) === (slot.selected_provider_key ?? null);

  return <Card size="small" style={{ minWidth: 0, overflow: "hidden" }} title={slot.label} extra={<Tag color={slot.ready ? "green" : "orange"}>{slot.ready ? "已配置连接" : "未配置连接"}</Tag>}>
    <p style={{ wordBreak: "break-word" }}>
      当前模型：<strong>{slot.effective || (slot.key === "embedding" ? "未配置（关键词检索）" : "未配置")}</strong>
      {slot.selected_provider_name ? `（${slot.selected_provider_name}）` : ""}
      {" · "}
      {slot.override ? "后台指定" : slot.key === "research" ? "跟随对话模型" : "环境默认"}
    </p>
    <Space.Compact block style={{ display: "flex", width: "100%" }}>
      {useDropdown ? (
        <Select
          aria-label={`${slot.label}模型 ID`}
          style={{ flex: 1, minWidth: 0, width: 0 }}
          showSearch
          allowClear
          optionFilterProp="label"
          placeholder="从已加入项目的模型中选择"
          value={currentSelectValue}
          options={selectOptions}
          onChange={next => {
            if (!next) {
              setValue("");
              setProviderKey(null);
              return;
            }
            const matched = selectOptions.find(opt => opt.value === next);
            setValue(matched?.model_id ?? "");
            setProviderKey(matched?.provider_key || null);
          }}
        />
      ) : (
        <Input style={{ flex: 1, minWidth: 0 }} aria-label={`${slot.label}模型 ID`} value={value} maxLength={200} placeholder="输入供应商的模型 ID" onChange={e => setValue(e.target.value)} />
      )}
      <Button type="primary" style={{ flexShrink: 0 }} disabled={busy || !idPattern.test(name) || unchanged} onClick={() => save(name, manual ? null : providerKey)}>保存</Button>
    </Space.Compact>
    <Space size={8} style={{ marginTop: 4 }}>
      <Button type="link" style={{ paddingInline: 0 }} disabled={busy || !slot.override} onClick={() => save(null, null)}>恢复默认</Button>
      {hasOptions && (
        <Button type="link" style={{ paddingInline: 0 }} onClick={() => setManual(m => !m)}>
          {useDropdown ? "手动输入" : "从项目模型选择"}
        </Button>
      )}
    </Space>
  </Card>;
}

function PromptEditor({ prompt, busy, change }: { prompt: AgentPrompt; busy: boolean; change: (action: string, text?: string) => void }) {
  const source = prompt.draft ?? prompt.active;
  const [text, setText] = useState(source);
  const changed = text !== source;
  return <Card title={prompt.label} extra={<Tag color={changed || prompt.draft ? "orange" : "green"}>{changed ? "未保存" : prompt.draft ? "草稿待应用" : "已生效"}</Tag>}>
    <Form layout="vertical"><Form.Item label="系统提示词" htmlFor="prompt-editor"><Input.TextArea id="prompt-editor" value={text} onChange={e => setText(e.target.value)} maxLength={12000} showCount rows={12} /></Form.Item></Form>
    <Space wrap><Button disabled={busy || !changed || !text.trim()} onClick={() => change("save", text)}>保存草稿</Button>
      <Button type="primary" disabled={busy || changed || !prompt.draft} onClick={() => change("apply")}>应用草稿</Button>
      <Popconfirm title="恢复内置提示词并清除草稿？" onConfirm={() => change("reset")}><Button disabled={busy || (!prompt.draft && prompt.active === prompt.baseline)}>恢复内置</Button></Popconfirm></Space>
    <Collapse ghost style={{ marginTop: 12 }} items={[{ key: "active", label: "查看当前生效内容", children: <pre className="ai-prompt-preview">{prompt.active}</pre> }]} />
  </Card>;
}

export function AiManagement({ view }: { view: AiView }) {
  if (view === "ai-providers") return <ProvidersPanel />;
  if (view === "ai-speed") return <SpeedBoardPanel />;
  return <AiManagementInner view={view} />;
}

function AiManagementInner({ view }: { view: Exclude<AiView, "ai-providers" | "ai-speed"> }) {
  const [models, setModels] = useState<AiModelSlot[]>([]);
  const [prompts, setPrompts] = useState<AgentPrompt[]>([]);
  const [selected, select] = useState("chat");
  const [modelTab, setModelTab] = useState<ModelCategory>("all");
  const [generation, refresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, holder] = message.useMessage();
  useEffect(() => {
    const ctl = new AbortController();
    const options = { signal: ctl.signal };
    setLoading(true); setError("");
    async function read() {
      if (view === "ai-prompts") setPrompts(await api<AgentPrompt[]>(`${path}/prompts`, options));
      else setModels(await api<AiModelSlot[]>(`${path}/models`, options));
    }
    void read().catch(e => { if (!ctl.signal.aborted) setError(getErrorMessage(e)); }).finally(() => { if (!ctl.signal.aborted) setLoading(false); });
    return () => ctl.abort();
  }, [view, generation]);
  async function act(send: () => Promise<unknown>, label: string) {
    setBusy(true); setError("");
    try { await send(); toast.success(label); refresh(n => n + 1); }
    catch (e) { setError(getErrorMessage(e)); }
    finally { setBusy(false); }
  }
  const prompt = prompts.find(p => p.key === selected);
  const currentCategory = MODEL_CATEGORIES.find(c => c.key === modelTab) ?? MODEL_CATEGORIES[0];
  const visibleModels = useMemo(
    () => (currentCategory.slotKeys ? models.filter(slot => currentCategory.slotKeys!.includes(slot.key)) : models),
    [models, currentCategory],
  );
  const disabled = loading || busy;
  return <Flex vertical gap={16}>{holder}
    {error && <Alert showIcon type="error" title={error} action={<Button size="small" onClick={() => refresh(n => n + 1)}>重新加载</Button>} />}
    {loading && <Spin />}
    {view === "ai-models" && <>
      <Tabs
        activeKey={modelTab}
        onChange={key => setModelTab(key as ModelCategory)}
        items={MODEL_CATEGORIES.map(category => {
          const count = category.slotKeys
            ? models.filter(slot => category.slotKeys!.includes(slot.key)).length
            : models.length;
          return { key: category.key, label: models.length ? `${category.label} (${count})` : category.label };
        })}
      />
      <Typography.Text type="secondary">{currentCategory.description}</Typography.Text>
      <div className="ai-model-grid">
        {visibleModels.map(slot => (
          <SlotEditor
            key={`${slot.key}:${slot.revision}:${slot.selected_provider_key ?? ""}`}
            slot={slot}
            busy={disabled}
            save={(model, providerKey) => void act(
              () => api(`${path}/models/${slot.key}`, json("PUT", { model, provider_key: providerKey ?? null, revision: slot.revision })),
              "模型配置已更新",
            )}
          />
        ))}
      </div>
    </>}
    {view === "ai-prompts" && <><Typography.Text type="secondary">保存草稿不会影响用户。应用后，新执行使用新提示词；请保留对应任务所需的 JSON 输出格式。</Typography.Text>
      <Select aria-label="选择 Agent Prompt" value={selected} disabled={disabled} onChange={select} options={prompts.map(p => ({ value: p.key, label: p.label }))} />
      {prompt && <PromptEditor key={`${prompt.key}:${prompt.revision}`} prompt={prompt} busy={disabled} change={(action, text) => void act(() => api(`${path}/prompts/${prompt.key}`, json("PUT", { action, text, revision: prompt.revision })), action === "save" ? "草稿已保存，尚未应用" : "提示词已生效")} />}</>}
  </Flex>;
}
