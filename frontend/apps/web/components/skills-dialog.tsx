"use client";

import { api, getErrorMessage, json, type AgentSkill, type AgentSkillFile, type SkillCategory } from "@zomeli/api";
import { ArrowLeft, Check, Download, FileCode2, FolderArchive, Pencil, Plus, Sparkles, Trash2, Upload, Wand2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "./locale";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Alert, Skeleton } from "./ui/feedback";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Textarea } from "./ui/textarea";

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
  const { t } = useI18n();
  const scopeLabel: Record<AgentSkill["scope"], string> = {
    builtin: t("skills.scopeBuiltin"),
    global: t("skills.scopeGlobal"),
    restricted: t("skills.scopeRestricted"),
    personal: t("skills.scopePersonal"),
  };

  const [skills, setSkills] = useState<AgentSkill[]>([]);
  const [categories, setCategories] = useState<SkillCategory[]>([]);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<Mode>("list");
  const [editing, setEditing] = useState<AgentSkill | "new" | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState(t("skills.defaultCategory"));
  const [description, setDescription] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);

  const [genPrompt, setGenPrompt] = useState("");
  const [generating, setGenerating] = useState(false);

  const [inspectSkill, setInspectSkill] = useState<AgentSkill | null>(null);
  const [inspectFiles, setInspectFiles] = useState<AgentSkillFile[]>([]);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [list, cats] = await Promise.all([
        api<AgentSkill[]>("/skills"),
        api<SkillCategory[]>("/skill-categories").catch(() => []),
      ]);
      setSkills(list);
      setCategories(cats);
      onSkillsLoaded?.(list);
    } catch (cause) {
      setError(getErrorMessage(cause, t("skills.loadFailed")));
    } finally {
      setLoading(false);
    }
  }, [onSkillsLoaded, t]);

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
    setCategory(categories[0]?.name ?? t("skills.defaultCategory"));
    setDescription("");
    setContent("");
    setError("");
    setMode("edit");
  }

  function startEdit(skill: AgentSkill) {
    setEditing(skill);
    setName(skill.name);
    const matchedCat = categories.find(c => c.name === skill.category || c.name_en === skill.category || c.label === skill.category);
    setCategory(matchedCat?.name ?? skill.category);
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
      setError(getErrorMessage(cause, t("skills.importFailed")));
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
      setCategory(draft.category || t("skills.defaultCategory"));
      setDescription(draft.description || "");
      setContent(draft.content);
      setGenPrompt("");
      setMode("edit");
    } catch (cause) {
      setError(getErrorMessage(cause, t("skills.generateFailed")));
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
      setError(getErrorMessage(cause, t("skills.loadFilesFailed")));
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
      const matchedCat = categories.find(c => c.name === category);
      const payload = {
        name: name.trim(),
        category: category.trim() || t("skills.defaultCategory"),
        category_en: matchedCat?.name_en ?? "",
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
      setError(getErrorMessage(cause, t("skills.saveFailed")));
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
      setError(getErrorMessage(cause, t("skills.deleteFailed")));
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
                    {mode === "generate"
                      ? t("skills.titleGenerate")
                      : mode === "files"
                        ? t("skills.titleFiles", { name: inspectSkill?.name ?? "Skill" })
                        : editing === "new"
                          ? t("skills.titleNew")
                          : t("skills.titleEdit")}
                  </DialogTitle>
                  <DialogDescription className="mt-0.5 text-xs text-muted">
                    {mode === "generate"
                      ? t("skills.descGenerate")
                      : mode === "files"
                        ? t("skills.descFiles")
                        : t("skills.descEdit")}
                  </DialogDescription>
                </div>
              </div>
            ) : (
              <>
                <DialogTitle className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-ink">
                  <Sparkles size={18} className="shrink-0 text-muted" />
                  <span>{t("skills.titleMain")}</span>
                </DialogTitle>
                <DialogDescription className="mt-1 text-[13px] text-muted">
                  {t("skills.descMain")}
                </DialogDescription>
              </>
            )}
          </div>
          <DialogClose asChild>
            <Button variant="ghost" className="shrink-0" aria-label={t("common.close")}>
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
                  <Upload size={15} /> {importing ? t("skills.importing") : t("skills.importBtn")}
                </Button>
                <Button variant="outline" onClick={() => { setError(""); setMode("generate"); }}>
                  <Wand2 size={15} /> {t("skills.aiGenerateBtn")}
                </Button>
                <Button variant="ghost" onClick={startCreate}>
                  <Plus size={15} /> {t("skills.manualCreateBtn")}
                </Button>
              </div>

              <div className="space-y-2.5">
                {loading && (
                  <div className="space-y-2.5 py-2" aria-busy="true" aria-label={t("skills.loading")}>
                    <Skeleton className="h-[74px] w-full rounded-xl" />
                    <Skeleton className="h-[74px] w-full rounded-xl" />
                    <Skeleton className="h-[74px] w-full rounded-xl" />
                  </div>
                )}
                {!loading && skills.length === 0 && (
                  <div className="rounded-xl border border-dashed border-line py-10 text-center text-xs text-muted">
                    {t("skills.empty")}
                  </div>
                )}
                {skills.map(skill => {
                  const active = selectedIds.includes(skill.id);
                  const disabledSelect = !active && selectedIds.length >= 5;
                  const fileCount = skill.file_count ?? 0;
                  const confirming = confirmDeleteId === skill.id;
                  return (
                    <div
                      key={skill.id}
                      className={`rounded-xl border p-3.5 transition-colors ${active ? "border-accent/60 bg-accent-soft/40" : "border-line-soft bg-elevated/25 hover:border-line"}`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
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
                                <FolderArchive size={11} /> {t("skills.refFilesBadge", { count: fileCount })}
                              </button>
                            )}
                          </div>
                          {skill.description && <p className="mt-1 text-xs leading-relaxed text-muted">{skill.description}</p>}
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1">
                          <Button
                            type="button"
                            variant={active ? "primary" : "outline"}
                            disabled={disabledSelect || !skill.enabled}
                            onClick={() => onToggleSelect(skill)}
                          >
                            {active ? <><Check size={14} /> {t("skills.selected")}</> : t("skills.enable")}
                          </Button>
                          <a
                            href={`/api/skills/${skill.id}/export`}
                            download
                            title={t("skills.exportTitle")}
                            aria-label={t("skills.exportAria", { name: skill.name })}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-elevated hover:text-ink"
                          >
                            <Download size={14} />
                          </a>
                          {!skill.readonly && (
                            confirming ? (
                              <>
                                <Button type="button" variant="destructive" className="min-h-8 px-2.5 text-xs" onClick={() => { setConfirmDeleteId(null); void removeSkill(skill); }}>
                                  {t("sheet.confirmDelete")}
                                </Button>
                                <Button type="button" variant="ghost" className="min-h-8 px-2 text-xs" onClick={() => setConfirmDeleteId(null)}>
                                  {t("common.cancel")}
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button type="button" variant="ghost" aria-label={t("skills.editAria", { name: skill.name })} onClick={() => startEdit(skill)}>
                                  <Pencil size={14} />
                                </Button>
                                <Button type="button" variant="ghost" aria-label={t("skills.deleteAria", { name: skill.name })} onClick={() => setConfirmDeleteId(skill.id)}>
                                  <Trash2 size={14} />
                                </Button>
                              </>
                            )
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
                <span className="block">{t("skills.generateLabel")}</span>
                <Textarea
                  rows={7}
                  value={genPrompt}
                  onChange={e => setGenPrompt(e.target.value)}
                  maxLength={6000}
                  required
                  placeholder={t("skills.generatePlaceholder")}
                />
              </label>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" disabled={generating} onClick={() => setMode("list")}>{t("common.cancel")}</Button>
                <Button type="submit" variant="primary" disabled={generating || !genPrompt.trim()}>
                  <Wand2 size={15} /> {generating ? t("skills.generating") : t("skills.generateDraftBtn")}
                </Button>
              </div>
            </form>
          )}

          {mode === "edit" && (
            <form className="space-y-3" onSubmit={saveSkill}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs font-medium text-muted">
                  <span className="block">{t("skills.nameLabel")}</span>
                  <Input value={name} onChange={e => setName(e.target.value)} maxLength={80} required placeholder={t("skills.namePlaceholder")} />
                </label>
                <label className="space-y-1.5 text-xs font-medium text-muted">
                  <span className="block">{t("skills.categoryLabel")}</span>
                  {categories.length > 0 ? (
                    <Select value={category} onValueChange={setCategory}>
                      <SelectTrigger className="w-full bg-canvas">
                        <SelectValue placeholder={t("skills.categoryPlaceholder")} />
                      </SelectTrigger>
                      <SelectContent className="z-50">
                        {!categories.some(c => c.name === category) && category && (
                          <SelectItem value={category}>{category}</SelectItem>
                        )}
                        {categories.map(cat => (
                          <SelectItem key={cat.id} value={cat.name}>
                            {cat.label || cat.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input value={category} onChange={e => setCategory(e.target.value)} maxLength={40} placeholder={t("skills.categoryPlaceholder")} />
                  )}
                </label>
              </div>
              <label className="block space-y-1.5 text-xs font-medium text-muted">
                <span className="block">{t("skills.briefLabel")}</span>
                <Input value={description} onChange={e => setDescription(e.target.value)} maxLength={300} placeholder={t("skills.briefPlaceholder")} />
              </label>
              <label className="block space-y-1.5 text-xs font-medium text-muted">
                <span className="block">{t("skills.contentLabel")}</span>
                <Textarea rows={8} value={content} onChange={e => setContent(e.target.value)} maxLength={20000} required placeholder={t("skills.contentPlaceholder")} />
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="ghost" disabled={saving} onClick={() => { setMode("list"); setEditing(null); }}>{t("common.cancel")}</Button>
                <Button type="submit" variant="primary" disabled={saving}>{saving ? t("common.saving") : t("skills.saveSkillBtn")}</Button>
              </div>
            </form>
          )}

          {mode === "files" && inspectSkill && (
            <div className="space-y-3">
              <div className="rounded-xl border border-line-soft bg-elevated/30 p-3.5 text-xs">
                <div className="mb-1.5 flex items-center gap-1.5 font-medium text-ink">
                  <FileCode2 size={14} className="text-muted" /> {t("skills.mainSpecFile")}
                </div>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-text">
                  {inspectSkill.content}
                </pre>
              </div>
              {inspectLoading && <div className="py-6 text-center text-xs text-muted">{t("skills.loadingFiles")}</div>}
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
            <span>{t("skills.selectedCount", { count: selectedIds.length })}</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 hover:text-ink"
              onClick={() => skills.filter(s => selectedIds.includes(s.id)).forEach(onToggleSelect)}
            >
              <X size={13} /> {t("skills.clearSelected")}
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
