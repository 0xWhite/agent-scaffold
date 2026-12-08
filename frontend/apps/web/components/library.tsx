"use client";

import { api, getErrorMessage, json, onUnauthorized, type LibraryArea, type LibraryDetail, type LibraryItem, type LibraryKind, type LibraryPage } from "@zomeli/api";
import { ArrowLeft, Bookmark, Check, Copy, Download, FileText, FolderOpen, ImageIcon, Maximize2, MessageSquare, Plus, Search, Trash2, Upload, Video, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ImageLightbox } from "./image-lightbox";
import { useI18n } from "./locale";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Alert, Empty, Skeleton } from "./ui/feedback";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Textarea } from "./ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";

const KIND_SPECS = [
  { id: "note", labelKey: "library.kindNote" as const, Icon: FileText, accept: ".txt,.md", size: 128_000, formats: "TXT / Markdown · 128 KB" },
  { id: "image", labelKey: "library.kindImage" as const, Icon: ImageIcon, accept: ".png,.jpg,.jpeg,.webp", size: 8_000_000, formats: "JPG / PNG / WebP · 8 MB" },
  { id: "video", labelKey: "library.kindVideo" as const, Icon: Video, accept: ".mp4,.webm", size: 24_000_000, formats: "H.264 MP4 / VP8, VP9 WebM · 24 MB" },
] as const;

const AREA_SPECS = [
  { id: "history", labelKey: "library.areaHistory" as const },
  { id: "materials", labelKey: "library.areaMaterials" as const },
] as const;

const dayFormats = {
  zh: new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" }),
  en: new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric" }),
};
const timeFormats = {
  zh: new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }),
  en: new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: false }),
};

const info = (kind: LibraryKind) => KIND_SPECS.find(option => option.id === kind)!;

function message(cause: unknown) { return getErrorMessage(cause); }
function duration(value: number) { return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`; }

const sharedLibraryPages = new Map<string, LibraryPage>();

function useLibraryPage(area: LibraryArea, kind: LibraryKind, search: string, days: string, refresh: number, scope = "") {
  const url = useMemo(() => {
    const params = new URLSearchParams({ kind, q: search });
    if (days) { const after = new Date(); after.setDate(after.getDate() - (Number(days) - 1)); after.setHours(0, 0, 0, 0); params.set("after", after.toISOString()); }
    return `/library/${area}?${params}`;
  }, [area, kind, search, days]);
  const key = `${scope}:${refresh}:${url}`;
  const [pages, setPages] = useState(() => new Map<string, LibraryPage>(sharedLibraryPages));
  const [cursorState, setCursor] = useState({ key, offset: 0, attempt: 0 });
  const [loaded, setLoaded] = useState<{ key: string; offset: number; attempt: number; page?: LibraryPage; error?: string }>();
  const offset = cursorState.key === key ? cursorState.offset : 0;
  const attempt = cursorState.key === key ? cursorState.attempt : 0;
  const result = loaded?.key === key && loaded.page ? loaded.page : pages.get(key);
  const pending = !loaded || loaded.key !== key || loaded.offset !== offset || loaded.attempt !== attempt;

  useEffect(() => onUnauthorized(() => {
    sharedLibraryPages.clear();
  }), []);

  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      void api<LibraryPage>(`${url}&offset=${offset}`, { signal: request.signal }).then(next => {
        if (request.signal.aborted) return;
        if (!offset) {
          sharedLibraryPages.delete(key);
          sharedLibraryPages.set(key, next);
          if (sharedLibraryPages.size > 12) sharedLibraryPages.delete(sharedLibraryPages.keys().next().value!);
          setPages(new Map(sharedLibraryPages));
        }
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
  const { t } = useI18n();
  return <label className="library-search"><Search size={16} aria-hidden="true" />
    <Input type="search" aria-label={t("library.searchAria")} placeholder={t("library.searchPlaceholder")} maxLength={120} value={value} onChange={event => onChange(event.target.value)} />
  </label>;
}

function SafeLibraryImage({ src, alt, className }: { src?: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="flex h-full min-h-[120px] w-full items-center justify-center bg-elevated text-muted">
        <ImageIcon size={24} aria-hidden="true" />
      </div>
    );
  }
  return <img loading="lazy" decoding="async" src={src} alt={alt} className={className} onError={() => setFailed(true)} />;
}

function Tile({ item }: { item: LibraryItem }) {
  const { locale, t } = useI18n();
  const { Icon, labelKey } = info(item.kind);
  const label = t(labelKey);
  if (item.kind === "note") return <div className="library-tile note-tile">
    <span className="library-file-label"><Icon size={14} aria-hidden="true" /> {label}</span>
    <strong>{item.name}</strong><p>{item.summary || t("library.noBody")}</p>
  </div>;
  return <>
    <div className="library-tile media-tile">
      {item.kind === "video" && !item.poster_url
        ? <video preload="metadata" muted playsInline src={`${item.preview_url}#t=0.001`} aria-hidden="true" />
        : <SafeLibraryImage src={item.poster_url ?? item.preview_url} alt="" />}
      {item.duration !== undefined && <span className="library-duration"><Video size={13} aria-hidden="true" />{duration(item.duration)}</span>}
    </div>
    <span className="library-caption"><span>{item.name}</span><time dateTime={item.created_at}>{timeFormats[locale].format(new Date(item.created_at))}</time></span>
  </>;
}

type LibraryProps = {
  busy: boolean;
  cacheScope?: string;
  onBack: () => void;
  onConversation: (id: string) => Promise<void>;
  onAttach: (item: LibraryItem) => Promise<void>;
};

export function Library({ busy, cacheScope, onBack, onConversation, onAttach }: LibraryProps) {
  const { locale, t } = useI18n();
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
  const listing = useLibraryPage(area, kind, search, days, refresh, cacheScope);
  const scroller = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  const card = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const groups = useMemo(() => {
    const grouped = new Map<string, LibraryItem[]>();
    for (const item of listing.items) {
      const day = dayFormats[locale].format(new Date(item.created_at));
      const items = grouped.get(day);
      if (items) items.push(item);
      else grouped.set(day, [item]);
    }
    return grouped;
  }, [listing.items, locale]);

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
    setSearch(""); setDays(""); setRefresh(count => count + 1); setNotice(t("library.addedNotice", { name: item.name }));
    if (scroller.current) scroller.current.scrollTop = 0;
  }

  async function upload(file?: File) {
    if (!file || uploading) return;
    setNotice(""); setError("");
    if (file.size > info(kind).size) { setError(t("library.fileLimitError", { formats: info(kind).formats })); return; }
    const data = new FormData(); data.set("file", file); setUploading(true);
    try { imported(await api<LibraryItem>(`/library/materials/upload?kind=${kind}`, { method: "POST", body: data })); }
    catch (cause) { setError(message(cause)); }
    finally { setUploading(false); }
  }

  const kindLabel = t(info(kind).labelKey);

  return <section className="library" aria-label={t("library.title")}>
    <div ref={scroller} className="library-scroll" hidden={!!selected}>
      <div className="library-content">
        <header className="library-heading">
          <div className="library-title"><Button tooltip={t("workspace.backToChat")} aria-label={t("workspace.backToChat")} onClick={onBack}><ArrowLeft size={18} /></Button><h1 ref={heading} tabIndex={-1}>{t("library.title")}</h1></div>
          {area === "materials" && <div className="library-actions">
            {kind === "note" && <Button variant="primary" disabled={uploading} onClick={() => setCreate(true)}><Plus size={16} /> {t("library.newNote")}</Button>}
            <Button asChild variant={kind === "note" ? "outline" : "primary"}><label className="library-upload">
              <Upload size={16} aria-hidden="true" /> {uploading ? t("library.uploading") : kind === "note" ? t("library.importNote") : t("library.uploadKind", { kind: kindLabel })}
              <input className="sr-only" type="file" aria-label={kind === "note" ? t("library.importNote") : t("library.uploadKind", { kind: kindLabel })} accept={info(kind).accept} disabled={uploading} onChange={event => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
            </label></Button>
          </div>}
        </header>
        <Tabs value={area} onValueChange={value => { changeFilter(); setArea(value as LibraryArea); }}>
          <TabsList aria-label={t("library.areaTypeAria")} className="library-switch">{AREA_SPECS.map(option => <TabsTrigger key={option.id} value={option.id} disabled={uploading} asChild><Button>{t(option.labelKey)}</Button></TabsTrigger>)}</TabsList>
          <TabsContent value={area}>
            <div className="library-toolbar">
              <ToggleGroup type="single" aria-label={t("library.contentTypeAria")} className="library-types" value={kind} onValueChange={value => { if (value) { changeFilter(); setKind(value as LibraryKind); } }}>
                {KIND_SPECS.map(({ id, labelKey, Icon }) => <ToggleGroupItem key={id} value={id} disabled={uploading} asChild><Button><Icon size={16} aria-hidden="true" />{t(labelKey)}</Button></ToggleGroupItem>)}
              </ToggleGroup>
              <div className="library-filters"><LibrarySearch value={search} onChange={value => { changeFilter(); setSearch(value); }} />
                <Select value={days || "all"} onValueChange={value => { changeFilter(); setDays(value === "all" ? "" : value); }}>
                  <SelectTrigger aria-label={t("library.timeFilterAria")}><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">{t("library.allTime")}</SelectItem>
                    {[7, 30, 90].map(d => <SelectItem key={d} value={String(d)}>{t("library.recentDays", { days: d })}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {error && <Alert className="error">{error}</Alert>}
            {notice && <p className="library-notice" role="status">{notice}</p>}
            {listing.error && <div className="library-empty"><Alert>{listing.error}</Alert><Button variant="outline" onClick={listing.retry}>{t("common.retry")}</Button></div>}
            {listing.loading && !listing.items.length && <div className="library-loading" role="status"><span className="sr-only">{t("common.loading")}</span>{[0, 1, 2].map(i => <Skeleton key={i} />)}</div>}
            {!listing.items.length && !listing.loading && !listing.error && <Empty className="library-empty">
              <FolderOpen size={26} aria-hidden="true" /><p>{search || days ? t("library.emptyFiltered") : area === "history" ? t("library.emptyHistoryKind", { kind: kindLabel }) : t("library.emptyMaterialKind", { kind: kindLabel })}</p>
              {(search || days) && <Button variant="outline" onClick={() => { setSearch(""); setDays(""); }}>{t("library.clearFilters")}</Button>}
            </Empty>}
            {[...groups].map(([day, items]) => <section className="library-day" key={day}>
              <h2>{day}</h2><ul className="library-grid">{items.map(item => <li key={item.id}>
                <Button variant="custom" type="button" className="library-card" aria-label={t("library.viewItemAria", { kind: t(info(item.kind).labelKey), name: item.name })} onClick={event => { savedScroll.current = scroller.current?.scrollTop ?? 0; card.current = event.currentTarget; setSelected(item); }}><Tile item={item} /></Button>
              </li>)}</ul>
            </section>)}
            {listing.next && <Button variant="outline" className="library-more" disabled={listing.pending} onClick={listing.next}>{listing.pending ? t("common.loading") : t("library.loadMore")}</Button>}
          </TabsContent>
        </Tabs>
      </div>
    </div>
    {selected && <ItemDetail key={`${area}:${selected.id}`} item={selected} area={area} busy={busy} onBack={closeDetail} onAttach={onAttach} onConversation={onConversation} onRemoved={() => {
      setRefresh(count => count + 1); setNotice(t("library.removedNotice")); closeDetail();
    }} />}
    {create && <NoteDialog onClose={() => setCreate(false)} onCreated={item => { imported(item); setCreate(false); }} />}
  </section>;
}

function ItemDetail({ item, area, busy, onBack, onConversation, onAttach, onRemoved }: Omit<LibraryProps, "onBack"> & {
  item: LibraryItem; area: LibraryArea; onBack: () => void; onRemoved: () => void;
}) {
  const { locale, t } = useI18n();
  const [detail, setDetail] = useState<LibraryDetail>();
  const [version, setVersion] = useState(item.version);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<Set<number>>(new Set());
  const [remove, setRemove] = useState(false);
  const [copiedNote, setCopiedNote] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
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
  const areaLabel = t(AREA_SPECS.find(option => option.id === area)!.labelKey);
  const kindLabel = t(info(item.kind).labelKey);

  return <div className="library-detail">
    <header className="library-detail-header"><Button onClick={onBack} disabled={pending}><ArrowLeft size={18} /> {t("library.backToList")}</Button><span>{areaLabel} / {kindLabel}</span></header>
    <div className="library-detail-layout">
      <div className={`library-preview preview-${item.kind}`}>
        {item.kind === "note" ? (
          shown ? (
            <article><h2>{shown.name}</h2><div>{shown.body}</div></article>
          ) : (
            <article className="space-y-3" aria-busy="true">
              <Skeleton className="h-7 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-4/5" />
            </article>
          )
        ) : item.kind === "image" ? (
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            className="group relative max-h-full max-w-full cursor-zoom-in overflow-hidden rounded-xl"
            aria-label={t("result.viewLarge")}
          >
            <SafeLibraryImage src={item.preview_url} alt={item.name} />
            <span className="pointer-events-none absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#0e0f12]/70 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100">
              <Maximize2 size={14} aria-hidden="true" />
            </span>
          </button>
        ) : (
          <video controls playsInline preload="metadata" src={item.poster_url ? item.preview_url : `${item.preview_url}#t=0.001`} poster={item.poster_url || undefined} aria-label={item.name} />
        )}
      </div>
      <aside className="library-inspector" aria-label={t("library.detailAria")}>
        <h1 ref={heading} tabIndex={-1}>{detail?.name ?? item.name}</h1>
        <time dateTime={item.created_at}>{dayFormats[locale].format(new Date(item.created_at))} · {timeFormats[locale].format(new Date(item.created_at))}</time>
        {detail?.versions && <div className="library-version">{t("library.versionLabel")}
          <Select disabled={pending} value={String(version)} onValueChange={value => { setActionError(""); setVersion(Number(value)); }}>
            <SelectTrigger aria-label={t("library.noteVersionAria")}><SelectValue /></SelectTrigger>
            <SelectContent>{detail.versions.map(revision => <SelectItem key={revision.version} value={String(revision.version)}>{t("library.versionItem", { v: revision.version, origin: revision.origin === "agent" ? t("workspace.originAgent") : revision.origin === "user" ? t("workspace.originUser") : t("workspace.originRestore") })}</SelectItem>)}</SelectContent>
          </Select>
        </div>}
        {shown?.conversation && <div className="library-metadata"><h2>{t("library.sourceConversation")}</h2><p>{shown.conversation.title}</p></div>}
        {shown?.request && <div className="library-metadata"><h2>{t("library.creativeRequest")}</h2><p>{shown.request}</p></div>}
        {shown?.source && <div className="library-metadata"><h2>{t("library.source")}</h2><p>{shown.source === "history" ? t("library.sourceHistory") : t("library.sourceManual")}</p></div>}
        {shown?.duration !== undefined && <div className="library-metadata"><h2>{t("library.duration")}</h2><p>{duration(shown.duration)}</p></div>}
        {loadError ? <div className="library-detail-status"><Alert className="error">{loadError}</Alert><Button variant="outline" onClick={() => setAttempt(count => count + 1)}>{t("common.retry")}</Button></div> : !shown && <p className="library-detail-status" role="status">{t("common.loading")}</p>}
        {actionError && !remove && <Alert className="error">{actionError}</Alert>}
        {shown && <div className="library-detail-actions">
          {area === "history" ? <>
            <Button variant="primary" disabled={pending || inMaterials} onClick={() => void act(async () => {
              await api(`${path}/save`, json("POST", { version })); setSaved(current => new Set([...current, version ?? 0]));
            })}><Bookmark size={16} /> {inMaterials ? t("library.alreadyInMaterials") : t("library.saveToMaterials")}</Button>
            {shown.conversation && <Button variant="outline" disabled={busy || pending} onClick={() => void act(() => onConversation(shown.conversation!.id))}><MessageSquare size={16} /> {t("library.backToConversation")}</Button>}
          </> : <>
            <Button variant="primary" disabled={busy || pending} onClick={() => void act(() => onAttach(item))}><MessageSquare size={16} /> {t("library.useInChat")}</Button>
            <Button ref={removeOpener} variant="outline" disabled={pending} onClick={() => { setActionError(""); setRemove(true); }}><Trash2 size={16} /> {t("library.removeMaterial")}</Button>
          </>}
          {item.kind === "note" && shown.body && (
            <Button
              variant="outline"
              onClick={() => {
                void navigator.clipboard?.writeText(`${shown.name}\n\n${shown.body}`).then(() => {
                  setCopiedNote(true);
                  window.setTimeout(() => setCopiedNote(false), 1800);
                });
              }}
            >
              {copiedNote ? <Check size={16} className="text-success" /> : <Copy size={16} />}
              {copiedNote ? t("common.copied") : t("common.copy")}
            </Button>
          )}
          {shown.download_url && <Button asChild variant="outline"><a href={shown.download_url}><Download size={16} /> {t("common.download")}</a></Button>}
        </div>}
      </aside>
    </div>
    {lightboxOpen && item.kind === "image" && item.preview_url && (
      <ImageLightbox
        images={[{ id: item.id, src: item.preview_url, label: detail?.name ?? item.name, downloadUrl: shown?.download_url }]}
        index={0}
        onIndexChange={() => {}}
        onClose={() => setLightboxOpen(false)}
      />
    )}
    {remove && <AlertDialog open onOpenChange={open => { if (!open && !pending) setRemove(false); }}>
      <AlertDialogContent className="account-sheet" onCloseAutoFocus={event => { if (removeOpener.current) { event.preventDefault(); removeOpener.current.focus(); } }}>
        <AlertDialogTitle>{t("library.removeMaterial")}</AlertDialogTitle><AlertDialogDescription>{t("library.removeConfirmDesc", { name: item.name })}</AlertDialogDescription>
        {actionError && <Alert className="error">{actionError}</Alert>}
        <div className="flex items-center justify-end gap-2 border-t border-line-soft pt-3"><AlertDialogCancel asChild><Button variant="outline" disabled={pending}>{t("common.cancel")}</Button></AlertDialogCancel>
          <AlertDialogAction asChild><Button variant="destructive" disabled={pending} onClick={event => { event.preventDefault(); void act(async () => { await api(path, { method: "DELETE" }); onRemoved(); }); }}>{pending ? t("library.removing") : t("library.confirmRemove")}</Button></AlertDialogAction></div>
      </AlertDialogContent>
    </AlertDialog>}
  </div>;
}

function NoteDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (item: LibraryItem) => void }) {
  const { t } = useI18n();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim(), body = String(form.get("body") ?? "").trim();
    if (!name || !body) { setError(t("library.fillTitleAndBody")); return; }
    setPending(true); setError("");
    try { onCreated(await api<LibraryItem>("/library/materials/notes", json("POST", { name, body }))); }
    catch (cause) { setError(message(cause)); } finally { setPending(false); }
  }

  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}><DialogContent className="account-sheet library-note-dialog">
    <div className="sheet-heading"><DialogTitle>{t("library.newNote")}</DialogTitle><DialogClose asChild><Button tooltip={t("common.close")} aria-label={t("common.close")} disabled={pending}><X size={18} /></Button></DialogClose></div>
    <DialogDescription className="sr-only">{t("library.newNoteDesc")}</DialogDescription>
    <form onSubmit={create}><Field><FieldLabel htmlFor="library-title">{t("workspace.fieldTitle")}</FieldLabel><Input data-dialog-initial-focus id="library-title" name="name" maxLength={200} disabled={pending} required /></Field>
      <Field><FieldLabel htmlFor="library-body">{t("workspace.fieldBody")}</FieldLabel><Textarea id="library-body" name="body" rows={8} maxLength={32000} disabled={pending} required /></Field>
      {error && <Alert className="error">{error}</Alert>}
      <Button variant="primary" type="submit" disabled={pending}>{pending ? t("common.saving") : t("library.saveNote")}</Button>
    </form>
  </DialogContent></Dialog>;
}

export function MaterialPicker({ onClose, onAttach }: { onClose: (added?: boolean) => void; onAttach: (item: LibraryItem) => Promise<void> }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<LibraryKind>("note");
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const listing = useLibraryPage("materials", kind, search, "", 0);
  const kindLabel = t(info(kind).labelKey);
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}><DialogContent className="account-sheet library-picker">
    <div className="sheet-heading"><DialogTitle>{t("library.pickerTitle")}</DialogTitle><DialogClose asChild><Button tooltip={t("common.close")} aria-label={t("common.close")} disabled={pending}><X size={18} /></Button></DialogClose></div>
    <DialogDescription className="sr-only">{t("library.pickerDesc")}</DialogDescription>
    <ToggleGroup type="single" aria-label={t("library.materialTypeAria")} className="library-types" value={kind} onValueChange={value => { if (value) { setKind(value as LibraryKind); } }}>
      {KIND_SPECS.map(({ id, labelKey, Icon }) => <ToggleGroupItem key={id} value={id} disabled={pending} asChild><Button><Icon size={16} aria-hidden="true" />{t(labelKey)}</Button></ToggleGroupItem>)}
    </ToggleGroup>
    <LibrarySearch value={search} onChange={setSearch} />
    <div className="picker-results">
      {(error || listing.error) && <Alert className="error">{error || listing.error}</Alert>}
      {listing.error && <Button variant="outline" onClick={listing.retry}>{t("common.retry")}</Button>}
      {listing.loading && !listing.items.length && <div role="status"><span className="sr-only">{t("common.loading")}</span><Skeleton /></div>}
      {!listing.items.length && !listing.loading && !listing.error && <Empty className="library-notice">{search ? t("library.pickerEmptyFiltered") : t("library.emptyMaterialKind", { kind: kindLabel })}</Empty>}
      <ul className="library-picker-list">{listing.items.map(item => <li key={item.id}><Button disabled={pending} onClick={async () => {
        setPending(true); setError("");
        try { await onAttach(item); onClose(true); } catch (cause) { setError(message(cause)); } finally { setPending(false); }
      }}>{item.kind === "note"
        ? <FileText size={18} aria-hidden="true" />
        : item.kind === "video" && !item.poster_url
          ? <video preload="metadata" muted playsInline src={`${item.preview_url}#t=0.001`} aria-hidden="true" />
          : <img src={item.poster_url ?? item.preview_url} alt="" loading="lazy" />}<span>{item.name}</span><Plus size={16} aria-hidden="true" /></Button></li>)}</ul>
      {listing.next && <Button variant="outline" disabled={listing.pending || pending} onClick={listing.next}>{listing.pending ? t("common.loading") : t("library.loadMore")}</Button>}
    </div>
  </DialogContent></Dialog>;
}
