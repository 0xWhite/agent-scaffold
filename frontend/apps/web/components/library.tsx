"use client";

import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "./ui/alert-dialog";
import { Alert, Empty, Skeleton } from "./ui/feedback";
import { Field, FieldLabel } from "./ui/field";
import { api, getErrorMessage, json, type LibraryArea, type LibraryDetail, type LibraryItem, type LibraryKind, type LibraryPage } from "@zomeli/api";
import { ArrowLeft, Bookmark, Download, FileText, FolderOpen, ImageIcon, MessageSquare, Plus, Search, Trash2, Upload, Video, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Textarea } from "./ui/textarea";

const kinds = [
  { id: "note", label: "笔记", Icon: FileText, accept: ".txt,.md", size: 128_000, formats: "TXT / Markdown · 128 KB" },
  { id: "image", label: "图片", Icon: ImageIcon, accept: ".png,.jpg,.jpeg,.webp", size: 8_000_000, formats: "JPG / PNG / WebP · 8 MB" },
  { id: "video", label: "视频", Icon: Video, accept: ".mp4,.webm", size: 24_000_000, formats: "H.264 MP4 / VP8、VP9 WebM · 24 MB" },
] as const;
const areas = [{ id: "history", label: "资产库" }, { id: "materials", label: "素材库" }] as const;
const dayFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });
const info = (kind: LibraryKind) => kinds.find(option => option.id === kind)!;

function message(cause: unknown) { return getErrorMessage(cause); }
function duration(value: number) { return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`; }

function useLibraryPage(area: LibraryArea, kind: LibraryKind, search: string, days: string, refresh: number) {
  const url = useMemo(() => {
    const params = new URLSearchParams({ kind, q: search });
    if (days) { const after = new Date(); after.setDate(after.getDate() - (Number(days) - 1)); after.setHours(0, 0, 0, 0); params.set("after", after.toISOString()); }
    return `/library/${area}?${params}`;
  }, [area, kind, search, days]);
  const key = `${refresh}:${url}`;
  // Keep first pages (including empty results) local to this library/picker instance.
  const [pages, setPages] = useState(() => new Map<string, LibraryPage>());
  const [cursorState, setCursor] = useState({ key, offset: 0, attempt: 0 });
  const [loaded, setLoaded] = useState<{ key: string; offset: number; attempt: number; page?: LibraryPage; error?: string }>();
  const offset = cursorState.key === key ? cursorState.offset : 0;
  const attempt = cursorState.key === key ? cursorState.attempt : 0;
  const result = loaded?.key === key && loaded.page ? loaded.page : pages.get(key);
  const pending = !loaded || loaded.key !== key || loaded.offset !== offset || loaded.attempt !== attempt;

  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      void api<LibraryPage>(`${url}&offset=${offset}`, { signal: request.signal }).then(next => {
        if (request.signal.aborted) return;
        if (!offset) setPages(previous => {
          const cache = new Map(previous);
          cache.delete(key); cache.set(key, next);
          if (cache.size > 12) cache.delete(cache.keys().next().value!);
          return cache;
        });
        setLoaded(previous => ({
          key,
          offset,
          attempt,
          page: offset && previous?.key === key && previous.page
            ? { ...next, items: [...new Map([...previous.page.items, ...next.items].map(item => [item.id, item])).values()] }
            : next,
        }));
      }).catch(cause => {
        if (!request.signal.aborted) {
          setLoaded(previous => ({
            key,
            offset,
            attempt,
            error: message(cause),
            page: previous?.key === key ? previous.page : undefined,
          }));
        }
      });
    }, search && !offset ? 180 : 0);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [key, url, offset, attempt, search]);

  return {
    items: result?.items ?? [], loading: pending && !result, pending,
    error: !pending ? loaded?.error : undefined,
    next: result?.next_offset != null ? () => setCursor({ key, offset: result.next_offset!, attempt: 0 }) : null,
    retry: () => setCursor({ key, offset, attempt: attempt + 1 }),
  };
}

function LibrarySearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <label className="library-search"><Search size={16} aria-hidden="true" />
    <Input type="search" aria-label="搜索资料" placeholder="搜索标题或文件名" maxLength={120} value={value} onChange={event => onChange(event.target.value)} />
  </label>;
}

function Tile({ item }: { item: LibraryItem }) {
  const { Icon, label } = info(item.kind);
  if (item.kind === "note") return <div className="library-tile note-tile">
    <span className="library-file-label"><Icon size={14} aria-hidden="true" /> {label}</span>
    <strong>{item.name}</strong><p>{item.summary || "暂无正文"}</p>
  </div>;
  return <>
    <div className="library-tile media-tile">
      {item.kind === "video" && !item.poster_url
        ? <video preload="metadata" muted playsInline src={`${item.preview_url}#t=0.001`} aria-hidden="true" />
        : <img loading="lazy" decoding="async" src={item.poster_url ?? item.preview_url} alt="" />}
      {item.duration !== undefined && <span className="library-duration"><Video size={13} aria-hidden="true" />{duration(item.duration)}</span>}
    </div>
    <span className="library-caption"><span>{item.name}</span><time dateTime={item.created_at}>{timeFormat.format(new Date(item.created_at))}</time></span>
  </>;
}

type LibraryProps = {
  busy: boolean;
  onBack: () => void;
  onConversation: (id: string) => Promise<void>;
  onAttach: (item: LibraryItem) => Promise<void>;
};

export function Library({ busy, onBack, onConversation, onAttach }: LibraryProps) {
  const [area, setArea] = useState<LibraryArea>("history");
  const [kind, setKind] = useState<LibraryKind>("note");
  const [search, setSearch] = useState("");
  const [days, setDays] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<LibraryItem>();
  const [create, setCreate] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const listing = useLibraryPage(area, kind, search, days, refresh);
  const scroller = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  const card = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const groups = useMemo(() => {
    const grouped = new Map<string, LibraryItem[]>();
    for (const item of listing.items) {
      const day = dayFormat.format(new Date(item.created_at));
      const items = grouped.get(day);
      if (items) items.push(item);
      else grouped.set(day, [item]);
    }
    return grouped;
  }, [listing.items]);

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  function changeFilter() { setNotice(""); setError(""); if (scroller.current) scroller.current.scrollTop = 0; }
  function closeDetail() {
    setSelected(undefined);
    requestAnimationFrame(() => {
      if (scroller.current) scroller.current.scrollTop = savedScroll.current;
      if (card.current?.isConnected) card.current.focus({ preventScroll: true });
    });
  }
  function imported(item: LibraryItem) {
    setSearch(""); setDays(""); setRefresh(count => count + 1); setNotice(`已添加「${item.name}」`);
    if (scroller.current) scroller.current.scrollTop = 0;
  }

  async function upload(file?: File) {
    if (!file || uploading) return;
    setNotice(""); setError("");
    if (file.size > info(kind).size) { setError(`文件大小超过限制（${info(kind).formats}）`); return; }
    const data = new FormData(); data.set("file", file); setUploading(true);
    try { imported(await api<LibraryItem>(`/library/materials/upload?kind=${kind}`, { method: "POST", body: data })); }
    catch (cause) { setError(message(cause)); }
    finally { setUploading(false); }
  }

  return <section className="library" aria-label="资料库">
    <div ref={scroller} className="library-scroll" hidden={!!selected}>
      <div className="library-content">
        <header className="library-heading">
          <div className="library-title"><Button tooltip="返回对话" aria-label="返回对话" onClick={onBack}><ArrowLeft size={18} /></Button><h1 ref={heading} tabIndex={-1}>资料库</h1></div>
          {area === "materials" && <div className="library-actions">
            {kind === "note" && <Button variant="primary" disabled={uploading} onClick={() => setCreate(true)}><Plus size={16} /> 新建笔记</Button>}
            <Button asChild variant={kind === "note" ? "outline" : "primary"}><label className="library-upload">
              <Upload size={16} aria-hidden="true" /> {uploading ? "正在上传…" : kind === "note" ? "导入笔记" : `上传${info(kind).label}`}
              <input className="sr-only" type="file" aria-label={kind === "note" ? "导入笔记" : `上传${info(kind).label}`} accept={info(kind).accept} disabled={uploading} onChange={event => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
            </label></Button>
          </div>}
        </header>
        <Tabs value={area} onValueChange={value => { changeFilter(); setArea(value as LibraryArea); }}>
          <TabsList aria-label="库类型" className="library-switch">{areas.map(option => <TabsTrigger key={option.id} value={option.id} disabled={uploading} asChild><Button>{option.label}</Button></TabsTrigger>)}</TabsList>
          <TabsContent value={area}>
            <div className="library-toolbar">
              <ToggleGroup type="single" aria-label="内容类型" className="library-types" value={kind} onValueChange={value => { if (value) { changeFilter(); setKind(value as LibraryKind); } }}>
                {kinds.map(({ id, label, Icon }) => <ToggleGroupItem key={id} value={id} disabled={uploading} asChild><Button><Icon size={16} aria-hidden="true" />{label}</Button></ToggleGroupItem>)}
              </ToggleGroup>
              <div className="library-filters"><LibrarySearch value={search} onChange={value => { changeFilter(); setSearch(value); }} />
                <Select value={days || "all"} onValueChange={value => { changeFilter(); setDays(value === "all" ? "" : value); }}>
                  <SelectTrigger aria-label="时间筛选"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">全部时间</SelectItem>
                    {[7, 30, 90].map(days => <SelectItem key={days} value={String(days)}>最近 {days} 天</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {error && <Alert className="error">{error}</Alert>}
            {notice && <p className="library-notice" role="status">{notice}</p>}
            {listing.error && <div className="library-empty"><Alert>{listing.error}</Alert><Button variant="outline" onClick={listing.retry}>重试</Button></div>}
            {listing.loading && !listing.items.length && <div className="library-loading" role="status"><span className="sr-only">正在加载…</span>{[0, 1, 2].map(i => <Skeleton key={i} />)}</div>}
            {!listing.items.length && !listing.loading && !listing.error && <Empty className="library-empty">
              <FolderOpen size={26} aria-hidden="true" /><p>{search || days ? "未找到符合条件的资料" : area === "history" ? kind === "video" ? "暂无生成视频" : `暂无生成${info(kind).label}` : `暂无${info(kind).label}素材`}</p>
              {(search || days) && <Button variant="outline" onClick={() => { setSearch(""); setDays(""); }}>清除筛选</Button>}
            </Empty>}
            {[...groups].map(([day, items]) => <section className="library-day" key={day}>
              <h2>{day}</h2><ul className="library-grid">{items.map(item => <li key={item.id}>
                <Button variant="custom" type="button" className="library-card" aria-label={`查看${info(item.kind).label}：${item.name}`} onClick={event => { savedScroll.current = scroller.current?.scrollTop ?? 0; card.current = event.currentTarget; setSelected(item); }}><Tile item={item} /></Button>
              </li>)}</ul>
            </section>)}
            {listing.next && <Button variant="outline" className="library-more" disabled={listing.pending} onClick={listing.next}>{listing.pending ? "正在加载…" : "加载更多"}</Button>}
          </TabsContent>
        </Tabs>
      </div>
    </div>
    {selected && <ItemDetail key={`${area}:${selected.id}`} item={selected} area={area} busy={busy} onBack={closeDetail} onAttach={onAttach} onConversation={onConversation} onRemoved={() => {
      setRefresh(count => count + 1); setNotice("已移除素材"); closeDetail();
    }} />}
    {create && <NoteDialog onClose={() => setCreate(false)} onCreated={item => { imported(item); setCreate(false); }} />}
  </section>;
}

function ItemDetail({ item, area, busy, onBack, onConversation, onAttach, onRemoved }: Omit<LibraryProps, "onBack"> & {
  item: LibraryItem; area: LibraryArea; onBack: () => void; onRemoved: () => void;
}) {
  const [detail, setDetail] = useState<LibraryDetail>();
  const [version, setVersion] = useState(item.version);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<Set<number>>(new Set());
  const [remove, setRemove] = useState(false);
  const removeOpener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const path = area === "history" ? `/library/history/${item.kind}/${item.id}` : `/library/materials/${item.id}`;

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const request = new AbortController(); setLoadError("");
    void api<LibraryDetail>(`${path}${version ? `?version=${version}` : ""}`, { signal: request.signal }).then(next => {
      if (!request.signal.aborted) setDetail(next);
    }).catch(cause => { if (!request.signal.aborted) setLoadError(message(cause)); });
    return () => request.abort();
  }, [path, version, attempt]);

  async function act(action: () => Promise<void>) {
    setPending(true); setActionError("");
    try { await action(); } catch (cause) { setActionError(message(cause)); }
    finally { setPending(false); }
  }

  const shown = detail && detail.version === version ? detail : undefined;
  const inMaterials = shown?.saved || saved.has(version ?? 0);
  return <div className="library-detail">
    <header className="library-detail-header"><Button onClick={onBack} disabled={pending}><ArrowLeft size={18} /> 返回列表</Button><span>{areas.find(option => option.id === area)?.label} / {info(item.kind).label}</span></header>
    <div className="library-detail-layout">
      <div className={`library-preview preview-${item.kind}`}>
        {item.kind === "note" ? (shown && <article><h2>{shown.name}</h2><div>{shown.body}</div></article>) : item.kind === "image" ? <img src={item.preview_url} alt={item.name} /> : <video controls playsInline preload="metadata" src={item.poster_url ? item.preview_url : `${item.preview_url}#t=0.001`} poster={item.poster_url || undefined} aria-label={item.name} />}
      </div>
      <aside className="library-inspector" aria-label="资料详情">
        <h1 ref={heading} tabIndex={-1}>{detail?.name ?? item.name}</h1>
        <time dateTime={item.created_at}>{dayFormat.format(new Date(item.created_at))} · {timeFormat.format(new Date(item.created_at))}</time>
        {detail?.versions && <div className="library-version">版本
          <Select disabled={pending} value={String(version)} onValueChange={value => { setActionError(""); setVersion(Number(value)); }}>
            <SelectTrigger aria-label="笔记版本"><SelectValue /></SelectTrigger>
            <SelectContent>{detail.versions.map(revision => <SelectItem key={revision.version} value={String(revision.version)}>版本 {revision.version} · {revision.origin === "agent" ? "Agent" : revision.origin === "user" ? "手动编辑" : "恢复"}</SelectItem>)}</SelectContent>
          </Select>
        </div>}
        {shown?.conversation && <div className="library-metadata"><h2>来源对话</h2><p>{shown.conversation.title}</p></div>}
        {shown?.request && <div className="library-metadata"><h2>创作要求</h2><p>{shown.request}</p></div>}
        {shown?.source && <div className="library-metadata"><h2>来源</h2><p>{shown.source === "history" ? "从资产库保存" : "手动添加"}</p></div>}
        {shown?.duration !== undefined && <div className="library-metadata"><h2>时长</h2><p>{duration(shown.duration)}</p></div>}
        {loadError ? <div className="library-detail-status"><Alert className="error">{loadError}</Alert><Button variant="outline" onClick={() => setAttempt(count => count + 1)}>重试</Button></div> : !shown && <p className="library-detail-status" role="status">正在加载…</p>}
        {actionError && !remove && <Alert className="error">{actionError}</Alert>}
        {shown && <div className="library-detail-actions">
          {area === "history" ? <>
            <Button variant="primary" disabled={pending || inMaterials} onClick={() => void act(async () => {
              await api(`${path}/save`, json("POST", { version })); setSaved(current => new Set([...current, version ?? 0]));
            })}><Bookmark size={16} /> {inMaterials ? "已在素材库" : "添加到素材库"}</Button>
            {shown.conversation && <Button variant="outline" disabled={busy || pending} onClick={() => void act(() => onConversation(shown.conversation!.id))}><MessageSquare size={16} /> 返回原对话</Button>}
          </> : <>
            <Button variant="primary" disabled={busy || pending} onClick={() => void act(() => onAttach(item))}><MessageSquare size={16} /> 用于对话</Button>
            <Button ref={removeOpener} variant="outline" disabled={pending} onClick={() => { setActionError(""); setRemove(true); }}><Trash2 size={16} /> 移除素材</Button>
          </>}
          {shown.download_url && <Button asChild variant="outline"><a href={shown.download_url}><Download size={16} /> 下载</a></Button>}
        </div>}
      </aside>
    </div>
    {remove && <AlertDialog open onOpenChange={open => { if (!open && !pending) setRemove(false); }}>
      <AlertDialogContent className="account-sheet" onCloseAutoFocus={event => { if (removeOpener.current) { event.preventDefault(); removeOpener.current.focus(); } }}>
        <AlertDialogTitle>移除素材</AlertDialogTitle><AlertDialogDescription>从素材库移除「{item.name}」？原资产和已发送的对话附件会保留。</AlertDialogDescription>
        {actionError && <Alert className="error">{actionError}</Alert>}
        <div className="library-actions"><AlertDialogCancel asChild><Button variant="outline" disabled={pending}>取消</Button></AlertDialogCancel>
          <AlertDialogAction asChild><Button variant="destructive" disabled={pending} onClick={event => { event.preventDefault(); void act(async () => { await api(path, { method: "DELETE" }); onRemoved(); }); }}>{pending ? "正在移除…" : "确认移除"}</Button></AlertDialogAction></div>
      </AlertDialogContent>
    </AlertDialog>}
  </div>;
}

function NoteDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (item: LibraryItem) => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim(), body = String(form.get("body") ?? "").trim();
    if (!name || !body) { setError("请填写标题和正文"); return; }
    setPending(true); setError("");
    try { onCreated(await api<LibraryItem>("/library/materials/notes", json("POST", { name, body }))); }
    catch (cause) { setError(message(cause)); } finally { setPending(false); }
  }

  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}><DialogContent className="account-sheet library-note-dialog">
    <div className="sheet-heading"><DialogTitle>新建笔记</DialogTitle><DialogClose asChild><Button tooltip="关闭" aria-label="关闭" disabled={pending}><X size={18} /></Button></DialogClose></div>
    <DialogDescription className="sr-only">新建笔记素材</DialogDescription>
    <form onSubmit={create}><Field><FieldLabel htmlFor="library-title">标题</FieldLabel><Input data-dialog-initial-focus id="library-title" name="name" maxLength={200} disabled={pending} required /></Field>
      <Field><FieldLabel htmlFor="library-body">正文</FieldLabel><Textarea id="library-body" name="body" rows={8} maxLength={32000} disabled={pending} required /></Field>
      {error && <Alert className="error">{error}</Alert>}
      <Button variant="primary" type="submit" disabled={pending}>{pending ? "正在保存…" : "保存笔记"}</Button>
    </form>
  </DialogContent></Dialog>;
}

export function MaterialPicker({ onClose, onAttach }: { onClose: (added?: boolean) => void; onAttach: (item: LibraryItem) => Promise<void> }) {
  const [kind, setKind] = useState<LibraryKind>("note");
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const listing = useLibraryPage("materials", kind, search, "", 0);
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}><DialogContent className="account-sheet library-picker">
    <div className="sheet-heading"><DialogTitle>从素材库选择</DialogTitle><DialogClose asChild><Button tooltip="关闭" aria-label="关闭" disabled={pending}><X size={18} /></Button></DialogClose></div>
    <DialogDescription className="sr-only">选择笔记、图片或视频加入当前对话</DialogDescription>
    <ToggleGroup type="single" aria-label="素材类型" className="library-types" value={kind} onValueChange={value => { if (value) { setKind(value as LibraryKind); } }}>
            {kinds.map(({ id, label, Icon }) => <ToggleGroupItem key={id} value={id} disabled={pending} asChild><Button><Icon size={16} aria-hidden="true" />{label}</Button></ToggleGroupItem>)}
          </ToggleGroup>
    <LibrarySearch value={search} onChange={setSearch} />
    <div className="picker-results">
      {(error || listing.error) && <Alert className="error">{error || listing.error}</Alert>}
      {listing.error && <Button variant="outline" onClick={listing.retry}>重试</Button>}
      {listing.loading && !listing.items.length && <div role="status"><span className="sr-only">正在加载…</span><Skeleton /></div>}
      {!listing.items.length && !listing.loading && !listing.error && <Empty className="library-notice">{search ? "未找到符合条件的素材" : `暂无${info(kind).label}素材`}</Empty>}
      <ul className="library-picker-list">{listing.items.map(item => <li key={item.id}><Button disabled={pending} onClick={async () => {
        setPending(true); setError("");
        try { await onAttach(item); onClose(true); } catch (cause) { setError(message(cause)); } finally { setPending(false); }
      }}>{item.kind === "note"
        ? <FileText size={18} aria-hidden="true" />
        : item.kind === "video" && !item.poster_url
          ? <video preload="metadata" muted playsInline src={`${item.preview_url}#t=0.001`} aria-hidden="true" />
          : <img src={item.poster_url ?? item.preview_url} alt="" loading="lazy" />}<span>{item.name}</span><Plus size={16} aria-hidden="true" /></Button></li>)}</ul>
      {listing.next && <Button variant="outline" disabled={listing.pending || pending} onClick={listing.next}>{listing.pending ? "正在加载…" : "加载更多"}</Button>}
    </div>
  </DialogContent></Dialog>;
}
