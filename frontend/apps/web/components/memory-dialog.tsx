"use client";

import { api, getErrorMessage, json, type UserMemory } from "@zomeli/api";
import { Brain, Plus, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Alert } from "./ui/feedback";
import { Textarea } from "./ui/textarea";

const CATEGORY_LABELS: Record<UserMemory["category"], string> = {
  preference: "偏好习惯",
  profile: "背景身份",
  fact: "事实信息",
  goal: "目标计划",
  other: "其他",
};

const SOURCE_LABELS: Record<UserMemory["source"], string> = {
  manual: "手动添加",
  tool: "Agent 记录",
  auto: "对话自动提炼",
};

export function MemoryDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [items, setItems] = useState<UserMemory[]>([]);
  const [autoExtract, setAutoExtract] = useState(true);
  const [savingSetting, setSavingSetting] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);
  const [filter, setFilter] = useState<string>("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [category, setCategory] = useState<UserMemory["category"]>("preference");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [list, setting] = await Promise.all([
        api<UserMemory[]>("/memories"),
        api<{ auto_extract: boolean }>("/memories/settings").catch(() => ({ auto_extract: true })),
      ]);
      setItems(list);
      setAutoExtract(Boolean(setting.auto_extract));
    } catch (cause) {
      setError(getErrorMessage(cause, "加载记忆列表失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  async function toggleAutoExtract() {
    const next = !autoExtract;
    setSavingSetting(true);
    setError("");
    try {
      const res = await api<{ auto_extract: boolean }>("/memories/settings", json("PATCH", { auto_extract: next }));
      setAutoExtract(Boolean(res.auto_extract));
    } catch (cause) {
      setError(getErrorMessage(cause, "更新自动提炼设置失败"));
    } finally {
      setSavingSetting(false);
    }
  }

  async function addMemory(event: React.FormEvent) {
    event.preventDefault();
    if (!content.trim()) return;
    setSaving(true);
    setError("");
    try {
      await api<UserMemory>("/memories", json("POST", { category, content: content.trim() }));
      setContent("");
      setShowManualForm(false);
      await load();
    } catch (cause) {
      setError(getErrorMessage(cause, "添加记忆失败"));
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(item: UserMemory) {
    setError("");
    try {
      const updated = await api<UserMemory>(`/memories/${item.id}`, json("PATCH", { enabled: !item.enabled }));
      setItems(cur => cur.map(m => m.id === updated.id ? updated : m));
    } catch (cause) {
      setError(getErrorMessage(cause, "更新状态失败"));
    }
  }

  async function removeMemory(id: string) {
    setError("");
    try {
      await api(`/memories/${id}`, { method: "DELETE" });
      setItems(cur => cur.filter(m => m.id !== id));
    } catch (cause) {
      setError(getErrorMessage(cause, "删除记忆失败"));
    }
  }

  const visible = filter === "all" ? items : items.filter(m => m.category === filter);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex w-[min(640px,92vw)] max-h-[84dvh] flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-[0_24px_64px_var(--shadow)]">
        <div className="flex items-start justify-between gap-4 border-b border-line-soft px-6 py-4">
          <div className="min-w-0">
            <DialogTitle className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-ink">
              <Brain size={18} className="shrink-0 text-muted" />
              <span>长期记忆</span>
            </DialogTitle>
            <DialogDescription className="mt-1 text-[13px] text-muted">
              系统会在对话后自动提炼你的长期偏好、背景与关键事实；可随时停用或删除。
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button variant="ghost" className="shrink-0" aria-label="关闭">
              <X size={16} />
            </Button>
          </DialogClose>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {error && <Alert>{error}</Alert>}

          <div className="flex items-center justify-between gap-3 rounded-xl border border-line-soft bg-elevated/35 px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-sm font-medium text-ink">
                <Sparkles size={14} className="text-muted shrink-0" />
                <span>自动从对话提炼记忆</span>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                开启后，每轮对话结束会在后台自动识别并更新你的长期偏好与事实（不额外消耗积分）。
              </p>
            </div>
            <Button
              type="button"
              variant={autoExtract ? "primary" : "outline"}
              disabled={savingSetting}
              onClick={() => void toggleAutoExtract()}
            >
              {autoExtract ? "已开启" : "已关闭"}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilter("all")}
                className={`rounded-full px-2.5 py-1 transition-colors ${filter === "all" ? "bg-elevated font-medium text-ink" : "text-muted hover:text-ink"}`}
              >
                全部 ({items.length})
              </button>
              {(Object.keys(CATEGORY_LABELS) as UserMemory["category"][]).map(cat => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFilter(cat)}
                  className={`rounded-full px-2.5 py-1 transition-colors ${filter === cat ? "bg-elevated font-medium text-ink" : "text-muted hover:text-ink"}`}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
            <Button type="button" variant="outline" onClick={() => setShowManualForm(v => !v)}>
              <Plus size={14} /> {showManualForm ? "收起手动添加" : "手动补充"}
            </Button>
          </div>

          {showManualForm && (
            <form className="space-y-3 rounded-xl border border-line-soft bg-elevated/30 p-3.5" onSubmit={addMemory}>
              <div className="flex flex-wrap items-center gap-1.5">
                {(Object.keys(CATEGORY_LABELS) as UserMemory["category"][]).map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${category === cat ? "border-line-strong bg-primary text-on-primary font-medium" : "border-line bg-surface text-muted hover:text-ink"}`}
                  >
                    {CATEGORY_LABELS[cat]}
                  </button>
                ))}
              </div>
              <div className="flex items-end gap-2">
                <Textarea
                  rows={2}
                  value={content}
                  onChange={e => setContent(e.target.value)}
                  maxLength={500}
                  placeholder="例如：回答尽量简洁分点，优先给出可执行结论…"
                  className="flex-1"
                />
                <Button type="submit" variant="primary" className="shrink-0 whitespace-nowrap" disabled={saving || !content.trim()}>
                  <Plus size={15} /> {saving ? "保存中…" : "记住"}
                </Button>
              </div>
            </form>
          )}

          <div className="space-y-2.5">
            {loading && <div className="py-10 text-center text-xs text-muted">正在加载记忆…</div>}
            {!loading && visible.length === 0 && (
              <div className="rounded-xl border border-dashed border-line py-10 text-center text-xs text-muted">
                暂无长期记忆。正常对话即可由系统自动提炼，也可点击右上角「手动补充」。
              </div>
            )}
            {visible.map(item => (
              <div
                key={item.id}
                className={`flex items-start justify-between gap-3 rounded-xl border border-line-soft bg-elevated/25 p-3.5 ${item.enabled ? "" : "opacity-55"}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex items-center gap-1.5">
                    <span className="rounded-md bg-elevated px-1.5 py-0.5 text-[11px] text-muted">{CATEGORY_LABELS[item.category] ?? item.category}</span>
                    <span className="rounded-md border border-line-soft px-1.5 py-0.5 text-[11px] text-muted">{SOURCE_LABELS[item.source]}</span>
                  </div>
                  <p className="break-words whitespace-pre-wrap text-sm text-ink">{item.content}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button type="button" variant="outline" onClick={() => void toggleEnabled(item)}>
                    {item.enabled ? "已生效" : "已停用"}
                  </Button>
                  <Button type="button" variant="ghost" aria-label="删除记忆" onClick={() => void removeMemory(item.id)}>
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
