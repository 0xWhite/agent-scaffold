"use client";

import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "./ui/collapsible";
import { Alert } from "./ui/feedback";
import { Textarea } from "./ui/textarea";
import { Input } from "./ui/input";
import { Field, FieldLabel } from "./ui/field";
import { api, json, type Artifact, type NoteQuote, type Revision, type Source, type Target } from "@zomeli/api";
import { Check, ChevronLeft, Copy, Download, GitCompareArrows, History, Layers, Maximize2, PanelRightClose, Pencil, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import { ImageLightbox, type LightboxImage } from "./image-lightbox";
import { GeneratedVideo } from "./result-card";

const originLabels = { agent: "Agent", user: "手工编辑", restore: "恢复版本" };
const artifactLabels = { draft: "稿件", cover: "封面组", research: "研究", image: "图片", video: "视频" };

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
      <span>「{quote}」</span>{" "}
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
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  if (failed) {
    return (
      <div className="grid aspect-[3/4] w-full place-items-center rounded-t-[7px] bg-elevated p-4 text-center text-xs text-muted">
        图片加载失败
      </div>
    );
  }
  return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

export function Workspace(props: WorkspaceProps) {
  const { artifacts, current, onArtifact, onClose } = props;
  const counts = { draft: 0, cover: 0, research: 0, image: 0, video: 0 };
  const tabs = artifacts.map(item => ({ id: item.id, label: `${artifactLabels[item.kind]} ${++counts[item.kind]}` }));
  const currentLabel = tabs.find(item => item.id === current.id)?.label ?? artifactLabels[current.kind];
  return <Tabs asChild value={current.id} onValueChange={id => onArtifact(id, true)}><aside className="workspace" aria-label="成果工作区">
    <header className="workspace-header">
      <strong><Layers size={17} aria-hidden="true" /> 成果工作区</strong>
      <Button className="workspace-back" onClick={onClose}><ChevronLeft size={17} /> 返回对话</Button>
      <Button className="workspace-close" aria-label="收起成果" tooltip="收起成果" onClick={onClose}><PanelRightClose size={18} /></Button>
    </header>
    <TabsList className="artifact-tabs" aria-label="选择成果">
      {tabs.map(item => <TabsTrigger key={item.id} value={item.id} asChild><Button>{item.label}</Button></TabsTrigger>)}
    </TabsList>
    <ArtifactPanel key={`${current.id}:${current.version}`} {...props} currentLabel={currentLabel} />
  </aside></Tabs>;
}

function ArtifactPanel({ current, currentLabel, historical, target, onArtifact, onTarget, onUpdated }: WorkspaceProps & { currentLabel: string }) {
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
      <div className="artifact-meta"><span>{artifactLabels[current.kind]} · <span>版本 {current.version}</span></span>
        {historical && <Button variant="outline" onClick={() => onArtifact(current.id)}>查看当前版本</Button>}
      </div>
      <h2 id="workspace-title" tabIndex={-1}>{heading}</h2>
      {current.kind === "draft" && (editing ? <form className="artifact-editor" onSubmit={(event) => {
        event.preventDefault();
        void action(async () => {
          onUpdated(await api<Artifact>(`/artifacts/${current.id}`, json("PATCH", { title, body, version: current.version })));
          setEditing(false);
        });
      }}>
        <Field><FieldLabel htmlFor="workspace-edit-title">标题</FieldLabel><Input id="workspace-edit-title" required value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></Field>
        <Field><FieldLabel htmlFor="workspace-body">正文</FieldLabel><Textarea id="workspace-body" value={body} maxLength={32000} onChange={(event) => setBody(event.target.value)} /></Field>
        <div className="artifact-actions"><Button type="button" variant="outline" onClick={() => setEditing(false)}>取消</Button><Button variant="primary" disabled={busy}>保存</Button></div>
      </form> : <article className="draft">
        {showDiff ? (() => {
          const prev = versions?.find(v => v.version === current.version - 1);
          const prevData = prev && "body" in prev.data ? prev.data : null;
          if (!prevData) {
            return <div className="my-2 rounded-xl border border-line bg-elevated/50 p-3 text-xs text-muted">正在加载上一版本…</div>;
          }
          const titleChanged = prevData.title !== current.data.title;
          const diffLines = computeLineDiff(prevData.body, current.data.body);
          return (
            <div className="my-2 rounded-xl border border-line bg-elevated/40 p-3.5 text-xs space-y-2.5" aria-label="版本对比">
              <div className="flex items-center justify-between text-muted">
                <span>对比：版本 {prev!.version} → 版本 {current.version}</span>
                <button type="button" className="text-ink underline cursor-pointer" onClick={() => setShowDiff(false)}>退出对比</button>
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
          >
            <p>{current.data.body}</p>
          </div>
        )}
        {!historical && selectedExcerpt && !showDiff && (
          <div className="my-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-line-strong bg-elevated/80 px-3 py-2 text-xs" role="toolbar" aria-label="划词快捷改写">
            <span className="flex items-center gap-1 text-muted max-w-[180px] truncate">
              <Sparkles size={12} className="shrink-0" aria-hidden="true" />
              「{selectedExcerpt}」
            </span>
            {[
              { label: "更短一点", prompt: "把这段改得更精简短小，保留原意" },
              { label: "更口语化", prompt: "把这段改得更自然、更贴近日常口语表达" },
              { label: "更有说服力", prompt: "在不增加虚假卖点的前提下，把这段表达得更有画面感和说服力" },
            ].map(preset => (
              <button
                key={preset.label}
                type="button"
                className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-ink hover:border-line-strong hover:bg-elevated cursor-pointer"
                onClick={() => {
                  targetField("body", `${current.data.title} · 选区`, { excerpt: selectedExcerpt, text: preset.prompt });
                  setSelectedExcerpt("");
                }}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-muted hover:text-ink cursor-pointer"
              onClick={() => {
                targetField("body", `${current.data.title} · 选区`, { excerpt: selectedExcerpt });
                setSelectedExcerpt("");
              }}
            >
              自定义
            </button>
            <button
              type="button"
              aria-label="关闭划词工具栏"
              className="ml-auto text-muted hover:text-ink cursor-pointer"
              onClick={() => setSelectedExcerpt("")}
            >
              <X size={13} />
            </button>
          </div>
        )}
        {!historical && <div className="artifact-actions"><Button variant="outline" aria-pressed={activeTarget?.field === "title"} onClick={() => targetField("title", `${current.data.title} · 标题`)}>改标题</Button>
        <Button variant="outline" aria-pressed={activeTarget?.field === "body"} onClick={() => {
          const selection = window.getSelection();
          const selected = selection?.anchorNode && selection.focusNode &&
            selection.anchorNode.parentElement?.closest(".draft-body") && selection.focusNode.parentElement?.closest(".draft-body")
            ? selection.toString() : "";
          targetField("body", `${current.data.title} · ${selected ? "选区" : "正文"}`, { excerpt: selected || undefined });
        }} onMouseDown={(event) => event.preventDefault()}>改正文或选区</Button>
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
            <GitCompareArrows size={14} aria-hidden="true" /> {showDiff ? "退出对比" : "对比上一版"}
          </Button>
        )}</div>}
        {current.data.research_basis && <section className="draft-sources" aria-label="写稿依据">
          <h3>写稿依据</h3>
          <p>{current.data.research_basis.angle}</p>
          {current.data.research_basis.evidence?.length ? <NoteQuotes quotes={current.data.research_basis.evidence} sources={current.data.research_basis.sources} /> :
            current.data.research_basis.sources.length > 0 ? <ul>{current.data.research_basis.sources.map(source => <li key={source.id}>
            <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
          </li>)}</ul> : <p>此角度暂无可核对的笔记来源。</p>}
          {current.data.research_basis.limitation && <small>{current.data.research_basis.limitation}</small>}
        </section>}
      </article>)}
      {current.kind === "research" && <article className="research">
        {current.data.limitation && <p className="research-scope">{current.data.limitation}</p>}
        <section>
          <h3>建议尝试的角度</h3>
          <div className="research-angles">{current.data.angles.map((angle, index) => {
            const evidence = current.data.angle_evidence?.[index] ?? [];
            const sourceIds = current.data.angle_source_ids?.[index] ?? [];
            const sources = current.data.sources.filter(source => sourceIds.includes(source.id));
            return <section key={`${index}-${angle}`} className="research-angle" aria-label={angle}>
              <div className="angle-heading"><h4>{angle}</h4>
                {!historical && <Button variant="outline" aria-pressed={activeTarget?.field === "angle" && activeTarget.item_id === String(index)}
                  aria-label={`采用角度：${angle}`} onClick={() => targetField("angle", angle, { itemId: String(index), text: "按这个角度写一篇笔记" })}>采用角度</Button>}
              </div>
              {sources.length ? <Collapsible className="angle-evidence">
                <CollapsibleTrigger>参考来源（{sources.length}）</CollapsibleTrigger><CollapsibleContent>
                <ul>{sources.map(source => {
                  const quotes = evidence.filter(quote => quote.source_id === source.id);
                  return <li key={source.id}>
                    <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
                    {quotes.length ? quotes.map(({ quote }) => <blockquote key={quote}>「{quote}」</blockquote>) :
                      source.excerpt ? <blockquote>{source.excerpt}</blockquote> : <small>暂无可核对的摘录。</small>}
                  </li>;
                })}</ul>
              </CollapsibleContent></Collapsible> : <small>创作建议 · 暂无笔记依据</small>}
            </section>;
          })}</div>
        </section>
        <section aria-labelledby="sample-quotes">
          <h3 id="sample-quotes">样本原文</h3>
          {current.data.sample_quotes?.length ? <NoteQuotes quotes={current.data.sample_quotes} sources={current.data.sources} inline /> : <p>暂无可核对的摘录。</p>}
          {!current.data.sample_quotes && current.data.observations.length > 0 && <Collapsible><CollapsibleTrigger>历史观察（未逐条标注出处）</CollapsibleTrigger><CollapsibleContent><ul>{current.data.observations.map((line, index) => <li key={index}>{line}</li>)}</ul></CollapsibleContent></Collapsible>}
        </section>
        {current.data.unknowns.some(line => line !== current.data.limitation) && <section><h3>仍需确认</h3><ul>{current.data.unknowns.filter(line => line !== current.data.limitation).map((line, index) => <li key={index}>{line}</li>)}</ul></section>}
        <section aria-label="参考笔记">
          <h3>参考笔记（{current.data.sources.length}）</h3>
          {current.data.sources.length ? <ul>{current.data.sources.map(source => <li id={`source-${source.id}`} key={source.id}>
            <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
            {source.published_at && <small>{source.published_at}</small>}
            {source.excerpt && <p>{source.excerpt}</p>}
          </li>)}</ul> : <p>本次没有可核对的笔记。</p>}
        </section>
      </article>}
      {current.kind === "cover" && <article>
        <div className="cover-grid" role="region" aria-label="封面候选对比" tabIndex={0}>{current.data.images.map((image, idx) => {
          const selected = selectedImage?.id === image.id;
          const allLightboxImages: LightboxImage[] = current.data.images.map(item => ({
            id: item.id,
            src: `/api/assets/${item.id}`,
            label: `${currentLabel} · ${item.label}`,
            downloadUrl: `/api/assets/${item.id}?download=true`,
          }));
          return <figure key={image.id} className="relative group" data-selected={selected ? "true" : undefined}>
            {historical ? <div className="cover-select"><WorkspaceImage src={`/api/assets/${image.id}?thumbnail=true`} alt={image.label} /><span>{image.label}</span></div> :
              <Button variant="custom" className="cover-select" aria-label={`选中${image.label}`} aria-pressed={selected}
                onClick={event => {
                  const figure = event.currentTarget.closest("figure");
                  const strip = figure?.parentElement;
                  if (figure && strip && strip.scrollWidth > strip.clientWidth) figure.scrollIntoView({ block: "nearest", inline: "center" });
                  targetField("image", `${currentLabel} · ${image.label}`, { itemId: image.id, stayInWorkspace: true });
                }}>
                <WorkspaceImage src={`/api/assets/${image.id}?thumbnail=true`} alt={image.label} /><span>{image.label}{selected && <em className="cover-selected-pill"><Check size={11} aria-hidden="true" />已选中</em>}</span>
              </Button>}
            <button
              type="button"
              aria-label={`预览${image.label}大图`}
              title="查看大图"
              onClick={event => {
                event.stopPropagation();
                setLightbox({ images: allLightboxImages, index: idx });
              }}
              className="absolute top-2 right-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-85 transition-opacity hover:opacity-100 cursor-pointer"
            >
              <Maximize2 size={13} aria-hidden="true" />
            </button>
            <Button asChild><a href={`/api/assets/${image.id}?download=true`}><Download size={14} /> 下载</a></Button>
          </figure>;
        })}</div>
        {selectedImage && <div className="artifact-actions cover-actions"><Button variant="primary"
          onClick={() => targetField("image", `${currentLabel} · ${selectedImage.label}`, { itemId: selectedImage.id })}>
          <Pencil size={14} /> 修改{selectedImage.label}
        </Button></div>}
      </article>}
      {current.kind === "image" && <article className="workspace-media">{current.data.images.map((image, idx) => <figure key={image.id} className="relative">
        <button
          type="button"
          className="block w-full cursor-zoom-in"
          aria-label={`预览${image.label}大图`}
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
        <Button asChild><a href={`/api/assets/${image.id}?download=true`}><Download size={15} /> 下载图片</a></Button>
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
        <Button asChild><a href={`/api/assets/${current.data.video.id}?download=true`}><Download size={15} /> 下载视频</a></Button>
      </article>}
      {!editing && current.kind !== "image" && current.kind !== "video" && (current.kind === "draft" || !historical) && <div className="artifact-toolbar">
        {current.kind === "draft" && <>
          <Button onClick={() => void action(async () => {
            await navigator.clipboard.writeText(`${current.data.title}\n\n${current.data.body}`);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          })}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? "已复制" : "复制文案"}</Button>
          {!historical && <Button onClick={() => setEditing(true)}><Pencil size={15} /> 手工编辑</Button>}
        </>}
        {!historical && <Button aria-expanded={versions !== null} disabled={busy} onClick={() => void action(async () => {
          if (versions) setVersions(null); else setVersions(await api<Revision[]>(`/artifacts/${current.id}/versions`));
        })}><History size={15} /> 版本历史</Button>}
      </div>}
      {error && <Alert className="error">{error}</Alert>}
      {versions && !historical && <ol className="revision-list">{versions.map((version) => <li key={version.version}>
        <span>V{version.version} · {originLabels[version.origin]}<small>{version.data.title}</small></span>
        {version.version === current.version ? <span>当前</span> : <Button disabled={busy} onClick={() => void action(async () => {
          onUpdated(await api<Artifact>(`/artifacts/${current.id}/restore`, json("POST", { version: current.version, restore_version: version.version })));
        })}>恢复</Button>}
      </li>)}</ol>}
    </TabsContent>;
}
