"use client";

import { api, formatDateTime, getErrorMessage, json, type RagDocument, type RagDocumentDetail, type RagSearchResult } from "@zomeli/api";
import { ArrowLeft, BookOpen, FileText, FileUp, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Alert } from "./ui/feedback";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function KnowledgeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (next: boolean) => void }) {
  const [docs, setDocs] = useState<RagDocument[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [showTextForm, setShowTextForm] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<RagSearchResult[] | null>(null);
  const [selected, setSelected] = useState<RagDocumentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await api<RagDocument[]>("/rag/documents");
      setDocs(list);
    } catch (cause) {
      setError(getErrorMessage(cause, "加载知识库失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setSelected(null);
      setEditing(false);
      void load();
    }
  }, [open, load]);

  async function openDetail(doc: RagDocument) {
    setDetailLoading(true);
    setError("");
    setEditing(false);
    try {
      const detail = await api<RagDocumentDetail>(`/rag/documents/${doc.id}`);
      setSelected(detail);
      setEditTitle(detail.title);
      setEditContent(detail.content);
    } catch (cause) {
      setError(getErrorMessage(cause, "读取文档内容失败"));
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
        json("PATCH", { title: editTitle.trim(), content: editContent.trim() }),
      );
      setDocs(prev => prev.map(item => (item.id === updated.id ? updated : item)));
      const refreshed = await api<RagDocumentDetail>(`/rag/documents/${selected.id}`);
      setSelected(refreshed);
      setEditTitle(refreshed.title);
      setEditContent(refreshed.content);
      setEditing(false);
    } catch (cause) {
      setError(getErrorMessage(cause, "保存失败"));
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
      const created = await api<RagDocument>("/rag/documents", { method: "POST", body: form, timeoutMs: 60_000 });
      setDocs(prev => [created, ...prev]);
    } catch (cause) {
      setError(getErrorMessage(cause, "上传失败"));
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
      const created = await api<RagDocument>("/rag/documents/text", json("POST", { title: title.trim(), content: content.trim() }));
      setDocs(prev => [created, ...prev]);
      setTitle("");
      setContent("");
      setShowTextForm(false);
    } catch (cause) {
      setError(getErrorMessage(cause, "创建文档失败"));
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
      setError(getErrorMessage(cause, "删除失败"));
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
      setError(getErrorMessage(cause, "检索失败"));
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
                    {selected.chunk_count} 个片段 · {formatSize(selected.size)} · {selected.embedding_model ? "向量索引" : "关键词索引"}
                    {!selected.editable ? " · PDF 只读" : ""}
                  </DialogDescription>
                </div>
              </div>
            ) : (
              <>
                <DialogTitle className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-ink">
                  <BookOpen size={18} className="shrink-0 text-muted" />
                  <span>我的知识库</span>
                </DialogTitle>
                <DialogDescription className="mt-1 text-[13px] text-muted">
                  上传你的产品手册、品牌资料或长文档（PDF / MD / TXT / CSV），对话时自动检索引用。
                </DialogDescription>
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {selected?.editable && !editing && (
              <Button variant="outline" className="shrink-0 whitespace-nowrap" onClick={() => setEditing(true)}>
                <Pencil size={14} /> 编辑
              </Button>
            )}
            <DialogClose asChild>
              <Button variant="ghost" className="shrink-0" aria-label="关闭">
                <X size={16} />
              </Button>
            </DialogClose>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {error && <Alert>{error}</Alert>}

          {detailLoading ? (
            <div className="py-12 text-center text-xs text-muted">正在加载文档内容…</div>
          ) : selected ? (
            editing ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-muted">文档标题</label>
                  <Input value={editTitle} onChange={e => setEditTitle(e.target.value)} maxLength={200} disabled={savingEdit} />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-muted">正文内容（保存后自动重新切分与建索引）</label>
                  <Textarea rows={12} value={editContent} onChange={e => setEditContent(e.target.value)} disabled={savingEdit} />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <Button variant="ghost" disabled={savingEdit} onClick={() => { setEditing(false); setEditTitle(selected.title); setEditContent(selected.content); }}>
                    取消
                  </Button>
                  <Button variant="primary" disabled={savingEdit || !editTitle.trim() || !editContent.trim()} onClick={() => void saveEdit()}>
                    {savingEdit ? "保存中…" : "保存并重索引"}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {selected.chunks.map(chunk => (
                  <div key={chunk.chunk_index} className="rounded-xl border border-line-soft bg-elevated/35 p-3.5 text-xs">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted">
                      <span>片段 #{chunk.chunk_index + 1}</span>
                      <span>约 {chunk.token_estimate} tokens</span>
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
                    <FileUp size={15} /> {uploading ? "索引中…" : "上传文档"}
                  </Button>
                  <Button variant="outline" className="shrink-0 whitespace-nowrap" disabled={uploading} onClick={() => setShowTextForm(v => !v)}>
                    <Plus size={15} /> {showTextForm ? "收起录入" : "粘贴文本"}
                  </Button>
                </div>
                <span className="text-xs text-muted">共 {docs.length} 份个人文档</span>
              </div>

              {showTextForm && (
                <div className="space-y-2.5 rounded-xl border border-line bg-elevated/50 p-3.5">
                  <Input
                    placeholder="文档标题（例如：2026 品牌视觉与文案规范）"
                    value={title}
                    onChange={e => setTitle(e.target.value)}
                    maxLength={200}
                  />
                  <Textarea
                    rows={4}
                    placeholder="粘贴正文内容，保存后自动切分并建立索引…"
                    value={content}
                    onChange={e => setContent(e.target.value)}
                  />
                  <div className="flex justify-end gap-2 pt-1">
                    <Button variant="ghost" onClick={() => setShowTextForm(false)}>取消</Button>
                    <Button variant="primary" disabled={uploading || !title.trim() || !content.trim()} onClick={() => void handleCreateText()}>
                      保存并索引
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2">
                <Input
                  className="min-w-0 flex-1"
                  placeholder="检索知识库内容，输入关键词或问题…"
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
                  <span>{searching ? "检索中" : "检索"}</span>
                </Button>
              </div>

              {hits !== null && (
                <div className="space-y-2 rounded-xl border border-line bg-elevated/40 p-3.5">
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span>命中片段（{hits.length}）</span>
                    <button type="button" className="cursor-pointer hover:text-ink" onClick={() => setHits(null)}>
                      清空结果
                    </button>
                  </div>
                  {hits.length === 0 ? (
                    <p className="py-1 text-xs text-muted">未检索到相关内容，试试换个关键词。</p>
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
                              匹配 {(hit.score * 100).toFixed(0)}%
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
                  <div className="py-10 text-center text-xs text-muted">正在加载知识库…</div>
                ) : docs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line py-10 text-center">
                    <BookOpen size={24} className="mb-2 text-muted opacity-70" />
                    <p className="text-sm font-medium text-ink">还没有个人知识库文档</p>
                    <p className="mt-1 text-xs text-muted">点击上方「上传文档」或「粘贴文本」，让 Agent 更懂你的业务资料。</p>
                  </div>
                ) : (
                  docs.map(doc => (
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
                          <div className="truncate text-sm font-medium text-ink">{doc.title}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                            <span>{doc.chunk_count} 个片段</span>
                            <span>·</span>
                            <span>{formatSize(doc.size)}</span>
                            <span>·</span>
                            <span>{formatDateTime(doc.created_at)}</span>
                            <span>·</span>
                            <span>{doc.embedding_model ? "向量索引" : "关键词索引"}</span>
                          </div>
                        </div>
                      </button>
                      <Button
                        variant="ghost"
                        className="shrink-0 opacity-70 transition-opacity group-hover:opacity-100"
                        aria-label={`删除 ${doc.title}`}
                        onClick={() => void handleDelete(doc.id)}
                      >
                        <Trash2 size={15} />
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
