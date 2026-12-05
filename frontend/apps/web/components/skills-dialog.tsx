"use client";

import { api, getErrorMessage, json, type AgentSkill, type AgentSkillFile } from "@zomeli/api";
import { ArrowLeft, Check, Download, FileCode2, FolderArchive, Pencil, Plus, Sparkles, Trash2, Upload, Wand2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Alert } from "./ui/feedback";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

const scopeLabel: Record<AgentSkill["scope"], string> = {
  builtin: "官方内置",
  global: "平台共享",
  restricted: "专属授权",
  personal: "我的技能",
};

type Mode = "list" | "generate" | "edit" | "files";

export function SkillsDialog({
  open,
  onOpenChange,
  selectedIds,
  onToggleSelect,
  onSkillsLoaded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedIds: string[];
  onToggleSelect: (skill: AgentSkill) => void;
  onSkillsLoaded?: (skills: AgentSkill[]) => void;
}) {
  const [skills, setSkills] = useState<AgentSkill[]>([]);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<Mode>("list");
  const [editing, setEditing] = useState<AgentSkill | "new" | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("通用");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);

  const [genPrompt, setGenPrompt] = useState("");
  const [generating, setGenerating] = useState(false);

  const [inspectSkill, setInspectSkill] = useState<AgentSkill | null>(null);
  const [inspectFiles, setInspectFiles] = useState<AgentSkillFile[]>([]);
  const [inspectLoading, setInspectLoading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await api<AgentSkill[]>("/skills");
      setSkills(list);
      onSkillsLoaded?.(list);
    } catch (cause) {
      setError(getErrorMessage(cause, "加载技能列表失败"));
    } finally {
      setLoading(false);
    }
  }, [onSkillsLoaded]);

  useEffect(() => {
    if (open) {
      setMode("list");
      setEditing(null);
      setInspectSkill(null);
      void load();
    }
  }, [open, load]);

  function startCreate() {
    setEditing("new");
    setName("");
    setCategory("通用");
    setDescription("");
    setContent("");
    setError("");
    setMode("edit");
  }

  function startEdit(skill: AgentSkill) {
    setEditing(skill);
    setName(skill.name);
    setCategory(skill.category);
    setDescription(skill.description);
    setContent(skill.content);
    setError("");
    setMode("edit");
  }

  async function handleImport(file: File | undefined) {
    if (!file) return;
    setImporting(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      await api<AgentSkill>("/skills/import", { method: "POST", body: form, timeoutMs: 60_000 });
      await load();
    } catch (cause) {
      setError(getErrorMessage(cause, "导入技能失败"));
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    if (!genPrompt.trim()) return;
    setGenerating(true);
    setError("");
    try {
      const draft = await api<{ name: string; category: string; description: string; content: string }>(
        "/skills/generate",
        json("POST", { prompt: genPrompt.trim() }),
      );
      setEditing("new");
      setName(draft.name);
      setCategory(draft.category || "通用");
      setDescription(draft.description || "");
      setContent(draft.content);
      setGenPrompt("");
      setMode("edit");
    } catch (cause) {
      setError(getErrorMessage(cause, "AI 生成技能失败"));
    } finally {
      setGenerating(false);
    }
  }

  async function openFiles(skill: AgentSkill) {
    setInspectSkill(skill);
    setInspectFiles([]);
    setInspectLoading(true);
    setError("");
    setMode("files");
    try {
      setInspectFiles(await api<AgentSkillFile[]>(`/skills/${skill.id}/files`));
    } catch (cause) {
      setError(getErrorMessage(cause, "读取技能包文件失败"));
    } finally {
      setInspectLoading(false);
    }
  }

  async function saveSkill(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || !content.trim()) return;
    setSaving(true);
    setError("");
    try {
      const payload = {
        name: name.trim(),
        category: category.trim() || "通用",
        description: description.trim(),
        content: content.trim(),
      };
      if (editing === "new") {
        await api<AgentSkill>("/skills", json("POST", payload));
      } else if (editing) {
        await api<AgentSkill>(`/skills/${editing.id}`, json("PATCH", payload));
      }
      setEditing(null);
      setMode("list");
      await load();
    } catch (cause) {
      setError(getErrorMessage(cause, "保存技能失败"));
    } finally {
      setSaving(false);
    }
  }

  async function removeSkill(skill: AgentSkill) {
    setError("");
    try {
      await api(`/skills/${skill.id}`, { method: "DELETE" });
      if (selectedIds.includes(skill.id)) onToggleSelect(skill);
      await load();
    } catch (cause) {
      setError(getErrorMessage(cause, "删除技能失败"));
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) { setMode("list"); setEditing(null); } onOpenChange(next); }}>
      <DialogContent className="flex w-[min(680px,92vw)] max-h-[84dvh] flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-[0_24px_64px_var(--shadow)]">
        <div className="flex items-start justify-between gap-4 border-b border-line-soft px-6 py-4">
          <div className="min-w-0">
            {mode !== "list" ? (
              <div className="flex items-center gap-2">
                <Button variant="ghost" className="-ml-2 shrink-0 px-2" onClick={() => { setMode("list"); setEditing(null); }}>
                  <ArrowLeft size={16} />
                </Button>
                <div className="min-w-0">
                  <DialogTitle className="truncate text-[16px] font-semibold tracking-tight text-ink">
                    {mode === "generate" ? "AI 一句话生成技能" : mode === "files" ? `${inspectSkill?.name ?? "技能包"} · 文件内容` : editing === "new" ? "确认并保存技能" : "编辑技能"}
                  </DialogTitle>
                  <DialogDescription className="mt-0.5 text-xs text-muted">
                    {mode === "generate"
                      ? "用大白话描述你的要求，或直接粘贴一段方法论/SOP，AI 会自动整理成标准技能。"
                      : mode === "files"
                        ? "Agent 激活技能后，会按需读取这些附属参考文件。"
                        : "可微调名称、分类与规范内容，保存后即可在对话中启用。"}
                  </DialogDescription>
                </div>
              </div>
            ) : (
              <>
                <DialogTitle className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-ink">
                  <Sparkles size={18} className="shrink-0 text-muted" />
                  <span>Skill 技能包</span>
                </DialogTitle>
                <DialogDescription className="mt-1 text-[13px] text-muted">
                  支持导入 `.md` / `.zip` 技能包或用 AI 一句话总结生成；勾选后会作为本轮执行规范注入对话（最多 5 个）。
                </DialogDescription>
              </>
            )}
          </div>
          <DialogClose asChild>
            <Button variant="ghost" className="shrink-0" aria-label="关闭">
              <X size={16} />
            </Button>
          </DialogClose>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {error && <Alert>{error}</Alert>}

          {mode === "list" && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".md,.markdown,.txt,.zip"
                  className="hidden"
                  onChange={e => void handleImport(e.target.files?.[0])}
                />
                <Button variant="primary" disabled={importing} onClick={() => fileInputRef.current?.click()}>
                  <Upload size={15} /> {importing ? "导入中…" : "导入 .md / .zip 技能包"}
                </Button>
                <Button variant="outline" onClick={() => { setError(""); setMode("generate"); }}>
                  <Wand2 size={15} /> AI 总结生成
                </Button>
                <Button variant="ghost" onClick={startCreate}>
                  <Plus size={15} /> 手动新建
                </Button>
              </div>

              <div className="space-y-2.5">
                {loading && <div className="py-12 text-center text-xs text-muted">正在加载技能…</div>}
                {!loading && skills.length === 0 && (
                  <div className="rounded-xl border border-dashed border-line py-10 text-center text-xs text-muted">
                    暂无技能。你可以直接导入 `.md` / `.zip` 技能包，或点击「AI 总结生成」用一句话创建。
                  </div>
                )}
                {skills.map(skill => {
                  const active = selectedIds.includes(skill.id);
                  const disabledSelect = !active && selectedIds.length >= 5;
                  const fileCount = skill.file_count ?? 0;
                  return (
                    <div
                      key={skill.id}
                      className={`rounded-xl border p-3.5 transition-colors ${active ? "border-line-strong bg-elevated/60" : "border-line-soft bg-elevated/25 hover:border-line"}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium text-ink">{skill.name}</span>
                            <span className="rounded-md bg-elevated px-1.5 py-0.5 text-[11px] text-muted">{skill.category}</span>
                            <span className="rounded-md border border-line-soft px-1.5 py-0.5 text-[11px] text-muted">{scopeLabel[skill.scope]}</span>
                            {fileCount > 0 && (
                              <button
                                type="button"
                                onClick={() => void openFiles(skill)}
                                className="inline-flex items-center gap-1 rounded-md border border-line-soft bg-surface px-1.5 py-0.5 text-[11px] text-muted hover:text-ink"
                              >
                                <FolderArchive size={11} /> 含 {fileCount} 个参考文件
                              </button>
                            )}
                          </div>
                          {skill.description && <p className="mt-1 text-xs leading-relaxed text-muted">{skill.description}</p>}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant={active ? "primary" : "outline"}
                            disabled={disabledSelect || !skill.enabled}
                            onClick={() => onToggleSelect(skill)}
                          >
                            {active ? <><Check size={14} /> 已启用</> : "启用"}
                          </Button>
                          <a
                            href={`/api/skills/${skill.id}/export`}
                            download
                            title="导出技能包"
                            aria-label={`导出 ${skill.name}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-elevated hover:text-ink"
                          >
                            <Download size={14} />
                          </a>
                          {!skill.readonly && (
                            <>
                              <Button type="button" variant="ghost" aria-label={`编辑 ${skill.name}`} onClick={() => startEdit(skill)}>
                                <Pencil size={14} />
                              </Button>
                              <Button type="button" variant="ghost" aria-label={`删除 ${skill.name}`} onClick={() => void removeSkill(skill)}>
                                <Trash2 size={14} />
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {mode === "generate" && (
            <form className="space-y-3" onSubmit={handleGenerate}>
              <label className="block space-y-1.5 text-xs font-medium text-muted">
                <span className="block">描述你想沉淀的方法、习惯或粘贴一段参考文档</span>
                <Textarea
                  rows={7}
                  value={genPrompt}
                  onChange={e => setGenPrompt(e.target.value)}
                  maxLength={6000}
                  required
                  placeholder="例如：每次帮我写项目周报时，先列 3 条核心进展，再列风险与需要协调的事项，最后给下周计划，语气简洁不废话…"
                />
              </label>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" disabled={generating} onClick={() => setMode("list")}>取消</Button>
                <Button type="submit" variant="primary" disabled={generating || !genPrompt.trim()}>
                  <Wand2 size={15} /> {generating ? "正在总结生成…" : "生成技能草稿"}
                </Button>
              </div>
            </form>
          )}

          {mode === "edit" && (
            <form className="space-y-3" onSubmit={saveSkill}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs font-medium text-muted">
                  <span className="block">技能名称</span>
                  <Input value={name} onChange={e => setName(e.target.value)} maxLength={80} required placeholder="例如：结构化周报规范" />
                </label>
                <label className="space-y-1.5 text-xs font-medium text-muted">
                  <span className="block">分类</span>
                  <Input value={category} onChange={e => setCategory(e.target.value)} maxLength={40} placeholder="例如：通用 / 分析 / 写作" />
                </label>
              </div>
              <label className="block space-y-1.5 text-xs font-medium text-muted">
                <span className="block">一句话简介</span>
                <Input value={description} onChange={e => setDescription(e.target.value)} maxLength={300} placeholder="简述该技能适用的任务场景" />
              </label>
              <label className="block space-y-1.5 text-xs font-medium text-muted">
                <span className="block">技能指令（Markdown）</span>
                <Textarea rows={8} value={content} onChange={e => setContent(e.target.value)} maxLength={20000} required placeholder="写清执行步骤、约束条件或输出格式要求…" />
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="ghost" disabled={saving} onClick={() => { setMode("list"); setEditing(null); }}>取消</Button>
                <Button type="submit" variant="primary" disabled={saving}>{saving ? "保存中…" : "保存技能"}</Button>
              </div>
            </form>
          )}

          {mode === "files" && inspectSkill && (
            <div className="space-y-3">
              <div className="rounded-xl border border-line-soft bg-elevated/30 p-3.5 text-xs">
                <div className="mb-1.5 flex items-center gap-1.5 font-medium text-ink">
                  <FileCode2 size={14} className="text-muted" /> SKILL.md（主规范）
                </div>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-text">
                  {inspectSkill.content}
                </pre>
              </div>
              {inspectLoading && <div className="py-6 text-center text-xs text-muted">正在加载附属文件…</div>}
              {!inspectLoading && inspectFiles.map(file => (
                <div key={file.id} className="rounded-xl border border-line-soft bg-elevated/20 p-3.5 text-xs">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted">
                    <span className="font-mono text-ink">{file.path}</span>
                    <span>{file.size} B</span>
                  </div>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-text">
                    {file.content}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>

        {selectedIds.length > 0 && mode === "list" && (
          <div className="flex items-center justify-between border-t border-line-soft px-6 py-3 text-xs text-muted">
            <span>当前已启用 {selectedIds.length} / 5 个技能</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 hover:text-ink"
              onClick={() => skills.filter(s => selectedIds.includes(s.id)).forEach(onToggleSelect)}
            >
              <X size={13} /> 清空选择
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
