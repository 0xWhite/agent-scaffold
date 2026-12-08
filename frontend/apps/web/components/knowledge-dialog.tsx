"use client";

import { api, formatDateTimeFor, getErrorMessage, json, type RagCategory, type RagDocument, type RagDocumentDetail, type RagSearchResult } from "@zomeli/api";
import { ArrowLeft, BookOpen, FileText, FileUp, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "./locale";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Alert, Skeleton } from "./ui/feedback";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Textarea } from "./ui/textarea";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function KnowledgeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (next: boolean) => void }) {
  const { locale, t } = useI18n();
  const [docs, setDocs] = useState<RagDocument[]>([]);
  const [categories, setCategories] = useState<RagCategory[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [showTextForm, setShowTextForm] = useState(false);
  const [title, setTitle] = useState("");
  const [docCategory, setDocCategory] = useState("通用");
  const [content, setContent] = useState("");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<RagSearchResult[] | null>(null);
  const [selected, setSelected] = useState<RagDocumentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState("通用");
  const [editContent, setEditContent] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [list, catList] = await Promise.all([
        api<RagDocument[]>("/rag/documents"),
        api<RagCategory[]>("/rag-categories").catch(() => []),
      ]);
      setDocs(list);
      setCategories(catList);
      if (catList.length > 0 && !catList.some(c => c.name === docCategory)) {
        setDocCategory(catList[0]!.name);
      }
    } catch (cause) {
      setError(getErrorMessage(cause, t("knowledge.loadFailed")));
    } finally {
      setLoading(false);
    }
  }, [docCategory, t]);

  useEffect(() => {
    if (open) {
      setSelected(null);
      setEditing(false);
      void load();
    }
  }, [open, load, locale]);

  const categoryOptions = useMemo(() => {
    if (categories.length > 0) {
      return categories.map(c => ({
        value: c.name,
        label: c.label || (locale === "en" ? (c.name_en || c.name) : c.name),
      }));
    }
    return [{ value: "通用", label: t("knowledge.defaultCategory") }];
  }, [categories, locale, t]);

  function resolveDocCategoryValue(doc: RagDocument): string {
    const raw = doc.category || "通用";
    const matched = categories.find(c => c.name === raw || c.name_en === raw || c.label === raw);
    return matched?.name ?? raw;
  }

  function displayDocCategory(doc: RagDocument): string {
    const raw = doc.category || "通用";
    const matched = categories.find(c => c.name === raw || c.name_en === raw || c.label === raw);
    if (matched) return matched.label || (locale === "en" ? (matched.name_en || matched.name) : matched.name);
    return raw;
  }

  async function openDetail(doc: RagDocument) {
    setDetailLoading(true);
    setError("");
    setEditing(false);
    try {
      const detail = await api<RagDocumentDetail>(`/rag/documents/${doc.id}`);
      setSelected(detail);
      setEditTitle(detail.title);
      setEditCategory(resolveDocCategoryValue(detail));
      setEditContent(detail.content);
    } catch (cause) {
      setError(getErrorMessage(cause, t("knowledge.readFailed")));
    } finally {
      setDetailLoading(false);
    }
  }

  async function saveEdit() {
    if (!selected || !editTitle.trim() || !editContent.trim()) return;
    setSavingEdit(true);
    setError("");
    try {
      const updated = await api<RagDocument>(
        `/rag/documents/${selected.id}`,
        json("PATCH", { title: editTitle.trim(), content: editContent.trim(), category: editCategory }),
      );
      setDocs(prev => prev.map(item => (item.id === updated.id ? updated : item)));
      const refreshed = await api<RagDocumentDetail>(`/rag/documents/${selected.id}`);
      setSelected(refreshed);
      setEditTitle(refreshed.title);
      setEditCategory(resolveDocCategoryValue(refreshed));
      setEditContent(refreshed.content);
      setEditing(false);
    } catch (cause) {
      setError(getErrorMessage(cause, t("knowledge.saveFailed")));
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleUpload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("category", categoryFilter !== "all" ? categoryFilter : (docCategory || "通用"));
      const created = await api<RagDocument>("/rag/documents", { method: "POST", body: form, timeoutMs: 60_000 });
      setDocs(prev => [created, ...prev]);
    } catch (cause) {
      setError(getErrorMessage(cause, t("knowledge.uploadFailed")));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleCreateText() {
    if (!title.trim() || !content.trim()) return;
    setUploading(true);
    setError("");
    try {
      const created = await api<RagDocument>(
        "/rag/documents/text",
        json("POST", { title: title.trim(), content: content.trim(), category: docCategory || "通用" }),
      );
      setDocs(prev => [created, ...prev]);
      setTitle("");
      setContent("");
      setShowTextForm(false);
    } catch (cause) {
      setError(getErrorMessage(cause, t("knowledge.createFailed")));
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(id: string) {
    setError("");
    try {
      await api(`/rag/documents/${id}`, { method: "DELETE" });
      setDocs(prev => prev.filter(item => item.id !== id));
      if (selected?.id === id) {
        setSelected(null);
        setEditing(false);
      }
    } catch (cause) {
      setError(getErrorMessage(cause, t("knowledge.deleteFailed")));
    }
  }

  async function handleSearch() {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setError("");
    try {
      const res = await api<{ query: string; results: RagSearchResult[] }>("/rag/search", json("POST", { query: q, top_k: 5 }));
      setHits(res.results);
    } catch (cause) {
      setError(getErrorMessage(cause, t("knowledge.searchFailed")));
    } finally {
      setSearching(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex w-[min(640px,92vw)] max-h-[84dvh] flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-[0_24px_64px_var(--shadow)]">
        <div className="flex items-start justify-between gap-4 border-b border-line-soft px-6 py-4">
          <div className="min-w-0">
            {selected ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  className="-ml-2 shrink-0 px-2"
                  disabled={savingEdit}
                  onClick={() => { setSelected(null); setEditing(false); }}
                >
                  <ArrowLeft size={16} />
                </Button>
                <div className="min-w-0">
                  <DialogTitle className="truncate text-[16px] font-semibold tracking-tight text-ink">
                    {selected.title}
                  </DialogTitle>
                  <DialogDescription className="mt-0.5 text-xs text-muted">
                    {displayDocCategory(selected)} · {t("knowledge.chunksCount", { count: selected.chunk_count })} · {formatSize(selected.size)} · {selected.embedding_model ? t("knowledge.vectorIndex") : t("knowledge.keywordIndex")}
                    {!selected.editable ? t("knowledge.pdfReadOnly") : ""}
                  </DialogDescription>
                </div>
              </div>
            ) : (
              <>
                <DialogTitle className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-ink">
                  <BookOpen size={18} className="shrink-0 text-muted" />
                  <span>{t("knowledge.title")}</span>
                </DialogTitle>
                <DialogDescription className="mt-1 text-[13px] text-muted">
                  {t("knowledge.desc")}
                </DialogDescription>
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {selected?.editable && !editing && (
              <Button variant="outline" className="shrink-0 whitespace-nowrap" onClick={() => setEditing(true)}>
                <Pencil size={14} /> {t("common.edit")}
              </Button>
            )}
            <DialogClose asChild>
              <Button variant="ghost" className="shrink-0" aria-label={t("common.close")}>
                <X size={16} />
              </Button>
            </DialogClose>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {error && <Alert>{error}</Alert>}

          {detailLoading ? (
            <div className="py-12 text-center text-xs text-muted">{t("knowledge.loadingDetail")}</div>
          ) : selected ? (
            editing ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5 sm:col-span-2">
                    <label className="block text-xs font-medium text-muted">{t("knowledge.docTitleLabel")}</label>
                    <Input value={editTitle} onChange={e => setEditTitle(e.target.value)} maxLength={200} disabled={savingEdit} />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-muted">{t("knowledge.categoryLabel")}</label>
                    <Select value={editCategory} onValueChange={setEditCategory} disabled={savingEdit}>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="z-50">
                        {categoryOptions.map(opt => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-muted">{t("knowledge.docContentLabel")}</label>
                  <Textarea rows={12} value={editContent} onChange={e => setEditContent(e.target.value)} disabled={savingEdit} />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <Button variant="ghost" disabled={savingEdit} onClick={() => { setEditing(false); setEditTitle(selected.title); setEditCategory(resolveDocCategoryValue(selected)); setEditContent(selected.content); }}>
                    {t("common.cancel")}
                  </Button>
                  <Button variant="primary" disabled={savingEdit || !editTitle.trim() || !editContent.trim()} onClick={() => void saveEdit()}>
                    {savingEdit ? t("common.saving") : t("knowledge.saveAndReindex")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {selected.chunks.map(chunk => (
                  <div key={chunk.chunk_index} className="rounded-xl border border-line-soft bg-elevated/35 p-3.5 text-xs">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted">
                      <span>{t("knowledge.chunkLabel", { n: chunk.chunk_index + 1 })}</span>
                      <span>{t("knowledge.approxTokens", { count: chunk.token_estimate })}</span>
                    </div>
                    <p className="whitespace-pre-wrap leading-relaxed text-text">{chunk.content}</p>
                  </div>
                ))}
              </div>
            )
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".txt,.md,.csv,.pdf"
                    className="hidden"
                    onChange={e => void handleUpload(e.target.files?.[0])}
                  />
                  <Button variant="primary" className="shrink-0 whitespace-nowrap" disabled={uploading} onClick={() => fileRef.current?.click()}>
                    <FileUp size={15} /> {uploading ? t("knowledge.indexing") : t("knowledge.uploadDoc")}
                  </Button>
                  <Button variant="outline" className="shrink-0 whitespace-nowrap" disabled={uploading} onClick={() => setShowTextForm(v => !v)}>
                    <Plus size={15} /> {showTextForm ? t("knowledge.collapsePaste") : t("knowledge.pasteText")}
                  </Button>
                </div>
                <span className="text-xs text-muted">{t("knowledge.docCount", { count: docs.length })}</span>
              </div>

              {showTextForm && (
                <div className="space-y-2.5 rounded-xl border border-line bg-elevated/50 p-3.5">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <Input
                      className="sm:col-span-2"
                      placeholder={t("knowledge.titlePlaceholder")}
                      value={title}
                      onChange={e => setTitle(e.target.value)}
                      maxLength={200}
                    />
                    <Select value={docCategory} onValueChange={setDocCategory}>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder={t("knowledge.categoryLabel")} />
                      </SelectTrigger>
                      <SelectContent className="z-50">
                        {categoryOptions.map(opt => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Textarea
                    rows={4}
                    placeholder={t("knowledge.contentPlaceholder")}
                    value={content}
                    onChange={e => setContent(e.target.value)}
                  />
                  <div className="flex justify-end gap-2 pt-1">
                    <Button variant="ghost" onClick={() => setShowTextForm(false)}>{t("common.cancel")}</Button>
                    <Button variant="primary" disabled={uploading || !title.trim() || !content.trim()} onClick={() => void handleCreateText()}>
                      {t("knowledge.saveAndIndex")}
                    </Button>
                  </div>
                </div>
              )}

              {categoryOptions.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter("all")}
                    className={`rounded-full px-2.5 py-1 transition-colors ${categoryFilter === "all" ? "bg-elevated font-medium text-ink" : "text-muted hover:text-ink"}`}
                  >
                    {t("knowledge.allCategories", { count: docs.length })}
                  </button>
                  {categoryOptions.map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setCategoryFilter(opt.value)}
                      className={`rounded-full px-2.5 py-1 transition-colors ${categoryFilter === opt.value ? "bg-elevated font-medium text-ink" : "text-muted hover:text-ink"}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2">
                <Input
                  className="min-w-0 flex-1"
                  placeholder={t("knowledge.searchPlaceholder")}
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") void handleSearch(); }}
                />
                <Button
                  variant="outline"
                  className="shrink-0 whitespace-nowrap px-3.5"
                  disabled={searching || !query.trim()}
                  onClick={() => void handleSearch()}
                >
                  <Search size={14} />
                  <span>{searching ? t("knowledge.searching") : t("knowledge.search")}</span>
                </Button>
              </div>

              {hits !== null && (
                <div className="space-y-2 rounded-xl border border-line bg-elevated/40 p-3.5">
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span>{t("knowledge.hitsHeading", { count: hits.length })}</span>
                    <button type="button" className="cursor-pointer hover:text-ink" onClick={() => setHits(null)}>
                      {t("knowledge.clearHits")}
                    </button>
                  </div>
                  {hits.length === 0 ? (
                    <p className="py-1 text-xs text-muted">{t("knowledge.noHits")}</p>
                  ) : (
                    <div className="space-y-2">
                      {hits.map((hit, idx) => (
                        <div key={`${hit.document_id}-${hit.chunk_index}-${idx}`} className="rounded-lg border border-line-soft bg-surface p-3 text-xs">
                          <div className="mb-1 flex items-center justify-between gap-2 font-medium text-ink">
                            <span className="truncate">
                              {hit.document_title}
                              <span className="ml-1.5 font-normal text-muted">#{hit.chunk_index + 1}</span>
                            </span>
                            <span className="shrink-0 rounded-full bg-elevated px-2 py-0.5 text-[11px] font-normal text-muted">
                              {t("knowledge.matchScore", { pct: (hit.score * 100).toFixed(0) })}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap leading-relaxed text-text">
                            {hit.content.slice(0, 260)}{hit.content.length > 260 ? "…" : ""}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                {loading ? (
                  <div className="space-y-2 py-2" aria-busy="true" aria-label={t("knowledge.loadingList")}>
                    <Skeleton className="h-[66px] w-full rounded-xl" />
                    <Skeleton className="h-[66px] w-full rounded-xl" />
                    <Skeleton className="h-[66px] w-full rounded-xl" />
                  </div>
                ) : docs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line py-10 text-center">
                    <BookOpen size={24} className="mb-2 text-muted opacity-70" />
                    <p className="text-sm font-medium text-ink">{t("knowledge.emptyTitle")}</p>
                    <p className="mt-1 text-xs text-muted">{t("knowledge.emptyDesc")}</p>
                  </div>
                ) : (
                  (() => {
                    const filteredDocs = categoryFilter === "all"
                      ? docs
                      : docs.filter(doc => resolveDocCategoryValue(doc) === categoryFilter);
                    if (filteredDocs.length === 0) {
                      return (
                        <div className="rounded-xl border border-dashed border-line py-8 text-center text-xs text-muted">
                          {t("knowledge.emptyCategory")}
                        </div>
                      );
                    }
                    return filteredDocs.map(doc => (
                      <div
                        key={doc.id}
                        className="group flex items-center justify-between gap-3 rounded-xl border border-line-soft bg-elevated/35 px-3.5 py-3 transition-colors hover:border-line hover:bg-elevated/65"
                      >
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 text-left"
                          onClick={() => void openDetail(doc)}
                        >
                          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-elevated text-muted">
                            <FileText size={16} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-medium text-ink">{doc.title}</span>
                              <span className="shrink-0 rounded-md bg-elevated px-1.5 py-0.5 text-[11px] text-muted">
                                {displayDocCategory(doc)}
                              </span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                              <span>{t("knowledge.chunksCount", { count: doc.chunk_count })}</span>
                              <span>·</span>
                              <span>{formatSize(doc.size)}</span>
                              <span>·</span>
                              <span>{formatDateTimeFor(doc.created_at, locale)}</span>
                              <span>·</span>
                              <span>{doc.embedding_model ? t("knowledge.vectorIndex") : t("knowledge.keywordIndex")}</span>
                            </div>
                          </div>
                        </button>
                        {confirmDeleteId === doc.id ? (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button variant="destructive" className="min-h-8 px-2.5 text-xs" onClick={() => { setConfirmDeleteId(null); void handleDelete(doc.id); }}>
                              {t("sheet.confirmDelete")}
                            </Button>
                            <Button variant="ghost" className="min-h-8 px-2 text-xs" onClick={() => setConfirmDeleteId(null)}>
                              {t("common.cancel")}
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant="ghost"
                            className="shrink-0 opacity-70 transition-opacity group-hover:opacity-100"
                            aria-label={t("knowledge.deleteDocAria", { title: doc.title })}
                            onClick={() => setConfirmDeleteId(doc.id)}
                          >
                            <Trash2 size={15} />
                          </Button>
                        )}
                      </div>
                    ));
                  })()
                )}
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
