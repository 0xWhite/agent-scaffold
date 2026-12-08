"use client";

import { api, json, type Artifact, type NoteQuote, type Revision, type Source, type Target } from "@zomeli/api";
import { Check, ChevronLeft, Copy, Download, GitCompareArrows, History, Layers, Maximize2, PanelRightClose, Pencil, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ImageLightbox, type LightboxImage } from "./image-lightbox";
import { useI18n } from "./locale";
import { GeneratedVideo } from "./result-card";
import { Button } from "./ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible";
import { Alert } from "./ui/feedback";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Textarea } from "./ui/textarea";

function computeLineDiff(before: string, after: string): { kind: "same" | "del" | "add"; text: string }[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: { kind: "same" | "del" | "add"; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i] });
      i++;
    } else {
      out.push({ kind: "add", text: b[j] });
      j++;
    }
  }
  while (i < m) out.push({ kind: "del", text: a[i++] });
  while (j < n) out.push({ kind: "add", text: b[j++] });
  return out;
}

function NoteQuotes({ quotes, sources, inline = false }: { quotes: NoteQuote[]; sources: Source[]; inline?: boolean }) {
  return <ul className="note-quotes">{quotes.map(({ source_id, quote }) => {
    const source = sources.find(item => item.id === source_id);
    if (!source) return null;
    return <li key={JSON.stringify([source_id, quote])}>
      <span>“{quote}”</span>{" "}
      <a href={inline ? `#source-${source.id}` : source.url} target={inline ? undefined : "_blank"} rel={inline ? undefined : "noreferrer"}>{source.title}</a>
    </li>;
  })}</ul>;
}

type WorkspaceProps = {
  artifacts: Artifact[]; current: Artifact; historical: boolean; target?: Target;
  onArtifact: (id: string, focusTab?: boolean) => void;
  onTarget: (target: Target, label: string, options?: { text?: string; stayInWorkspace?: boolean }) => void;
  onClose: () => void; onUpdated: (artifact: Artifact) => void;
};

function WorkspaceImage({ src, alt }: { src: string; alt: string }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  if (failed) {
    return (
      <div className="grid aspect-[3/4] w-full place-items-center rounded-t-[7px] bg-elevated p-4 text-center text-xs text-muted">
        {t("workspace.imageLoadFailed")}
      </div>
    );
  }
  return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

export function Workspace(props: WorkspaceProps) {
  const { t } = useI18n();
  const { artifacts, current, onArtifact, onClose } = props;
  const artifactLabels: Record<Artifact["kind"], string> = {
    draft: t("workspace.kindDraft"),
    cover: t("workspace.kindCover"),
    research: t("workspace.kindResearch"),
    image: t("workspace.kindImage"),
    video: t("workspace.kindVideo"),
  };
  const counts = { draft: 0, cover: 0, research: 0, image: 0, video: 0 };
  const tabs = artifacts.map(item => ({
    id: item.id,
    label: `${artifactLabels[item.kind]} ${++counts[item.kind]}`,
    version: item.version,
    title: item.data.title,
  }));
  const currentLabel = tabs.find(item => item.id === current.id)?.label ?? artifactLabels[current.kind];
  return <Tabs asChild value={current.id} onValueChange={id => onArtifact(id, true)}><aside className="workspace" aria-label={t("workspace.title")}>
    <header className="workspace-header">
      <strong><Layers size={17} aria-hidden="true" /> {t("workspace.title")}</strong>
      <Button className="workspace-back" onClick={onClose}><ChevronLeft size={17} /> {t("workspace.backToChat")}</Button>
      <Button className="workspace-close" aria-label={t("workspace.collapse")} tooltip={t("workspace.collapse")} onClick={onClose}><PanelRightClose size={18} /></Button>
    </header>
    <TabsList className="flex shrink-0 gap-2 overflow-x-auto border-b border-line bg-rail/70 px-3.5 py-2.5" aria-label={t("workspace.selectArtifact")}>
      {tabs.map(item => (
        <TabsTrigger key={item.id} value={item.id} asChild>
          <button
            type="button"
            className="group flex min-w-[128px] max-w-[200px] shrink-0 flex-col gap-0.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-left transition-[border-color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:border-line-strong active:scale-[0.98] data-[state=active]:border-accent data-[state=active]:bg-accent-soft"
          >
            <span className="flex w-full items-center justify-between gap-2 text-[11px] font-semibold text-ink">
              <span className="truncate">{item.label}</span>
              <span className="shrink-0 font-mono text-[10px] font-medium text-muted group-data-[state=active]:text-accent-ink">V{item.version}</span>
            </span>
            <span className="w-full truncate text-[11px] text-muted">{item.title}</span>
          </button>
        </TabsTrigger>
      ))}
    </TabsList>
    <ArtifactPanel key={`${current.id}:${current.version}`} {...props} currentLabel={currentLabel} artifactLabels={artifactLabels} />
  </aside></Tabs>;
}

function ArtifactPanel({
  current,
  currentLabel,
  artifactLabels,
  historical,
  target,
  onArtifact,
  onTarget,
  onUpdated,
}: WorkspaceProps & { currentLabel: string; artifactLabels: Record<Artifact["kind"], string> }) {
  const { t } = useI18n();
  const originLabels: Record<Revision["origin"], string> = {
    agent: t("workspace.originAgent"),
    user: t("workspace.originUser"),
    restore: t("workspace.originRestore"),
  };
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(current.data.title);
  const [body, setBody] = useState(current.kind === "draft" ? current.data.body : "");
  const [versions, setVersions] = useState<Revision[] | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [selectedExcerpt, setSelectedExcerpt] = useState("");
  const [lightbox, setLightbox] = useState<{ images: LightboxImage[]; index: number } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const activeTarget = !historical && target?.artifact_id === current.id && target.version === current.version ? target : undefined;
  const heading = current.data.title;
  const selectedImage = current.kind === "cover" && activeTarget?.field === "image"
    ? current.data.images.find(image => image.id === activeTarget.item_id)
    : undefined;

  async function action(change: () => Promise<void>) {
    setBusy(true); setError("");
    try { await change(); } catch (cause) { setError((cause as Error).message); } finally { setBusy(false); }
  }

  function targetField(field: Target["field"], label: string, options?: { itemId?: string; text?: string; excerpt?: string; stayInWorkspace?: boolean }) {
    onTarget({ artifact_id: current.id, version: current.version, field, item_id: options?.itemId, excerpt: options?.excerpt }, label, options);
  }

  return <TabsContent value={current.id} className="workspace-content">
      <div className="artifact-meta"><span>{artifactLabels[current.kind]} · <span>{t("workspace.version", { v: current.version })}</span></span>
        {historical && <Button variant="outline" onClick={() => onArtifact(current.id)}>{t("workspace.viewCurrentVersion")}</Button>}
      </div>
      <h2 id="workspace-title" tabIndex={-1}>{heading}</h2>
      {current.kind === "draft" && (editing ? <form className="artifact-editor" onSubmit={(event) => {
        event.preventDefault();
        void action(async () => {
          onUpdated(await api<Artifact>(`/artifacts/${current.id}`, json("PATCH", { title, body, version: current.version })));
          setEditing(false);
        });
      }}>
        <Field><FieldLabel htmlFor="workspace-edit-title">{t("workspace.fieldTitle")}</FieldLabel><Input id="workspace-edit-title" required value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></Field>
        <Field><FieldLabel htmlFor="workspace-body">{t("workspace.fieldBody")}</FieldLabel><Textarea id="workspace-body" value={body} maxLength={32000} onChange={(event) => setBody(event.target.value)} /></Field>
        <div className="artifact-actions"><Button type="button" variant="outline" onClick={() => setEditing(false)}>{t("common.cancel")}</Button><Button variant="primary" disabled={busy}>{t("common.save")}</Button></div>
      </form> : <article className="draft">
        {showDiff ? (() => {
          const prev = versions?.find(v => v.version === current.version - 1);
          const prevData = prev && "body" in prev.data ? prev.data : null;
          if (!prevData) {
            return <div className="my-2 rounded-xl border border-line bg-elevated/50 p-3 text-xs text-muted">{t("workspace.loadingPrevVersion")}</div>;
          }
          const titleChanged = prevData.title !== current.data.title;
          const diffLines = computeLineDiff(prevData.body, current.data.body);
          return (
            <div className="my-2 rounded-xl border border-line bg-elevated/40 p-3.5 text-xs space-y-2.5" aria-label={t("workspace.diffAria")}>
              <div className="flex items-center justify-between text-muted">
                <span>{t("workspace.diffHeading", { prev: prev!.version, cur: current.version })}</span>
                <button type="button" className="text-ink underline cursor-pointer" onClick={() => setShowDiff(false)}>{t("workspace.exitDiff")}</button>
              </div>
              {titleChanged && (
                <div className="space-y-1 border-b border-line/60 pb-2">
                  <div className="rounded bg-red-500/10 px-2 py-1 text-red-700 dark:text-red-400 line-through">- {prevData.title}</div>
                  <div className="rounded bg-emerald-500/10 px-2 py-1 text-emerald-700 dark:text-emerald-400">+ {current.data.title}</div>
                </div>
              )}
              <div className="space-y-1 leading-relaxed whitespace-pre-wrap">
                {diffLines.map((line, idx) => (
                  <div
                    key={idx}
                    className={
                      line.kind === "del"
                        ? "rounded bg-red-500/10 px-2 py-0.5 text-red-700 dark:text-red-400 line-through"
                        : line.kind === "add"
                          ? "rounded bg-emerald-500/10 px-2 py-0.5 text-emerald-700 dark:text-emerald-400"
                          : "px-2 py-0.5 text-ink"
                    }
                  >
                    {line.kind === "del" ? `- ${line.text}` : line.kind === "add" ? `+ ${line.text}` : line.text || " "}
                  </div>
                ))}
              </div>
            </div>
          );
        })() : (
          <div
            className="draft-body"
            onMouseUp={() => {
              if (historical) return;
              const selection = window.getSelection();
              const text = selection?.anchorNode && selection.focusNode &&
                selection.anchorNode.parentElement?.closest(".draft-body") && selection.focusNode.parentElement?.closest(".draft-body")
                ? selection.toString().trim()
                : "";
              setSelectedExcerpt(text);
            }}
            onTouchEnd={() => {
              if (historical) return;
              window.setTimeout(() => {
                const selection = window.getSelection();
                const text = selection?.anchorNode && selection.focusNode &&
                  selection.anchorNode.parentElement?.closest(".draft-body") && selection.focusNode.parentElement?.closest(".draft-body")
                  ? selection.toString().trim()
                  : "";
                setSelectedExcerpt(text);
              }, 60);
            }}
          >
            <p>{current.data.body}</p>
          </div>
        )}
        {!historical && selectedExcerpt && !showDiff && (
          <div className="zomeli-pop-in my-2.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-accent/40 bg-elevated/95 px-3 py-2 text-xs shadow-[0_10px_28px_var(--shadow)]" role="toolbar" aria-label={t("workspace.selectionToolbarAria")}>
            <span className="flex max-w-[180px] items-center gap-1 truncate text-accent-ink">
              <Sparkles size={12} className="shrink-0" aria-hidden="true" />
              “{selectedExcerpt}”
            </span>
            {[
              { label: t("workspace.presetShorter"), prompt: t("workspace.presetShorterPrompt") },
              { label: t("workspace.presetCasual"), prompt: t("workspace.presetCasualPrompt") },
              { label: t("workspace.presetPersuasive"), prompt: t("workspace.presetPersuasivePrompt") },
            ].map(preset => (
              <button
                key={preset.label}
                type="button"
                className="min-h-7 cursor-pointer rounded-full border border-line bg-surface px-3 py-1 text-ink transition-colors hover:border-accent hover:bg-accent-soft"
                onClick={() => {
                  targetField("body", `${current.data.title} · ${t("workspace.selectionSuffix")}`, { excerpt: selectedExcerpt, text: preset.prompt });
                  setSelectedExcerpt("");
                }}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              className="min-h-7 cursor-pointer rounded-full border border-line bg-surface px-3 py-1 text-muted transition-colors hover:border-line-strong hover:text-ink"
              onClick={() => {
                targetField("body", `${current.data.title} · ${t("workspace.selectionSuffix")}`, { excerpt: selectedExcerpt });
                setSelectedExcerpt("");
              }}
            >
              {t("workspace.customRewrite")}
            </button>
            <button
              type="button"
              aria-label={t("workspace.closeSelectionToolbar")}
              className="ml-auto inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink"
              onClick={() => setSelectedExcerpt("")}
            >
              <X size={13} />
            </button>
          </div>
        )}
        {!historical && <div className="artifact-actions"><Button variant="outline" aria-pressed={activeTarget?.field === "title"} onClick={() => targetField("title", `${current.data.title} · ${t("workspace.fieldTitle")}`)}>{t("workspace.editTitleBtn")}</Button>
        <Button variant="outline" aria-pressed={activeTarget?.field === "body"} onClick={() => {
          const selection = window.getSelection();
          const selected = selection?.anchorNode && selection.focusNode &&
            selection.anchorNode.parentElement?.closest(".draft-body") && selection.focusNode.parentElement?.closest(".draft-body")
            ? selection.toString() : "";
          targetField("body", `${current.data.title} · ${selected ? t("workspace.selectionSuffix") : t("workspace.fieldBody")}`, { excerpt: selected || undefined });
        }} onMouseDown={(event) => event.preventDefault()}>{t("workspace.editBodyBtn")}</Button>
        {current.version > 1 && (
          <Button
            variant="outline"
            aria-pressed={showDiff}
            onClick={() => {
              const next = !showDiff;
              setShowDiff(next);
              if (next && !versions) {
                void action(async () => setVersions(await api<Revision[]>(`/artifacts/${current.id}/versions`)));
              }
            }}
          >
            <GitCompareArrows size={14} aria-hidden="true" /> {showDiff ? t("workspace.exitDiff") : t("workspace.comparePrev")}
          </Button>
        )}</div>}
        {current.data.research_basis && <section className="draft-sources" aria-label={t("workspace.researchBasis")}>
          <h3>{t("workspace.researchBasis")}</h3>
          <p>{current.data.research_basis.angle}</p>
          {current.data.research_basis.evidence?.length ? <NoteQuotes quotes={current.data.research_basis.evidence} sources={current.data.research_basis.sources} /> :
            current.data.research_basis.sources.length > 0 ? <ul>{current.data.research_basis.sources.map(source => <li key={source.id}>
            <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
          </li>)}</ul> : <p>{t("workspace.noAngleSources")}</p>}
          {current.data.research_basis.limitation && <small>{current.data.research_basis.limitation}</small>}
        </section>}
      </article>)}
      {current.kind === "research" && <article className="research">
        {current.data.limitation && <p className="research-scope">{current.data.limitation}</p>}
        <section>
          <h3>{t("workspace.suggestedAngles")}</h3>
          <div className="research-angles">{current.data.angles.map((angle, index) => {
            const evidence = current.data.angle_evidence?.[index] ?? [];
            const sourceIds = current.data.angle_source_ids?.[index] ?? [];
            const sources = current.data.sources.filter(source => sourceIds.includes(source.id));
            return <section key={`${index}-${angle}`} className="research-angle" aria-label={angle}>
              <div className="angle-heading"><h4>{angle}</h4>
                {!historical && <Button variant="outline" aria-pressed={activeTarget?.field === "angle" && activeTarget.item_id === String(index)}
                  aria-label={t("workspace.useAngleAria", { angle })} onClick={() => targetField("angle", angle, { itemId: String(index), text: t("workspace.useAnglePrompt") })}>{t("workspace.useAngle")}</Button>}
              </div>
              {sources.length ? <Collapsible className="angle-evidence">
                <CollapsibleTrigger>{t("workspace.sourcesCount", { count: sources.length })}</CollapsibleTrigger><CollapsibleContent>
                <ul>{sources.map(source => {
                  const quotes = evidence.filter(quote => quote.source_id === source.id);
                  return <li key={source.id}>
                    <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
                    {quotes.length ? quotes.map(({ quote }) => <blockquote key={quote}>“{quote}”</blockquote>) :
                      source.excerpt ? <blockquote>{source.excerpt}</blockquote> : <small>{t("workspace.noVerifiedExcerpt")}</small>}
                  </li>;
                })}</ul>
              </CollapsibleContent></Collapsible> : <small>{t("workspace.noSourcesSuggestion")}</small>}
            </section>;
          })}</div>
        </section>
        <section aria-labelledby="sample-quotes">
          <h3 id="sample-quotes">{t("workspace.sampleQuotes")}</h3>
          {current.data.sample_quotes?.length ? <NoteQuotes quotes={current.data.sample_quotes} sources={current.data.sources} inline /> : <p>{t("workspace.noVerifiedExcerpt")}</p>}
          {!current.data.sample_quotes && current.data.observations.length > 0 && <Collapsible><CollapsibleTrigger>{t("workspace.legacyObservations")}</CollapsibleTrigger><CollapsibleContent><ul>{current.data.observations.map((line, index) => <li key={index}>{line}</li>)}</ul></CollapsibleContent></Collapsible>}
        </section>
        {current.data.unknowns.some(line => line !== current.data.limitation) && <section><h3>{t("workspace.unknownsTitle")}</h3><ul>{current.data.unknowns.filter(line => line !== current.data.limitation).map((line, index) => <li key={index}>{line}</li>)}</ul></section>}
        <section aria-label={t("workspace.refNotesAria")}>
          <h3>{t("workspace.refNotesCount", { count: current.data.sources.length })}</h3>
          {current.data.sources.length ? <ul>{current.data.sources.map(source => <li id={`source-${source.id}`} key={source.id}>
            <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
            {source.published_at && <small>{source.published_at}</small>}
            {source.excerpt && <p>{source.excerpt}</p>}
          </li>)}</ul> : <p>{t("workspace.noVerifiedNotes")}</p>}
        </section>
      </article>}
      {current.kind === "cover" && <article>
        <div className="cover-grid" role="region" aria-label={t("workspace.coverCompareAria")} tabIndex={0}>{current.data.images.map((image, idx) => {
          const selected = selectedImage?.id === image.id;
          const allLightboxImages: LightboxImage[] = current.data.images.map(item => ({
            id: item.id,
            src: `/api/assets/${item.id}`,
            label: `${currentLabel} · ${item.label}`,
            downloadUrl: `/api/assets/${item.id}?download=true`,
          }));
          return <figure key={image.id} className="relative group" data-selected={selected ? "true" : undefined}>
            {historical ? <div className="cover-select"><WorkspaceImage src={`/api/assets/${image.id}?thumbnail=true`} alt={image.label} /><span>{image.label}</span></div> :
              <Button variant="custom" className="cover-select" aria-label={t("workspace.selectCoverAria", { label: image.label })} aria-pressed={selected}
                onClick={event => {
                  const figure = event.currentTarget.closest("figure");
                  const strip = figure?.parentElement;
                  if (figure && strip && strip.scrollWidth > strip.clientWidth) figure.scrollIntoView({ block: "nearest", inline: "center" });
                  targetField("image", `${currentLabel} · ${image.label}`, { itemId: image.id, stayInWorkspace: true });
                }}>
                <WorkspaceImage src={`/api/assets/${image.id}?thumbnail=true`} alt={image.label} /><span>{image.label}{selected && <em className="cover-selected-pill"><Check size={11} aria-hidden="true" />{t("workspace.selectedBadge")}</em>}</span>
              </Button>}
            <button
              type="button"
              aria-label={t("chat.previewTargetImage", { label: image.label })}
              title={t("result.viewLarge")}
              onClick={event => {
                event.stopPropagation();
                setLightbox({ images: allLightboxImages, index: idx });
              }}
              className="absolute top-2 right-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-85 transition-opacity hover:opacity-100 cursor-pointer"
            >
              <Maximize2 size={13} aria-hidden="true" />
            </button>
            <Button asChild><a href={`/api/assets/${image.id}?download=true`}><Download size={14} /> {t("common.download")}</a></Button>
          </figure>;
        })}</div>
        {selectedImage && <div className="artifact-actions cover-actions"><Button variant="primary"
          onClick={() => targetField("image", `${currentLabel} · ${selectedImage.label}`, { itemId: selectedImage.id })}>
          <Pencil size={14} /> {t("workspace.editSelectedCover", { label: selectedImage.label })}
        </Button></div>}
      </article>}
      {current.kind === "image" && <article className="workspace-media">{current.data.images.map((image, idx) => <figure key={image.id} className="relative">
        <button
          type="button"
          className="block w-full cursor-zoom-in"
          aria-label={t("chat.previewTargetImage", { label: image.label })}
          onClick={() => setLightbox({
            images: current.data.images.map(item => ({
              id: item.id,
              src: `/api/assets/${item.id}`,
              label: item.label,
              downloadUrl: `/api/assets/${item.id}?download=true`,
            })),
            index: idx,
          })}
        >
          <WorkspaceImage src={`/api/assets/${image.id}`} alt={image.label} />
        </button>
        <Button asChild><a href={`/api/assets/${image.id}?download=true`}><Download size={15} /> {t("workspace.downloadImage")}</a></Button>
      </figure>)}</article>}
      {lightbox && (
        <ImageLightbox
          images={lightbox.images}
          index={lightbox.index}
          onIndexChange={nextIndex => setLightbox(cur => cur ? { ...cur, index: nextIndex } : null)}
          onClose={() => setLightbox(null)}
        />
      )}
      {current.kind === "video" && <article className="workspace-media">
        <GeneratedVideo id={current.data.video.id} label={current.data.title} hasPoster={current.data.video.has_poster} />
        <Button asChild><a href={`/api/assets/${current.data.video.id}?download=true`}><Download size={15} /> {t("workspace.downloadVideo")}</a></Button>
      </article>}
      {!editing && current.kind !== "image" && current.kind !== "video" && (current.kind === "draft" || !historical) && <div className="artifact-toolbar">
        {current.kind === "draft" && <>
          <Button onClick={() => void action(async () => {
            await navigator.clipboard.writeText(`${current.data.title}\n\n${current.data.body}`);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          })}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? t("common.copied") : t("workspace.copyCopy")}</Button>
          {!historical && <Button onClick={() => setEditing(true)}><Pencil size={15} /> {t("workspace.manualEdit")}</Button>}
        </>}
        {!historical && <Button aria-expanded={versions !== null} disabled={busy} onClick={() => void action(async () => {
          if (versions) setVersions(null); else setVersions(await api<Revision[]>(`/artifacts/${current.id}/versions`));
        })}><History size={15} /> {t("workspace.versionHistory")}</Button>}
      </div>}
      {error && <Alert className="error">{error}</Alert>}
      {versions && !historical && <ol className="revision-list">{versions.map((version) => <li key={version.version}>
        <span>V{version.version} · {originLabels[version.origin]}<small>{version.data.title}</small></span>
        {version.version === current.version ? <span>{t("workspace.currentBadge")}</span> : <Button disabled={busy} onClick={() => void action(async () => {
          onUpdated(await api<Artifact>(`/artifacts/${current.id}/restore`, json("POST", { version: current.version, restore_version: version.version })));
        })}>{t("workspace.restore")}</Button>}
      </li>)}</ol>}
    </TabsContent>;
}
