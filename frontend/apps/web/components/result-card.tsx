"use client";

import { artifactLabel, type Artifact } from "@zomeli/api";
import { ArrowUpRight, Check, Copy, Download, FileText, ImageIcon, Images, Maximize2, Search, Video } from "lucide-react";
import { memo, useState } from "react";
import { ImageLightbox, type LightboxImage } from "./image-lightbox";
import { useI18n } from "./locale";
import { Button } from "./ui/button";

const icons = {
  draft: FileText,
  research: Search,
  cover: Images,
  image: ImageIcon,
  video: Video,
};

export function GeneratedVideo({ id, label, hasPoster }: { id: string; label: string; hasPoster?: boolean }) {
  if (hasPoster) {
    return <video className="generated-video" src={`/api/assets/${id}`} poster={`/api/assets/${id}?thumbnail=true`}
      aria-label={label} controls playsInline preload="none" />;
  }
  return <video className="generated-video" src={`/api/assets/${id}#t=0.001`}
    aria-label={label} controls playsInline preload="metadata" />;
}

function SafeThumb({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className="flex aspect-[3/4] w-[min(64px,30%)] items-center justify-center rounded-[5px] border border-line bg-elevated text-muted">
        <ImageIcon size={16} aria-hidden="true" />
      </span>
    );
  }
  return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

export const ResultCard = memo(function ResultCard({ artifact, onOpen }: { artifact: Artifact; onOpen: (artifact: Artifact, opener: HTMLElement) => void }) {
  const { locale, t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [lightbox, setLightbox] = useState<{ images: LightboxImage[]; index: number } | null>(null);
  const label = artifactLabel(artifact.kind, locale);
  const Icon = icons[artifact.kind];
  if (artifact.kind === "image" || artifact.kind === "video") {
    const entries = artifact.kind === "image"
      ? artifact.data.images.map(img => ({ id: img.id, label: img.label, hasPoster: false }))
      : [{ id: artifact.data.video.id, label: artifact.data.title, hasPoster: artifact.data.video.has_poster }];
    const imageLightboxItems: LightboxImage[] = artifact.kind === "image"
      ? artifact.data.images.map(img => ({
          id: img.id,
          src: `/api/assets/${img.id}`,
          label: img.label,
          downloadUrl: `/api/assets/${img.id}?download=true`,
        }))
      : [];
    return <div className="generated-media" aria-label={t("result.mediaAria", { label })}>
      {entries.map((item, idx) => <figure key={item.id}>
        {artifact.kind === "video" ? <GeneratedVideo id={item.id} label={item.label} hasPoster={item.hasPoster} /> :
          <Button variant="custom" type="button" className="generated-image" aria-label={t("result.previewImageAria")} onClick={() => setLightbox({ images: imageLightboxItems, index: idx })}>
            <img src={`/api/assets/${item.id}?thumbnail=true`} alt={item.label} loading="lazy" decoding="async" />
          </Button>}
        <figcaption>
          <span><Icon size={15} aria-hidden="true" />{item.label}{artifact.kind === "video" && <small>{t("result.seconds", { sec: artifact.data.video.duration })}</small>}</span>
          {artifact.kind === "image" && <Button type="button" aria-label={t("result.viewLarge")} tooltip={t("result.viewLarge")} onClick={() => setLightbox({ images: imageLightboxItems, index: idx })}><Maximize2 size={15} /></Button>}
          {artifact.kind === "video" && <Button type="button" aria-label={t("result.viewVideoDetail")} tooltip={t("result.viewVideoDetail")} onClick={event => onOpen(artifact, event.currentTarget)}><ArrowUpRight size={16} /></Button>}
          <Button asChild tooltip={t("result.downloadLabel", { label })}><a href={`/api/assets/${item.id}?download=true`} aria-label={t("result.downloadLabel", { label })}><Download size={16} /></a></Button>
        </figcaption>
      </figure>)}
      {lightbox && (
        <ImageLightbox
          images={lightbox.images}
          index={lightbox.index}
          onIndexChange={nextIndex => setLightbox(cur => cur ? { ...cur, index: nextIndex } : null)}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>;
  }
  const copyDraft = artifact.kind === "draft"
    ? () => {
        const text = `${artifact.data.title}\n\n${artifact.data.body}`;
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        });
      }
    : null;
  return <div className="mt-[10px] w-full max-w-[440px]">
    <div className="result-card !mt-0 !pr-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="result-meta"><Icon size={15} aria-hidden="true" />{label}<span className="font-mono">V{artifact.version}</span></span>
        <div className="flex shrink-0 items-center gap-1.5">
          {copyDraft && (
            <button
              type="button"
              onClick={event => { event.stopPropagation(); copyDraft(); }}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2 py-0.5 text-xs text-muted transition-colors hover:border-line-strong hover:text-ink cursor-pointer"
              aria-label={t("result.copyDraftAria")}
              title={t("result.copyDraftTitle")}
            >
              {copied ? <><Check size={12} className="text-success" />{t("common.copied")}</> : <><Copy size={12} />{t("common.copy")}</>}
            </button>
          )}
          <Button variant="custom" type="button" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-elevated hover:text-ink" onClick={event => onOpen(artifact, event.currentTarget)} aria-label={t("result.openCardAria", { label, title: artifact.data.title, version: artifact.version })}>
            <ArrowUpRight size={16} aria-hidden="true" />
          </Button>
        </div>
      </div>
      <button
        type="button"
        onClick={event => onOpen(artifact, event.currentTarget)}
        className="grid gap-1 text-left cursor-pointer"
      >
        <strong>{artifact.data.title}</strong>
        {artifact.kind === "draft" && <span className="result-summary">{artifact.data.body}</span>}
        {artifact.kind === "research" && <span className="result-summary">{artifact.data.sources.length ? t("result.researchSources", { count: artifact.data.sources.length }) : t("result.researchNoSources")}</span>}
        {artifact.kind === "cover" && <span className="result-thumbnails">{artifact.data.images.map(image =>
          <SafeThumb key={image.id} src={`/api/assets/${image.id}?thumbnail=true`} alt={image.label} />)}</span>}
      </button>
    </div>
  </div>;
});
