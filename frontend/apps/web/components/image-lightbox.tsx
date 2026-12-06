"use client";

import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { useEffect } from "react";
import { useI18n } from "./locale";

export type LightboxImage = {
  id: string;
  src: string;
  label?: string;
  downloadUrl?: string;
};

export function ImageLightbox({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: LightboxImage[];
  index: number;
  onIndexChange: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const current = images[index];
  const total = images.length;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowLeft" && total > 1) {
        event.preventDefault();
        onIndexChange((index - 1 + total) % total);
      } else if (event.key === "ArrowRight" && total > 1) {
        event.preventDefault();
        onIndexChange((index + 1) % total);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [index, total, onClose, onIndexChange]);

  if (!current) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={current.label || t("lightbox.defaultLabel")}
      onClick={onClose}
    >
      <div
        className="absolute top-4 right-4 left-4 flex items-center justify-between gap-3 text-white"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 min-w-0 text-sm">
          {current.label && <span className="truncate font-medium">{current.label}</span>}
          {total > 1 && <span className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-xs">{index + 1} / {total}</span>}
        </div>
        <div className="flex items-center gap-2">
          {current.downloadUrl && (
            <a
              href={current.downloadUrl}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs text-white transition-colors hover:bg-white/25"
            >
              <Download size={14} aria-hidden="true" />{t("lightbox.downloadOriginal")}
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t("lightbox.closeAria")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {total > 1 && (
        <button
          type="button"
          aria-label={t("lightbox.prevAria")}
          onClick={event => {
            event.stopPropagation();
            onIndexChange((index - 1 + total) % total);
          }}
          className="absolute left-4 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 cursor-pointer"
        >
          <ChevronLeft size={22} />
        </button>
      )}

      <img
        src={current.src}
        alt={current.label || t("lightbox.defaultLabel")}
        onClick={event => event.stopPropagation()}
        className="max-h-[85vh] max-w-[90vw] rounded-lg object-contain shadow-2xl select-none"
      />

      {total > 1 && (
        <button
          type="button"
          aria-label={t("lightbox.nextAria")}
          onClick={event => {
            event.stopPropagation();
            onIndexChange((index + 1) % total);
          }}
          className="absolute right-4 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 cursor-pointer"
        >
          <ChevronRight size={22} />
        </button>
      )}
    </div>
  );
}
