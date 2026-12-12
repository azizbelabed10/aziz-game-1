import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Compass,
  Copy,
  ImagePlus,
  Loader2,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import type {
  GamingNewsSource,
  GuideAgentMessage,
  GuideAgentSessionState,
  GuideHintPreference,
  MapVisionNavigation,
} from '../types/gaming';
import {
  appendGuideAgentTurn,
  createDefaultGuideAgentState,
  parseBoldMarkdownSegments,
} from '../utils/guideAgent';
import { fetchJsonWithTimeout, isAbortOrTimeoutError } from '../utils/apiClient';
import {
  DEFAULT_VISION_INTERVAL_MS,
  buildLocationTelemetryKey,
  formatMapNavigationMarkdown,
} from '../utils/visionAgents';
import { useVisionFeed } from '../hooks/useVisionFeed';
import { SourceCitations } from './SourceCitations';
import { VisionFeedDock } from './VisionFeedDock';
import { useLanguage } from '../contexts/LanguageContext';

interface GuideAgentPanelProps {
  agentState: GuideAgentSessionState;
  onUpdateState: (next: GuideAgentSessionState) => void;
  playingVoiceId?: string | null;
  loadingVoiceId?: string | null;
  onSpeakText?: (id: string, text: string) => void;
}

const QUICK_AGENT_PROMPTS_EN = [
  {
    label: 'Subtle hint without spoilers',
    prompt: 'Give me a subtle spoiler-free hint for my current area.',
  },
  {
    label: 'Boss loadout & dodge counters',
    prompt: 'Give me a boss counter loadout and phase breakdown using only early/current gear.',
  },
  {
    label: 'Log beaten boss & next step',
    prompt: 'I just cleared my current boss/objective. Log this milestone and suggest what next.',
  },
];

const QUICK_AGENT_PROMPTS_AR = [
  {
    label: 'تلميح خفيف بدون حرق',
    prompt: 'أعطني تلميحاً خفيفاً خالياً من الحرق لمنطقتي الحالية.',
  },
  {
    label: 'عتاد مضاد للزعيم وتوقيت التفادي',
    prompt: 'أعطني عتاداً مضاداً للزعيم وتفصيلاً للمراحل باستخدام العتاد المتاح حالياً فقط.',
  },
  {
    label: 'تسجيل هزيمة زعيم والخطوة التالية',
    prompt: 'لقد هزمت الزعيم / أنهيت الهدف الحالي. سجل هذا الإنجاز واقترح الخطوة التالية.',
  },
];

function renderFormattedText(content: string): React.ReactNode {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5">
      {lines.map((line, lineIdx) => {
        if (!line.trim()) {
          return <div key={lineIdx} className="h-1" />;
        }
        const segments = parseBoldMarkdownSegments(line);
        return (
          <p key={lineIdx} className="leading-relaxed">
            {segments.map((seg, segIdx) =>
              seg.bold ? (
                <strong key={segIdx} className="font-semibold text-white">
                  {seg.text}
                </strong>
              ) : (
                <React.Fragment key={segIdx}>{seg.text}</React.Fragment>
              )
            )}
          </p>
        );
      })}
    </div>
  );
}

export const GuideAgentPanel: React.FC<GuideAgentPanelProps> = ({
  agentState,
  onUpdateState,
  playingVoiceId,
  loadingVoiceId,
  onSpeakText,
}) => {
  const { language, t } = useLanguage();
  const isAr = language === 'ar';
  const [promptInput, setPromptInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [visionIntervalMs, setVisionIntervalMs] = useState<number>(DEFAULT_VISION_INTERVAL_MS);
  const [latestMapNav, setLatestMapNav] = useState<MapVisionNavigation | null>(null);
  const [mapVisionNote, setMapVisionNote] = useState<string | null>(null);

  const hintModeOptions: { id: GuideHintPreference; label: string }[] = [
    { id: 'auto', label: t.autoMode },
    { id: 'hint', label: t.hintMode },
    { id: 'walkthrough', label: t.walkthroughMode },
  ];
  const quickAgentPrompts = isAr ? QUICK_AGENT_PROMPTS_AR : QUICK_AGENT_PROMPTS_EN;

  // Screenshot upload state
  const [attachedImageBase64, setAttachedImageBase64] = useState('');
  const [attachedMimeType, setAttachedMimeType] = useState('image/png');
  const [attachedPreviewUrl, setAttachedPreviewUrl] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const lastLocationKeyRef = useRef<string>('');
  const agentStateRef = useRef(agentState);
  agentStateRef.current = agentState;
  const prevMsgCountRef = useRef(agentState.messages.length);

  useEffect(() => {
    const msgIncreased = agentState.messages.length > prevMsgCountRef.current;
    prevMsgCountRef.current = agentState.messages.length;
    if (msgIncreased || isSending) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [agentState.messages.length, isSending]);

  const mapVision = useVisionFeed<MapVisionNavigation>({
    intervalMs: visionIntervalMs,
    analyzeFrame: async (frame) => {
      try {
        const { res, data } = await fetchJsonWithTimeout<
          MapVisionNavigation & { error?: string }
        >('/api/vision/map-navigate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            frameBase64: frame.base64,
            mimeType: frame.mimeType,
            sourceType: frame.sourceType,
            gameTitle: agentStateRef.current.gameTitle,
            hintPreference: agentStateRef.current.hintPreference,
          }),
        });
        if (!res.ok) {
          throw new Error(
            data.error ||
              (isAr ? 'تعذر تحليل إطار الخريطة أو الموقع.' : 'Unable to analyze map or location frame.')
          );
        }
        return data;
      } catch (err) {
        if (isAbortOrTimeoutError(err)) {
          throw new Error(
            isAr ? 'انتهت مهلة فحص الخريطة — ستتم إعادة المحاولة.' : 'Map scan timed out — retrying next cycle.'
          );
        }
        throw err;
      }
    },
    onResult: (nav, frame) => {
      if (!nav.mapOrLocationDetected || !nav.regionName) {
        setMapVisionNote(
          isAr
            ? 'جارٍ فحص البث — لم يتم رصد خريطة أو معلم واضح بعد.'
            : 'Scanning feed — no readable map, minimap, or landmark detected yet.'
        );
        return;
      }

      setMapVisionNote(null);
      setLatestMapNav(nav);

      const locKey = buildLocationTelemetryKey(nav.regionName, nav.subAreaLandmark);
      const shouldAppend =
        frame.sourceType === 'image' || locKey !== lastLocationKeyRef.current;
      lastLocationKeyRef.current = locKey;

      const current = agentStateRef.current;
      const locationLabel = nav.subAreaLandmark
        ? `${nav.regionName} — ${nav.subAreaLandmark}`
        : nav.regionName;

      const autoMsg: GuideAgentMessage = {
        id: `ga-vision-${Date.now()}`,
        role: 'agent',
        content: formatMapNavigationMarkdown(nav),
        suggestedNextStep: nav.structuralNavigation[0] || undefined,
        timestamp: nav.scannedAt || new Date().toISOString(),
      };

      onUpdateState({
        ...current,
        gameTitle: current.gameTitle.trim() ? current.gameTitle : nav.gameTitle,
        currentProgress: locationLabel || current.currentProgress,
        messages: shouldAppend ? [...current.messages, autoMsg] : current.messages,
        updatedAt: new Date().toISOString(),
      });
    },
  });

  const handleAttachFile = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg(
        isAr ? 'أرفق لقطة شاشة صالحة بصيغة PNG أو JPEG أو WebP.' : 'Attach a valid PNG, JPEG, or WebP screenshot.'
      );
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setErrorMsg(
        isAr ? 'يجب أن يكون حجم اللقطة أقل من 6 ميجابايت.' : 'Screenshot must be under 6 MB.'
      );
      return;
    }

    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return;
      setAttachedPreviewUrl(dataUrl);
      setAttachedMimeType(file.type || 'image/png');
      setAttachedImageBase64(dataUrl.slice(commaIdx + 1));
    };
    reader.readAsDataURL(file);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          handleAttachFile(file);
          return;
        }
      }
    }
  };

  const clearAttachment = () => {
    setAttachedImageBase64('');
    setAttachedPreviewUrl('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleCopy = async (id: string, text: string) => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok && typeof document !== 'undefined') {
      try {
        const el = document.createElement('textarea');
        el.value = text;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        ok = document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 2000);
    }
  };

  const sendToAgent = async (overrideText?: string) => {
    const text = (overrideText ?? promptInput).trim();
    const hasImg = Boolean(attachedImageBase64);
    if ((!text && !hasImg) || isSending) return;

    setErrorMsg(null);
    if (!overrideText) setPromptInput('');

    const imageBase64ToSend = attachedImageBase64;
    const imageMimeToSend = attachedMimeType;
    const previewToShow = attachedPreviewUrl;
    clearAttachment();

    const userMsg: GuideAgentMessage = {
      id: `ga-user-${Date.now()}`,
      role: 'user',
      content:
        text ||
        (isAr
          ? 'حلل لقطة شاشة اللعبة هذه وأرشدني دون حرق.'
          : 'Analyze this game screenshot and guide me without spoilers.'),
      imagePreviewUrl: previewToShow || undefined,
      timestamp: new Date().toISOString(),
    };

    setIsSending(true);
    try {
      const { res, data } = await fetchJsonWithTimeout<{
        error?: string;
        replyText?: string;
        milestoneCompleted?: string;
        suggestedNextStep?: string;
        needsProgressCheck?: boolean;
        kind?: string;
        isOffTopic?: boolean;
        detectedGame?: string;
        detectedProgress?: string;
        sources?: GamingNewsSource[];
      }>('/api/guide-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          gameTitle: agentState.gameTitle,
          currentProgress: agentState.currentProgress,
          hintPreference: agentState.hintPreference,
          milestones: agentState.milestones,
          history: agentState.messages.slice(-4).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          imageBase64: imageBase64ToSend || undefined,
          imageMimeType: imageBase64ToSend ? imageMimeToSend : undefined,
        }),
      });

      if (!res.ok) {
        setErrorMsg(
          data.error ||
            (isAr ? 'تعذر الوصول إلى ميلينا حالياً.' : 'Unable to reach Melina right now.')
        );
        return;
      }

      const agentMsg: GuideAgentMessage = {
        id: `ga-agent-${Date.now()}`,
        role: 'agent',
        content:
          data.replyText ||
          (isAr
            ? 'أخبرني بـ **اسم اللعبة** و**تقدمك الحالي** لنبدأ.'
            : 'Tell me your **Game Title** and **current progress** to begin.'),
        milestoneCompleted: data.milestoneCompleted || undefined,
        suggestedNextStep: data.suggestedNextStep || undefined,
        needsProgressCheck: Boolean(data.needsProgressCheck),
        sources: Array.isArray(data.sources) ? data.sources : undefined,
        isRefusal: data.kind === 'refusal' || Boolean(data.isOffTopic),
        timestamp: new Date().toISOString(),
      };

      const nextState = appendGuideAgentTurn(agentState, userMsg, agentMsg, {
        detectedGame: data.detectedGame,
        detectedProgress: data.detectedProgress,
        milestoneCompleted: data.milestoneCompleted,
      });
      onUpdateState(nextState);
    } catch (err) {
      setErrorMsg(
        isAbortOrTimeoutError(err)
          ? isAr
            ? 'انتهت مهلة ميلينا — يرجى المحاولة مجدداً.'
            : 'Melina timed out — please retry.'
          : isAr
          ? 'خطأ في الشبكة أثناء التواصل مع ميلينا.'
          : 'Network error reaching Melina.'
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendToAgent();
  };

  return (
    <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[328px_1fr] lg:items-start">
      {/* Spoiler Shield & Session State Sidebar */}
      <aside
        aria-label={t.spoilerShieldProgress}
        className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
            <h2 className="font-display text-sm font-semibold text-white">
              {t.spoilerShieldProgress}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onUpdateState(createDefaultGuideAgentState())}
            aria-label={t.reset}
            title={t.reset}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.reset}</span>
          </button>
        </div>

        <div className="mt-4 space-y-3.5">
          <div>
            <label
              htmlFor="guide-agent-game"
              className="block text-xs font-medium text-slate-300"
            >
              {t.gameTitle}
            </label>
            <input
              id="guide-agent-game"
              type="text"
              value={agentState.gameTitle}
              onChange={(e) =>
                onUpdateState({
                  ...agentState,
                  gameTitle: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
              placeholder={isAr ? 'مثال: Elden Ring أو Hollow Knight' : 'e.g. Elden Ring, Hollow Knight'}
              className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none sm:text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="guide-agent-progress"
              className="block text-xs font-medium text-slate-300"
            >
              {t.currentChapterArea}
            </label>
            <input
              id="guide-agent-progress"
              type="text"
              value={agentState.currentProgress}
              onChange={(e) =>
                onUpdateState({
                  ...agentState,
                  currentProgress: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
              placeholder={
                isAr ? 'مثال: دخلت للتو قلعة Stormveil' : 'e.g. Just entered Stormveil Castle'
              }
              className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none sm:text-sm"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-300">
              {t.hintPreference}
            </span>
            <div
              role="group"
              aria-label={t.hintPreference}
              className="mt-1.5 flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#090B10] p-1"
            >
              {hintModeOptions.map((opt) => {
                const active = agentState.hintPreference === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onUpdateState({
                        ...agentState,
                        hintPreference: opt.id,
                        updatedAt: new Date().toISOString(),
                      })
                    }
                    className={`min-h-[36px] flex-1 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#182232] text-[#00D4FF]'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tracked Session Milestones */}
          <div className="border-t border-white/[0.08] pt-3">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span className="font-medium">{t.loggedMilestones}</span>
              <span className="font-mono text-slate-400 tabular-nums">
                {agentState.milestones.length}
              </span>
            </div>

            {agentState.milestones.length === 0 ? (
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
                {isAr
                  ? 'اذكر الزعماء المهزومين أو المهام المكتملة — تسجلها ميلينا تلقائياً.'
                  : 'Mention beaten bosses, cleared quests, or found items—the agent tracks them automatically.'}
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {agentState.milestones.map((milestone, idx) => (
                  <li
                    key={`${milestone}-${idx}`}
                    className="flex items-start justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#090B10] px-2.5 py-2 text-xs text-slate-200"
                  >
                    <span className="flex items-start gap-1.5">
                      <CheckCircle2
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10B981]"
                        aria-hidden="true"
                      />
                      <span>{milestone}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateState({
                          ...agentState,
                          milestones: agentState.milestones.filter((_, i) => i !== idx),
                        })
                      }
                      aria-label={`${t.remove} ${milestone}`}
                      className="text-slate-500 hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </aside>

      {/* Live Guide Agent Conversation Feed */}
      <div className="flex min-w-0 flex-col rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              {agentState.gameTitle.trim()
                ? isAr
                  ? `ميلينا — مرشدة ${agentState.gameTitle}`
                  : `Melina — ${agentState.gameTitle} Guide`
                : t.melinaTitle}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {agentState.currentProgress.trim()
                ? isAr
                  ? `درع الحرق عند: ${agentState.currentProgress}`
                  : `Spoiler Shield at: ${agentState.currentProgress}`
                : t.melinaSubtitle}
            </p>
          </div>
        </div>

        {/* Autonomous Spatial Map & Landmark Navigation Vision */}
        <div className="mt-3 space-y-3">
          <VisionFeedDock
            title={t.melinaVisionTitle}
            subtitle={t.melinaVisionSubtitle}
            accent="emerald"
            videoRef={mapVision.videoRef}
            sourceType={mapVision.sourceType}
            status={mapVision.status}
            isPaused={mapVision.isPaused}
            isAnalyzing={mapVision.isAnalyzing}
            scanCount={mapVision.scanCount}
            lastScannedAt={mapVision.lastScannedAt}
            lastPreviewUrl={mapVision.lastPreviewUrl}
            errorMsg={mapVision.errorMsg}
            intervalMs={visionIntervalMs}
            onChangeIntervalMs={setVisionIntervalMs}
            onStartScreen={() => void mapVision.startScreenFeed()}
            onStartCamera={() => void mapVision.startCameraFeed()}
            onUploadFrame={(file) => void mapVision.analyzeUploadedFile(file)}
            onScanNow={() => void mapVision.scanNow()}
            onTogglePause={mapVision.togglePause}
            onStop={mapVision.stopFeed}
            onClearError={mapVision.clearError}
            testIdPrefix="melina-vision"
          />

          {mapVisionNote && (
            <p className="px-1 text-[11px] text-slate-400">{mapVisionNote}</p>
          )}

          {latestMapNav && latestMapNav.mapOrLocationDetected && (
            <section
              data-testid="melina-map-navigation-card"
              aria-label={t.spatialMapTitle}
              className="rounded-xl border border-[#10B981]/35 bg-[#090B10] p-3.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
                <div className="font-display text-sm font-semibold text-white">
                  {latestMapNav.regionName}
                  {latestMapNav.subAreaLandmark ? ` — ${latestMapNav.subAreaLandmark}` : ''}
                </div>
                {latestMapNav.gameTitle && (
                  <span className="font-mono text-[11px] text-[#10B981]">
                    {latestMapNav.gameTitle}
                  </span>
                )}
              </div>

              {latestMapNav.playerPositionSummary && (
                <p className="mt-2 text-slate-300">{latestMapNav.playerPositionSummary}</p>
              )}

              {latestMapNav.structuralNavigation.length > 0 && (
                <div className="mt-2.5">
                  <div className="text-[11px] font-semibold text-[#00D4FF]">
                    {t.walkthroughDirectivesLabel}
                  </div>
                  <ol className="mt-1 list-decimal space-y-1 ps-4 text-slate-200">
                    {latestMapNav.structuralNavigation.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ol>
                </div>
              )}

              {latestMapNav.nearbyPointsOfInterest.length > 0 && (
                <div className="mt-2.5">
                  <div className="text-[11px] font-semibold text-[#10B981]">
                    {t.nearbyPoisLabel}
                  </div>
                  <div className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {latestMapNav.nearbyPointsOfInterest.map((poi, idx) => (
                      <div
                        key={`${poi.name}-${idx}`}
                        className="rounded-lg border border-white/[0.06] bg-[#11151E] px-2.5 py-1.5"
                      >
                        <span className="font-medium text-white">{poi.name}</span>
                        <span className="text-slate-400">
                          {' '}
                          · {poi.category}
                          {poi.direction ? ` (${poi.direction})` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>

        {/* Messages */}
        <div aria-live="polite" className="mt-4 max-h-[460px] space-y-4 overflow-y-auto pe-1">
          {agentState.messages.map((msg) => {
            const isUser = msg.role === 'user';
            const voiceId = `guide-agent-${msg.id}`;
            const isPlayingThis = playingVoiceId === voiceId;
            const isLoadingThis = loadingVoiceId === voiceId;
            const isCopied = copiedId === msg.id;
            const displayContent = msg.id === 'guide-agent-welcome' ? t.melinaWelcome : msg.content;

            if (isUser) {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[88%] space-y-2 rounded-2xl rounded-ee-sm border border-[#00D4FF]/25 bg-[#122030] px-4 py-3 text-sm text-white sm:max-w-[78%]">
                    {msg.imagePreviewUrl && (
                      <img
                        src={msg.imagePreviewUrl}
                        alt={isAr ? 'لقطة شاشة مرفقة' : 'Uploaded game screenshot'}
                        className="max-h-44 w-auto rounded-lg border border-white/10 object-contain"
                      />
                    )}
                    <p className="leading-relaxed">{displayContent}</p>
                  </div>
                </div>
              );
            }

            if (msg.isRefusal) {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div
                    data-testid="guide-agent-refusal"
                    className="max-w-[88%] rounded-2xl rounded-es-sm border border-amber-500/35 bg-[#16130E] px-4 py-3 text-sm font-medium text-amber-100 sm:max-w-[78%]"
                  >
                    {displayContent}
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex justify-start">
                <div className="w-full max-w-[96%] rounded-2xl rounded-es-sm border border-white/[0.08] bg-[#090B10] p-4 text-sm text-slate-200 sm:max-w-[92%]">
                  {renderFormattedText(displayContent)}

                  {msg.milestoneCompleted && (
                    <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#10B981]/35 bg-[#0D1A17] px-3 py-2 text-xs text-[#10B981]">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        {isAr ? 'تم تسجيل الإنجاز: ' : 'Milestone logged: '}
                        {msg.milestoneCompleted}
                      </span>
                    </div>
                  )}

                  {msg.suggestedNextStep && (
                    <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-white/[0.07] bg-[#11151E] px-3 py-2 text-xs text-slate-300">
                      <Compass className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00D4FF]" aria-hidden="true" />
                      <span>
                        <strong className="font-semibold text-white">
                          {isAr ? 'الخطوة المنطقية التالية: ' : 'Next logical step: '}
                        </strong>
                        {msg.suggestedNextStep}
                      </span>
                    </div>
                  )}

                  <SourceCitations sources={msg.sources} accentColor="cyan" />

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {onSpeakText && (
                      <button
                        type="button"
                        onClick={() => onSpeakText(voiceId, displayContent.replace(/\*\*/g, ''))}
                        aria-label={isPlayingThis ? t.stopAudio : t.listen}
                        className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isPlayingThis
                            ? 'border-[#00D4FF]/50 bg-[#00D4FF]/15 text-[#00D4FF]'
                            : 'border-white/10 bg-[#11151E] text-slate-300 hover:border-[#00D4FF]/40 hover:text-white'
                        }`}
                      >
                        {isLoadingThis ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00D4FF]" aria-hidden="true" />
                            <span>{t.generatingAudio}</span>
                          </>
                        ) : isPlayingThis ? (
                          <>
                            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                            <span>{t.stopAudio}</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3.5 w-3.5 text-[#00D4FF]" aria-hidden="true" />
                            <span>{t.listen}</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopy(msg.id, displayContent.replace(/\*\*/g, ''))}
                      aria-label={t.copy}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#11151E] px-3 text-xs font-medium text-slate-300 hover:border-[#00D4FF]/40 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isCopied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                          <span className="text-[#10B981]">{t.copied}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                          <span>{t.copy}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          {isSending && (
            <div className="flex justify-start">
              <div className="rounded-2xl rounded-es-sm border border-white/[0.08] bg-[#090B10] px-4 py-3 text-xs font-medium text-slate-300">
                {isAr
                  ? 'جارٍ تحليل المرحلة والتحقق من درع الحرق...'
                  : 'Analyzing stage & checking spoiler shield...'}
              </div>
            </div>
          )}

          <div ref={feedEndRef} />
        </div>

        {/* Quick Prompts */}
        {agentState.messages.length <= 1 && !isSending && (
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {quickAgentPrompts.map((qp) => (
              <button
                key={qp.label}
                type="button"
                onClick={() => void sendToAgent(qp.prompt)}
                className="min-h-[44px] rounded-xl border border-white/[0.08] bg-[#090B10] px-3 py-2 text-start text-xs font-medium text-slate-200 transition-colors hover:border-[#00D4FF]/40 hover:text-white cursor-pointer"
              >
                {qp.label}
              </button>
            ))}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-rose-500/40 bg-[#1B1014] px-3.5 py-2.5 text-xs text-rose-200"
          >
            {errorMsg}
          </div>
        )}

        {/* Attached Screenshot Preview */}
        {attachedPreviewUrl && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-[#00D4FF]/35 bg-[#090B10] p-2.5">
            <div className="flex items-center gap-3">
              <img
                src={attachedPreviewUrl}
                alt={isAr ? 'معاينة اللقطة المرفقة' : 'Attached screenshot preview'}
                className="h-12 w-16 rounded-lg object-cover"
              />
              <span className="text-xs text-slate-300">
                {isAr
                  ? 'تم إرفاق اللقطة لتحليل الواجهة واللغز'
                  : 'Screenshot attached for visual UI & puzzle analysis'}
              </span>
            </div>
            <button
              type="button"
              onClick={clearAttachment}
              aria-label={t.remove}
              className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Prompt Input & Screenshot Upload */}
        <form
          onSubmit={handleSubmit}
          className="mt-4 flex items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#090B10] p-1.5"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            aria-label={isAr ? 'رفع لقطة شاشة للعبة' : 'Upload game screenshot'}
            onChange={(e) => handleAttachFile(e.target.files?.[0])}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label={isAr ? 'إرفاق لقطة شاشة' : 'Attach game screenshot'}
            title={isAr ? 'إرفاق أو لصق لقطة شاشة للتحليل' : 'Attach or paste screenshot for UI/puzzle analysis'}
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#11151E] text-slate-300 transition-colors hover:border-[#00D4FF]/40 hover:text-[#00D4FF] cursor-pointer"
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
          </button>

          <label htmlFor="guide-agent-prompt-input" className="sr-only">
            {t.askMelina}
          </label>
          <input
            id="guide-agent-prompt-input"
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onPaste={handlePaste}
            placeholder={t.melinaInputPlaceholder}
            disabled={isSending}
            className="min-h-[44px] min-w-0 flex-1 bg-transparent px-2 text-sm text-white placeholder:text-slate-500 focus:outline-none disabled:opacity-60"
          />

          <button
            type="submit"
            disabled={(!promptInput.trim() && !attachedImageBase64) || isSending}
            aria-label={t.send}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#00D4FF] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#38DFFF] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">{t.send}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
