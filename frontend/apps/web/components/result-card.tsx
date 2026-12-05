import { Button } from "./ui/button";
import { ImageLightbox, type LightboxImage } from "./image-lightbox";
import { ARTIFACT_LABELS, type Artifact } from "@zomeli/api";
import { ArrowUpRight, Check, Copy, Download, FileText, ImageIcon, Images, Maximize2, Search, Video } from "lucide-react";
import { memo, useState } from "react";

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

export const ResultCard = memo(function ResultCard({ artifact, onOpen }: { artifact: Artifact; onOpen: (artifact: Artifact, opener: HTMLElement) => void }) {
  const [copied, setCopied] = useState(false);
  const [lightbox, setLightbox] = useState<{ images: LightboxImage[]; index: number } | null>(null);
  const label = ARTIFACT_LABELS[artifact.kind];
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
    return <div className="generated-media" aria-label={`生成${label}结果`}>
      {entries.map((item, idx) => <figure key={item.id}>
        {artifact.kind === "video" ? <GeneratedVideo id={item.id} label={item.label} hasPoster={item.hasPoster} /> :
          <Button variant="custom" type="button" className="generated-image" aria-label="预览生成图片大图" onClick={() => setLightbox({ images: imageLightboxItems, index: idx })}>
            <img src={`/api/assets/${item.id}?thumbnail=true`} alt={item.label} loading="lazy" decoding="async" />
          </Button>}
        <figcaption>
          <span><Icon size={15} aria-hidden="true" />{item.label}{artifact.kind === "video" && <small>{artifact.data.video.duration} 秒</small>}</span>
          {artifact.kind === "image" && <Button type="button" aria-label="查看大图" tooltip="查看大图" onClick={() => setLightbox({ images: imageLightboxItems, index: idx })}><Maximize2 size={15} /></Button>}
          {artifact.kind === "video" && <Button type="button" aria-label="查看视频详情" tooltip="查看视频详情" onClick={event => onOpen(artifact, event.currentTarget)}><ArrowUpRight size={16} /></Button>}
          <Button asChild tooltip={`下载${label}`}><a href={`/api/assets/${item.id}?download=true`} aria-label={`下载${label}`}><Download size={16} /></a></Button>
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
  return <div className="relative mt-[10px] w-full max-w-[440px]">
    <Button variant="custom" type="button" className="result-card !mt-0" onClick={event => onOpen(artifact, event.currentTarget)}
      aria-label={`查看${label}：${artifact.data.title}，版本 ${artifact.version}`}>
      <span className="result-meta"><Icon size={15} aria-hidden="true" />{label}<span>V{artifact.version}</span></span>
      <strong>{artifact.data.title}</strong>
      {artifact.kind === "draft" && <span className="result-summary">{artifact.data.body}</span>}
      {artifact.kind === "research" && <span className="result-summary">{artifact.data.sources.length ? `${artifact.data.sources.length} 条参考笔记` : "创作建议 · 0 条参考笔记"}</span>}
      {artifact.kind === "cover" && <span className="result-thumbnails">{artifact.data.images.map(image =>
        <img key={image.id} src={`/api/assets/${image.id}?thumbnail=true`} alt={image.label} loading="lazy" decoding="async" />)}</span>}
      <ArrowUpRight className="result-open" size={17} aria-hidden="true" />
    </Button>
    {copyDraft && (
      <button
        type="button"
        onClick={event => { event.stopPropagation(); copyDraft(); }}
        className="absolute top-2.5 right-9 inline-flex items-center gap-1 rounded-md border border-line bg-surface/95 px-2 py-0.5 text-xs text-muted hover:border-line-strong hover:text-ink transition-colors cursor-pointer"
        aria-label="一键复制稿件"
        title="复制标题与正文"
      >
        {copied ? <><Check size={12} className="text-emerald-600" />已复制</> : <><Copy size={12} />复制</>}
      </button>
    )}
  </div>;
});
