"use client";

import type { Account } from "@zomeli/api";
import { landingContent, type ShowcaseCaseContent } from "@zomeli/i18n";
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  Brain,
  Check,
  FileText,
  FolderOpen,
  Images,
  Layers,
  Lightbulb,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import Image, { type StaticImageData } from "next/image";
import { useRef, useState } from "react";
import coverArt from "@/assets/starter/cover.webp";
import draftArt from "@/assets/starter/draft.webp";
import researchArt from "@/assets/starter/research.webp";
import { Brand } from "./auth-screen";
import { LanguageSwitcher, useI18n } from "./locale";
import { ThemeToggle } from "./theme";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Textarea } from "./ui/textarea";

const PROMPT_ICONS = {
  research: Lightbulb,
  draft: FileText,
  cover: Images,
  title: Wand2,
} as const;

const ART_MAP: Record<"research" | "draft" | "cover", StaticImageData> = {
  research: researchArt,
  draft: draftArt,
  cover: coverArt,
};

const CAPABILITY_ICONS = {
  layers: Layers,
  brain: Brain,
  sparkles: Sparkles,
  folder: FolderOpen,
} as const;

export function LandingPage({
  account,
  onOpenLogin,
  onEnterWorkspace,
  onSubmitPrompt,
}: {
  account: Account | null;
  onOpenLogin: () => void;
  onEnterWorkspace: () => void;
  onSubmitPrompt: (prompt: string) => void;
}) {
  const { locale, t } = useI18n();
  const bundle = landingContent[locale];
  const [heroPrompt, setHeroPrompt] = useState("");
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const heroInputRef = useRef<HTMLTextAreaElement>(null);

  const activeCase: ShowcaseCaseContent | null = activeCaseId
    ? (bundle.showcaseCases.find((item) => item.id === activeCaseId) ?? null)
    : null;

  function handleHeroSubmit() {
    const trimmed = heroPrompt.trim();
    if (trimmed) {
      onSubmitPrompt(trimmed);
      return;
    }
    if (account) onEnterWorkspace();
    else onOpenLogin();
  }

  function applyQuickPrompt(text: string) {
    setHeroPrompt(text);
    requestAnimationFrame(() => {
      const el = heroInputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  }

  return (
    <div className="landing-page relative min-h-dvh bg-canvas text-ink">
      <div className="landing-glow pointer-events-none" aria-hidden="true" />

      <header className="sticky top-0 z-10 border-b border-line-soft bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1120px] items-center justify-between gap-4 px-5 sm:px-8">
          <button
            type="button"
            className="rounded-lg transition-opacity hover:opacity-85"
            aria-label={t("landing.homeAria")}
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
            <Brand />
          </button>

          <nav aria-label={t("landing.navAria")} className="hidden items-center gap-7 text-[13px] text-muted md:flex">
            <a href="#showcase" className="transition-colors hover:text-ink">{t("landing.navShowcase")}</a>
            <a href="#capabilities" className="transition-colors hover:text-ink">{t("landing.navCapabilities")}</a>
            <a href="#workflow" className="transition-colors hover:text-ink">{t("landing.navWorkflow")}</a>
          </nav>

          <div className="flex items-center gap-2">
            <LanguageSwitcher compact />
            <ThemeToggle />
            {account ? (
              <Button type="button" variant="primary" className="px-4" onClick={onEnterWorkspace}>
                {t("landing.enterWorkspace")}
                <ArrowRight size={15} aria-hidden="true" />
              </Button>
            ) : (
              <Button type="button" variant="primary" className="px-4" onClick={onOpenLogin}>
                {t("auth.signIn")}
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="relative mx-auto max-w-[1120px] px-5 pb-24 sm:px-8">
        <section className="mx-auto max-w-[820px] pt-14 pb-16 text-center sm:pt-20 sm:pb-20">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-line bg-surface/90 px-3.5 py-1.5 text-xs font-medium text-text shadow-xs">
            <span className="inline-block h-2 w-2 rounded-full bg-[#5BCABC]" aria-hidden="true" />
            <span>{t("landing.badge")}</span>
          </div>

          <h1 className="mx-auto max-w-[20ch] text-[clamp(32px,5.2vw,56px)] font-bold leading-[1.12] tracking-[-0.045em] text-ink">
            {t("landing.heroTitle")}
          </h1>

          <p className="mx-auto mt-5 max-w-[56ch] text-[15px] leading-[1.7] text-muted sm:text-base">
            {t("landing.heroSubtitle")}
          </p>

          <form
            className="composer landing-hero-composer mt-9 text-left"
            onSubmit={event => {
              event.preventDefault();
              handleHeroSubmit();
            }}
          >
            <Textarea
              ref={heroInputRef}
              aria-label={t("landing.heroInputAria")}
              rows={3}
              maxLength={12000}
              placeholder={t("landing.heroInputPlaceholder")}
              value={heroPrompt}
              onChange={event => setHeroPrompt(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault();
                  handleHeroSubmit();
                }
              }}
              className="min-h-[82px] border-0 bg-transparent px-2 py-2 text-[15px] leading-relaxed text-ink placeholder:text-muted"
            />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft/80 pt-2.5">
              <span className="flex items-center gap-1.5 pl-1 text-xs text-muted">
                <BookOpen size={13} aria-hidden="true" />
                {account ? t("landing.heroHintAuthed") : t("landing.heroHintGuest")}
              </span>
              <Button type="submit" variant="primary" className="min-h-[38px] gap-1.5 rounded-xl px-4">
                <span>
                  {heroPrompt.trim()
                    ? t("landing.startCreating")
                    : account
                      ? t("landing.enterWorkspace")
                      : t("landing.startCreating")}
                </span>
                {heroPrompt.trim() ? <ArrowUp size={16} aria-hidden="true" /> : <ArrowRight size={15} aria-hidden="true" />}
              </Button>
            </div>
          </form>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2" aria-label={t("landing.quickPromptsAria")}>
            {bundle.quickPrompts.map(({ id, label, prompt }) => {
              const Icon = PROMPT_ICONS[id];
              return (
                <Button
                  key={id}
                  type="button"
                  variant="outline"
                  className="min-h-8 rounded-full px-3 py-1 text-xs text-muted hover:text-ink"
                  onClick={() => applyQuickPrompt(prompt)}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{label}</span>
                </Button>
              );
            })}
          </div>
        </section>

        <section id="showcase" className="scroll-mt-20 pt-4 pb-20">
          <div className="mb-8 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Showcase</p>
              <h2 className="mt-1.5 text-2xl font-bold tracking-[-0.03em] text-ink sm:text-[28px]">
                {t("landing.showcaseTitle")}
              </h2>
            </div>
            <p className="text-[13px] text-muted">{t("landing.showcaseSubtitle")}</p>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {bundle.showcaseCases.map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveCaseId(item.id)}
                className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-[0_14px_38px_var(--shadow)]"
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-elevated">
                  <Image
                    src={ART_MAP[item.artKey]}
                    alt={item.title}
                    fill
                    sizes="(max-width: 768px) 100vw, 33vw"
                    placeholder="blur"
                    className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                  <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
                    <span className="rounded-full bg-[#171716]/80 px-2.5 py-1 text-[11px] font-medium text-[#f3f0e9] backdrop-blur-sm">
                      {item.kindLabel}
                    </span>
                    <span className="rounded-full bg-[#171716]/75 px-2.5 py-1 text-[11px] text-[#dbd7cf] backdrop-blur-sm">
                      {item.badge}
                    </span>
                  </div>
                </div>

                <div className="flex flex-1 flex-col gap-2.5 p-5">
                  <h3 className="text-[16px] font-semibold leading-snug text-ink">{item.title}</h3>
                  <p className="text-[13px] leading-relaxed text-muted">{item.summary}</p>
                  <div className="mt-auto flex items-center justify-between border-t border-line-soft pt-3 text-xs font-medium text-text">
                    <span>{t("landing.viewFullExample")}</span>
                    <ArrowRight
                      size={14}
                      aria-hidden="true"
                      className="text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink"
                    />
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>

        <section id="capabilities" className="scroll-mt-20 border-t border-line-soft py-18">
          <div className="mb-8 max-w-[540px]">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Capabilities</p>
            <h2 className="mt-1.5 text-2xl font-bold tracking-[-0.03em] text-ink sm:text-[28px]">
              {t("landing.capabilitiesTitle")}
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-muted">
              {t("landing.capabilitiesSubtitle")}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {bundle.capabilities.map(({ iconKey, title, description }) => {
              const Icon = CAPABILITY_ICONS[iconKey];
              return (
                <article
                  key={title}
                  className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-6 transition-colors hover:border-line-strong"
                >
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-elevated text-ink">
                    <Icon size={18} aria-hidden="true" />
                  </div>
                  <h3 className="text-[16px] font-semibold text-ink">{title}</h3>
                  <p className="text-[13px] leading-[1.7] text-muted">{description}</p>
                </article>
              );
            })}
          </div>
        </section>

        <section id="workflow" className="scroll-mt-20 border-t border-line-soft py-18">
          <div className="mb-8">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Workflow</p>
            <h2 className="mt-1.5 text-2xl font-bold tracking-[-0.03em] text-ink sm:text-[28px]">
              {t("landing.workflowTitle")}
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {bundle.workflowSteps.map(item => (
              <div key={item.step} className="rounded-2xl border border-line-soft bg-rail/70 p-6">
                <span className="font-mono text-xs font-semibold tracking-wider text-[#5BCABC]">STEP {item.step}</span>
                <h3 className="mt-2.5 text-[16px] font-semibold text-ink">{item.title}</h3>
                <p className="mt-2 text-[13px] leading-[1.7] text-muted">{item.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="pt-4">
          <div className="flex flex-col items-start justify-between gap-6 rounded-3xl border border-line bg-surface p-7 shadow-[0_14px_48px_var(--shadow)] sm:flex-row sm:items-center sm:p-10">
            <div className="max-w-[520px]">
              <h2 className="text-xl font-bold tracking-[-0.03em] text-ink sm:text-2xl">
                {t("landing.ctaTitle")}
              </h2>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">
                {account
                  ? t("landing.ctaAuthed", { email: account.email })
                  : t("landing.ctaGuest")}
              </p>
            </div>
            {account ? (
              <Button type="button" variant="primary" className="min-h-[42px] shrink-0 px-5" onClick={onEnterWorkspace}>
                {t("landing.enterCreatorWorkspace")}
                <ArrowRight size={15} aria-hidden="true" />
              </Button>
            ) : (
              <Button type="button" variant="primary" className="min-h-[42px] shrink-0 px-5" onClick={onOpenLogin}>
                {t("landing.loginCreatorWorkspace")}
                <ArrowRight size={15} aria-hidden="true" />
              </Button>
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-line-soft bg-rail/60">
        <div className="mx-auto flex max-w-[1120px] flex-col items-center justify-between gap-3 px-5 py-6 text-xs text-muted sm:flex-row sm:px-8">
          <div className="flex items-center gap-3">
            <Brand className="text-[17px]" />
            <span>{t("landing.footerTagline")}</span>
          </div>
          <div className="flex items-center gap-4">
            <span>{t("landing.footerWorkspaceLabel")}</span>
            {account ? (
              <button type="button" className="text-text underline-offset-4 hover:underline" onClick={onEnterWorkspace}>
                {t("landing.backToWorkspace")}
              </button>
            ) : (
              <button type="button" className="text-text underline-offset-4 hover:underline" onClick={onOpenLogin}>
                {t("landing.accountLogin")}
              </button>
            )}
          </div>
        </div>
      </footer>

      <Dialog open={activeCase !== null} onOpenChange={open => { if (!open) setActiveCaseId(null); }}>
        <DialogContent className="grid max-h-[86dvh] w-[min(640px,calc(100%-32px))] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_24px_72px_var(--shadow)]">
          {activeCase && (
            <>
              <div className="flex items-start justify-between gap-3 border-b border-line-soft px-5 py-4 sm:px-6">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <span className="rounded-md bg-elevated px-2 py-0.5 font-medium text-text">{activeCase.kindLabel}</span>
                    <span>{activeCase.badge}</span>
                  </div>
                  <DialogTitle className="mt-1.5 text-lg font-bold leading-snug text-ink">
                    {activeCase.title}
                  </DialogTitle>
                  <DialogDescription className="sr-only">{activeCase.summary}</DialogDescription>
                </div>
                <DialogClose asChild>
                  <Button type="button" variant="ghost" className="h-9 w-9 shrink-0 p-0" aria-label={t("landing.closeShowcase")} tooltip={t("common.close")}>
                    <X size={18} aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>

              <div className="grid gap-4 overflow-y-auto px-5 py-4 sm:px-6">
                <div className="rounded-xl border border-line-soft bg-canvas p-3.5 text-xs">
                  <span className="font-semibold text-muted">{t("landing.creatorPromptLabel")}</span>
                  <p className="mt-1 text-[13px] leading-relaxed text-ink">“{activeCase.prompt}”</p>
                </div>

                {activeCase.preview.type === "research" && (
                  <div className="grid gap-3">
                    <p className="text-[13px] text-muted">{activeCase.preview.scope}</p>
                    {activeCase.preview.angles.map(angle => (
                      <div key={angle.heading} className="rounded-xl border border-line bg-canvas p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-[14px] font-semibold text-ink">{angle.heading}</h4>
                          <span className="rounded-full bg-elevated px-2.5 py-0.5 text-[11px] text-muted">{angle.audience}</span>
                        </div>
                        <p className="mt-2 text-[13px] font-medium text-text">{angle.hook}</p>
                        <p className="mt-1.5 text-xs leading-relaxed text-muted">{angle.reason}</p>
                      </div>
                    ))}
                  </div>
                )}

                {activeCase.preview.type === "draft" && (
                  <div className="grid gap-3">
                    <div className="grid gap-1.5 rounded-xl border border-line bg-canvas p-3.5 text-xs">
                      <span className="font-semibold text-muted">{t("landing.titleDiffLabel")}</span>
                      <div className="rounded bg-red-500/10 px-2.5 py-1 text-red-700 line-through dark:text-red-400">
                        - {activeCase.preview.previousTitle}
                      </div>
                      <div className="rounded bg-emerald-500/10 px-2.5 py-1 text-emerald-700 dark:text-emerald-400">
                        + {activeCase.preview.refinedTitle}
                      </div>
                    </div>
                    <article className="grid gap-2.5 rounded-xl border border-line bg-canvas p-4 text-[14px] leading-[1.8] text-text">
                      {activeCase.preview.body.map(paragraph => (
                        <p key={paragraph}>{paragraph}</p>
                      ))}
                      <div className="mt-1 flex flex-wrap gap-1.5 pt-1 text-xs text-muted">
                        {activeCase.preview.tags.map(tag => (
                          <span key={tag} className="rounded-md bg-elevated px-2 py-0.5 text-text">{tag}</span>
                        ))}
                      </div>
                    </article>
                  </div>
                )}

                {activeCase.preview.type === "cover" && (
                  <div className="grid gap-3">
                    <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl border border-line bg-elevated">
                      <Image src={ART_MAP[activeCase.artKey]} alt={activeCase.title} fill sizes="600px" className="object-cover" />
                    </div>
                    <p className="text-[13px] leading-relaxed text-muted">{activeCase.preview.direction}</p>
                    <div className="grid gap-2.5">
                      {activeCase.preview.candidates.map(candidate => (
                        <div
                          key={candidate.label}
                          className="rounded-xl border border-line bg-canvas p-3.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-text">{candidate.label}</span>
                            {candidate.selected && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium text-on-primary">
                                <Check size={11} aria-hidden="true" /> {t("landing.selectedForEdit")}
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-[14px] font-semibold text-ink">“{candidate.headline}”</p>
                          <p className="mt-1 text-xs text-muted">{candidate.style}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-soft px-5 py-3.5 sm:px-6">
                <Button type="button" variant="outline" onClick={() => setActiveCaseId(null)}>
                  {t("landing.continueBrowsing")}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => {
                    const nextPrompt = activeCase.prompt;
                    setActiveCaseId(null);
                    onSubmitPrompt(nextPrompt);
                  }}
                >
                  {activeCase.ctaLabel}
                  <ArrowRight size={15} aria-hidden="true" />
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
