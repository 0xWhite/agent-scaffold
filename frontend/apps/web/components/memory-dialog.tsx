"use client";

import { api, getErrorMessage, json, type MemoryCategoryItem, type UserMemory } from "@zomeli/api";
import { Brain, Plus, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "./locale";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Alert, Skeleton } from "./ui/feedback";
import { Textarea } from "./ui/textarea";

const FALLBACK_KEYS = ["preference", "profile", "fact", "goal", "other"] as const;

export function MemoryDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { locale, t } = useI18n();
  const fallbackLabels: Record<string, string> = useMemo(() => ({
    preference: t("memory.catPreference"),
    profile: t("memory.catProfile"),
    fact: t("memory.catFact"),
    goal: t("memory.catGoal"),
    other: t("memory.catOther"),
  }), [t]);
  const sourceLabels: Record<UserMemory["source"], string> = {
    manual: t("memory.srcManual"),
    tool: t("memory.srcTool"),
    auto: t("memory.srcAuto"),
  };

  const [items, setItems] = useState<UserMemory[]>([]);
  const [categories, setCategories] = useState<MemoryCategoryItem[]>([]);
  const [autoExtract, setAutoExtract] = useState(true);
  const [savingSetting, setSavingSetting] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);
  const [filter, setFilter] = useState<string>("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [category, setCategory] = useState<string>("preference");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [list, setting, catList] = await Promise.all([
        api<UserMemory[]>("/memories"),
        api<{ auto_extract: boolean }>("/memories/settings").catch(() => ({ auto_extract: true })),
        api<MemoryCategoryItem[]>("/memory-categories").catch(() => []),
      ]);
      setItems(list);
      setAutoExtract(Boolean(setting.auto_extract));
      setCategories(catList);
      if (catList.length > 0 && !catList.some(c => c.key === category)) {
        setCategory(catList[0]!.key);
      }
    } catch (cause) {
      setError(getErrorMessage(cause, t("memory.loadFailed")));
    } finally {
      setLoading(false);
    }
  }, [category, t]);

  useEffect(() => {
    if (open) void load();
  }, [open, load, locale]);

  const categoryList = useMemo(() => {
    if (categories.length > 0) {
      return categories.map(c => ({
        key: c.key,
        label: c.label || (locale === "en" ? (c.name_en || c.name) : c.name),
      }));
    }
    return FALLBACK_KEYS.map(key => ({ key, label: fallbackLabels[key] ?? key }));
  }, [categories, fallbackLabels, locale]);

  const categoryLabels = useMemo(() => {
    const map: Record<string, string> = { ...fallbackLabels };
    for (const c of categoryList) {
      map[c.key] = c.label;
    }
    return map;
  }, [categoryList, fallbackLabels]);

  async function toggleAutoExtract() {
    const next = !autoExtract;
    setSavingSetting(true);
    setError("");
    try {
      const res = await api<{ auto_extract: boolean }>("/memories/settings", json("PATCH", { auto_extract: next }));
      setAutoExtract(Boolean(res.auto_extract));
    } catch (cause) {
      setError(getErrorMessage(cause, t("memory.updateSettingFailed")));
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
      setError(getErrorMessage(cause, t("memory.addFailed")));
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
      setError(getErrorMessage(cause, t("memory.toggleFailed")));
    }
  }

  async function removeMemory(id: string) {
    setError("");
    try {
      await api(`/memories/${id}`, { method: "DELETE" });
      setItems(cur => cur.filter(m => m.id !== id));
    } catch (cause) {
      setError(getErrorMessage(cause, t("memory.deleteFailed")));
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
              <span>{t("memory.title")}</span>
            </DialogTitle>
            <DialogDescription className="mt-1 text-[13px] text-muted">
              {t("memory.desc")}
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button variant="ghost" className="shrink-0" aria-label={t("common.close")}>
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
                <span>{t("memory.autoExtractTitle")}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {t("memory.autoExtractDesc")}
              </p>
            </div>
            <Button
              type="button"
              variant={autoExtract ? "primary" : "outline"}
              disabled={savingSetting}
              onClick={() => void toggleAutoExtract()}
            >
              {autoExtract ? t("memory.enabled") : t("memory.disabled")}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilter("all")}
                className={`rounded-full px-2.5 py-1 transition-colors ${filter === "all" ? "bg-elevated font-medium text-ink" : "text-muted hover:text-ink"}`}
              >
                {t("memory.allCount", { count: items.length })}
              </button>
              {categoryList.map(cat => (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setFilter(cat.key)}
                  className={`rounded-full px-2.5 py-1 transition-colors ${filter === cat.key ? "bg-elevated font-medium text-ink" : "text-muted hover:text-ink"}`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <Button type="button" variant="outline" onClick={() => setShowManualForm(v => !v)}>
              <Plus size={14} /> {showManualForm ? t("memory.collapseManual") : t("memory.addManual")}
            </Button>
          </div>

          {showManualForm && (
            <form className="space-y-3 rounded-xl border border-line-soft bg-elevated/30 p-3.5" onSubmit={addMemory}>
              <div className="flex flex-wrap items-center gap-1.5">
                {categoryList.map(cat => (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setCategory(cat.key)}
                    className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${category === cat.key ? "border-line-strong bg-primary text-on-primary font-medium" : "border-line bg-surface text-muted hover:text-ink"}`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <div className="flex items-end gap-2">
                <Textarea
                  rows={2}
                  value={content}
                  onChange={e => setContent(e.target.value)}
                  maxLength={500}
                  placeholder={t("memory.inputPlaceholder")}
                  className="flex-1"
                />
                <Button type="submit" variant="primary" className="shrink-0 whitespace-nowrap" disabled={saving || !content.trim()}>
                  <Plus size={15} /> {saving ? t("common.saving") : t("memory.remember")}
                </Button>
              </div>
            </form>
          )}

          <div className="space-y-2.5">
            {loading && (
              <div className="space-y-2.5 py-2" aria-busy="true" aria-label={t("memory.loading")}>
                <Skeleton className="h-[72px] w-full rounded-xl" />
                <Skeleton className="h-[72px] w-full rounded-xl" />
                <Skeleton className="h-[72px] w-full rounded-xl" />
              </div>
            )}
            {!loading && visible.length === 0 && (
              <div className="rounded-xl border border-dashed border-line py-10 text-center text-xs text-muted">
                {t("memory.empty")}
              </div>
            )}
            {visible.map(item => (
              <div
                key={item.id}
                className={`flex flex-col gap-3 rounded-xl border border-line-soft bg-elevated/25 p-3.5 sm:flex-row sm:items-start sm:justify-between ${item.enabled ? "" : "opacity-55"}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex items-center gap-1.5">
                    <span className="rounded-md bg-elevated px-1.5 py-0.5 text-[11px] text-muted">{categoryLabels[item.category] ?? item.category}</span>
                    <span className="rounded-md border border-line-soft px-1.5 py-0.5 text-[11px] text-muted">{sourceLabels[item.source]}</span>
                  </div>
                  <p className="break-words whitespace-pre-wrap text-sm text-ink">{item.content}</p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <Button type="button" variant="outline" onClick={() => void toggleEnabled(item)}>
                    {item.enabled ? t("memory.active") : t("memory.inactive")}
                  </Button>
                  {confirmDeleteId === item.id ? (
                    <>
                      <Button type="button" variant="destructive" className="min-h-8 px-2.5 text-xs" onClick={() => { setConfirmDeleteId(null); void removeMemory(item.id); }}>
                        {t("sheet.confirmDelete")}
                      </Button>
                      <Button type="button" variant="ghost" className="min-h-8 px-2 text-xs" onClick={() => setConfirmDeleteId(null)}>
                        {t("common.cancel")}
                      </Button>
                    </>
                  ) : (
                    <Button type="button" variant="ghost" aria-label={t("memory.deleteAria")} onClick={() => setConfirmDeleteId(item.id)}>
                      <Trash2 size={14} />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
