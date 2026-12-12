import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crosshair,
  Loader2,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  Swords,
  Volume2,
} from 'lucide-react';
import type {
  BossCoachMessage,
  BossCoachSessionState,
  BossPhaseCap,
  BossVisionAnalysis,
  GamingNewsSource,
} from '../types/gaming';
import {
  appendBossCoachTurn,
  createDefaultBossCoachState,
  formatCoachLines,
  parseCoachInlineSegments,
} from '../utils/bossCoach';
import { fetchJsonWithTimeout, isAbortOrTimeoutError } from '../utils/apiClient';
import {
  DEFAULT_VISION_INTERVAL_MS,
  buildBossTelemetryKey,
  formatBossAnalysisMarkdown,
} from '../utils/visionAgents';
import { useVisionFeed } from '../hooks/useVisionFeed';
import { SourceCitations } from './SourceCitations';
import { VisionFeedDock } from './VisionFeedDock';
import { useLanguage } from '../contexts/LanguageContext';

interface BossCoachPanelProps {
  coachState: BossCoachSessionState;
  onUpdateState: (next: BossCoachSessionState) => void;
  playingVoiceId?: string | null;
  loadingVoiceId?: string | null;
  onSpeakText?: (id: string, text: string) => void;
}

const PHASE_OPTIONS_EN: { id: BossPhaseCap; label: string }[] = [
  { id: 'phase1', label: 'Phase 1' },
  { id: 'phase2', label: 'Phase 2' },
  { id: 'full', label: 'Full Fight' },
];

const QUICK_CALLOUTS_EN = [
  {
    label: 'Death-diagnosis callout',
    prompt: 'I keep getting one-shot by a sweeping combo—give me the telegraph, exact dodge counter, and safe punish window.',
  },
  {
    label: 'Optimize current gear only',
    prompt: 'Optimize my strategy using ONLY my listed current gear—tell me what to swap or equip without late-game farming.',
  },
  {
    label: 'Full fight breakdown',
    prompt: 'Give me a full fight breakdown across all phases with quick prep and #1 survival rule.',
  },
];

const QUICK_CALLOUTS_AR = [
  {
    label: 'تشخيص سبب الخسارة',
    prompt: 'أموت بضربة واحدة من سلسلة هجمات سريعة — أعطني إشارة الهجوم وتوقيت المراوغة الدقيق ونافذة العقاب الآمنة.',
  },
  {
    label: 'تحسين عتادي الحالي فقط',
    prompt: 'حسّن استراتيجيتي باستخدام عتادي الحالي المدرج فقط — أخبرني بما أبدله أو أجهزه دون فارم متأخر.',
  },
  {
    label: 'تحليل القتال بالكامل',
    prompt: 'أعطني تحليلاً شاملاً للقتال عبر كل المراحل مع التحضير السريع وأهم قاعدة للبقاء.',
  },
];

function renderCoachText(content: string): React.ReactNode {
  const lines = formatCoachLines(content);
  return (
    <div className="space-y-2">
      {lines.map((line, lineIdx) => {
        if (!line.trim()) {
          return <div key={lineIdx} className="h-1" />;
        }
        const segments = parseCoachInlineSegments(line);
        return (
          <p key={lineIdx} className="leading-relaxed">
            {segments.map((seg, segIdx) =>
              seg.bold ? (
                <strong key={segIdx} className="font-semibold text-white">
                  {seg.text}
                </strong>
              ) : seg.italic ? (
                <em key={segIdx} className="not-italic font-medium text-[#00D4FF]">
                  {seg.text}
                </em>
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

export const BossCoachPanel: React.FC<BossCoachPanelProps> = ({
  coachState,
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
  const [latestBossAnalysis, setLatestBossAnalysis] = useState<BossVisionAnalysis | null>(null);
  const [visionStatusNote, setVisionStatusNote] = useState<string | null>(null);

  const phaseOptions: { id: BossPhaseCap; label: string }[] = isAr
    ? [
        { id: 'phase1', label: t.phase1 },
        { id: 'phase2', label: t.phase2 },
        { id: 'full', label: t.fullFight },
      ]
    : PHASE_OPTIONS_EN;
  const quickCallouts = isAr ? QUICK_CALLOUTS_AR : QUICK_CALLOUTS_EN;

  const lastBossKeyRef = useRef<string>('');
  const coachStateRef = useRef(coachState);
  coachStateRef.current = coachState;
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef(coachState.messages.length);

  useEffect(() => {
    const msgIncreased = coachState.messages.length > prevMsgCountRef.current;
    prevMsgCountRef.current = coachState.messages.length;
    if (msgIncreased || isSending) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [coachState.messages.length, isSending]);

  const bossVision = useVisionFeed<BossVisionAnalysis>({
    intervalMs: visionIntervalMs,
    analyzeFrame: async (frame) => {
      try {
        const { res, data } = await fetchJsonWithTimeout<
          BossVisionAnalysis & { error?: string }
        >('/api/vision/boss-analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            frameBase64: frame.base64,
            mimeType: frame.mimeType,
            sourceType: frame.sourceType,
            currentGear: coachStateRef.current.currentGear,
          }),
        });
        if (!res.ok) {
          throw new Error(
            data.error ||
              (isAr ? 'تعذر تحليل إطار مواجهة الزعيم.' : 'Unable to analyze boss encounter frame.')
          );
        }
        return data;
      } catch (err) {
        if (isAbortOrTimeoutError(err)) {
          throw new Error(
            isAr
              ? 'انتهت مهلة فحص القتال — ستتم إعادة المحاولة.'
              : 'Boss fight scan timed out — retrying next cycle.'
          );
        }
        throw err;
      }
    },
    onResult: (analysis, frame) => {
      if (!analysis.bossDetected || !analysis.bossName) {
        setVisionStatusNote(
          isAr
            ? 'جارٍ فحص البث — لم يتم رصد شريط صحة زعيم أو مواجهة بعد.'
            : 'Scanning feed — no boss health bar or encounter detected yet.'
        );
        return;
      }

      setVisionStatusNote(null);
      setLatestBossAnalysis(analysis);

      const telemetryKey = buildBossTelemetryKey(
        analysis.bossName,
        analysis.gameTitle,
        analysis.detectedPhase
      );

      const current = coachStateRef.current;
      const shouldAppendMessage =
        frame.sourceType === 'image' || telemetryKey !== lastBossKeyRef.current;
      lastBossKeyRef.current = telemetryKey;

      const autoMsg: BossCoachMessage = {
        id: `bc-vision-${Date.now()}`,
        role: 'agent',
        content: formatBossAnalysisMarkdown(analysis),
        phaseUsed: current.reachedPhase,
        timestamp: analysis.scannedAt || new Date().toISOString(),
      };

      onUpdateState({
        ...current,
        bossName: analysis.bossName || current.bossName,
        gameTitle: analysis.gameTitle || current.gameTitle,
        messages: shouldAppendMessage ? [...current.messages, autoMsg] : current.messages,
        updatedAt: new Date().toISOString(),
      });
    },
  });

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

  const sendCallout = async (overrideText?: string) => {
    const text = (overrideText ?? promptInput).trim();
    if (!text || isSending) return;

    setErrorMsg(null);
    if (!overrideText) setPromptInput('');

    const userMsg: BossCoachMessage = {
      id: `bc-user-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };

    setIsSending(true);
    try {
      const { res, data } = await fetchJsonWithTimeout<{
        error?: string;
        replyText?: string;
        phaseUsed?: BossPhaseCap;
        isDeathDiagnosis?: boolean;
        kind?: string;
        isOffTopic?: boolean;
        detectedBoss?: string;
        detectedGame?: string;
        sources?: GamingNewsSource[];
      }>('/api/boss-coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          bossName: coachState.bossName,
          gameTitle: coachState.gameTitle,
          reachedPhase: coachState.reachedPhase,
          currentGear: coachState.currentGear,
          history: coachState.messages.slice(-4).map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });

      if (!res.ok) {
        setErrorMsg(
          data.error ||
            (isAr ? 'تعذر الوصول إلى ميمير حالياً.' : 'Unable to reach Mimir right now.')
        );
        return;
      }

      const agentMsg: BossCoachMessage = {
        id: `bc-agent-${Date.now()}`,
        role: 'agent',
        content:
          data.replyText ||
          (isAr
            ? 'اذكر اسم الزعيم وأخبرني بأي هجمة أصابتك.'
            : 'Name a boss and tell me what attack hit you.'),
        phaseUsed: data.phaseUsed,
        isDeathDiagnosis: Boolean(data.isDeathDiagnosis),
        sources: Array.isArray(data.sources) ? data.sources : undefined,
        isRefusal: data.kind === 'refusal' || Boolean(data.isOffTopic),
        timestamp: new Date().toISOString(),
      };

      const nextState = appendBossCoachTurn(coachState, userMsg, agentMsg, {
        detectedBoss: data.detectedBoss,
        detectedGame: data.detectedGame,
        isDeathDiagnosis: Boolean(data.isDeathDiagnosis),
      });
      onUpdateState(nextState);
    } catch (err) {
      setErrorMsg(
        isAbortOrTimeoutError(err)
          ? isAr
            ? 'انتهت مهلة ميمير — يرجى المحاولة مجدداً.'
            : 'Mimir timed out — please retry.'
          : isAr
          ? 'خطأ في الشبكة أثناء التواصل مع ميمير.'
          : 'Network error reaching Mimir.'
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendCallout();
  };

  return (
    <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[328px_1fr] lg:items-start">
      {/* Phase-Locked Spoiler Shield & Gear Sidebar */}
      <aside
        aria-label={t.fightLockGear}
        className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-2">
            <Crosshair className="h-4 w-4 text-[#00D4FF]" aria-hidden="true" />
            <h2 className="font-display text-sm font-semibold text-white">
              {t.fightLockGear}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onUpdateState(createDefaultBossCoachState())}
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
              htmlFor="boss-coach-boss"
              className="block text-xs font-medium text-slate-300"
            >
              {t.targetBoss}
            </label>
            <input
              id="boss-coach-boss"
              type="text"
              value={coachState.bossName}
              onChange={(e) =>
                onUpdateState({
                  ...coachState,
                  bossName: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
              placeholder={isAr ? 'مثال: Malenia أو Nightmare King Grimm' : 'e.g. Malenia, Nightmare King Grimm'}
              className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none sm:text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="boss-coach-game"
              className="block text-xs font-medium text-slate-300"
            >
              {t.gameTitle}
            </label>
            <input
              id="boss-coach-game"
              type="text"
              value={coachState.gameTitle}
              onChange={(e) =>
                onUpdateState({
                  ...coachState,
                  gameTitle: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
              placeholder={isAr ? 'مثال: Elden Ring أو Hollow Knight' : 'e.g. Elden Ring, Hollow Knight'}
              className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none sm:text-sm"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-300">
              {t.spoilerShield}
            </span>
            <div
              role="group"
              aria-label={t.spoilerShield}
              className="mt-1.5 flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#090B10] p-1"
            >
              {phaseOptions.map((opt) => {
                const active = coachState.reachedPhase === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onUpdateState({
                        ...coachState,
                        reachedPhase: opt.id,
                        updatedAt: new Date().toISOString(),
                      })
                    }
                    className={`min-h-[36px] flex-1 rounded-lg px-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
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

          <div>
            <label
              htmlFor="boss-coach-gear"
              className="block text-xs font-medium text-slate-300"
            >
              {t.currentGearBuild}
            </label>
            <textarea
              id="boss-coach-gear"
              rows={3}
              value={coachState.currentGear}
              onChange={(e) =>
                onUpdateState({
                  ...coachState,
                  currentGear: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
              placeholder={
                isAr
                  ? 'مثال: Uchigatana +14، درع متوسط، 30 Vigor (دون فارم متأخر)'
                  : 'e.g. +14 Uchigatana, Medium Shield, 30 Vigor (no late-game farming)'
              }
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#090B10] p-3 text-xs leading-relaxed text-white placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between border-t border-white/[0.08] pt-3 text-xs text-slate-400 tabular-nums">
            <span>{t.deathCallsLogged}</span>
            <span className="font-mono font-semibold text-[#10B981]">
              {coachState.attemptsLogged} {isAr ? 'مسجلة' : 'logged'}
            </span>
          </div>
        </div>
      </aside>

      {/* Coaching Callout Feed */}
      <div className="flex min-w-0 flex-col rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              {coachState.bossName.trim()
                ? isAr
                  ? `ميمير — مدرب قتال ${coachState.bossName}`
                  : `Mimir — ${coachState.bossName} Coach`
                : t.mimirTitle}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {coachState.reachedPhase === 'phase1'
                ? isAr
                  ? 'درع الحرق: ميكانيكيات المرحلة 1 فقط'
                  : 'Spoiler Shield: Phase 1 mechanics only'
                : coachState.reachedPhase === 'phase2'
                ? isAr
                  ? 'درع الحرق: المراحل 1–2 مفتوحة'
                  : 'Spoiler Shield: Phases 1–2 unlocked'
                : isAr
                ? 'تحليل القتال متعدد المراحل مفتوح بالكامل'
                : 'Full multi-phase fight breakdown unlocked'}
            </p>
          </div>
        </div>

        {/* Autonomous Boss Fight Vision Analyzer */}
        <div className="mt-3 space-y-3">
          <VisionFeedDock
            title={t.mimirVisionTitle}
            subtitle={t.mimirVisionSubtitle}
            accent="cyan"
            videoRef={bossVision.videoRef}
            sourceType={bossVision.sourceType}
            status={bossVision.status}
            isPaused={bossVision.isPaused}
            isAnalyzing={bossVision.isAnalyzing}
            scanCount={bossVision.scanCount}
            lastScannedAt={bossVision.lastScannedAt}
            lastPreviewUrl={bossVision.lastPreviewUrl}
            errorMsg={bossVision.errorMsg}
            intervalMs={visionIntervalMs}
            onChangeIntervalMs={setVisionIntervalMs}
            onStartScreen={() => void bossVision.startScreenFeed()}
            onStartCamera={() => void bossVision.startCameraFeed()}
            onUploadFrame={(file) => void bossVision.analyzeUploadedFile(file)}
            onScanNow={() => void bossVision.scanNow()}
            onTogglePause={bossVision.togglePause}
            onStop={bossVision.stopFeed}
            onClearError={bossVision.clearError}
            testIdPrefix="mimir-vision"
          />

          {visionStatusNote && (
            <p className="px-1 text-[11px] text-slate-400">{visionStatusNote}</p>
          )}

          {latestBossAnalysis && latestBossAnalysis.bossDetected && (
            <section
              data-testid="mimir-autonomous-analysis-card"
              aria-label={t.automatedBossCounterTitle}
              className="rounded-xl border border-[#00D4FF]/35 bg-[#090B10] p-3.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
                <div className="font-display text-sm font-semibold text-white">
                  {latestBossAnalysis.bossName}
                  {latestBossAnalysis.gameTitle ? (
                    <span className="ms-2 font-sans text-xs font-normal text-slate-400">
                      · {latestBossAnalysis.gameTitle}
                    </span>
                  ) : null}
                </div>
                <span className="font-mono text-[11px] text-[#00D4FF]">
                  {latestBossAnalysis.detectedPhase} · {latestBossAnalysis.threatLevel}
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {latestBossAnalysis.weaknesses.length > 0 && (
                  <div className="rounded-lg border border-[#10B981]/25 bg-[#0D1A17] px-3 py-2">
                    <div className="text-[11px] font-semibold text-[#10B981]">
                      {t.weaknessesLabel}
                    </div>
                    <div className="mt-0.5 text-slate-100">
                      {latestBossAnalysis.weaknesses.join(', ')}
                    </div>
                  </div>
                )}
                {latestBossAnalysis.resistances.length > 0 && (
                  <div className="rounded-lg border border-amber-500/25 bg-[#16130E] px-3 py-2">
                    <div className="text-[11px] font-semibold text-amber-300">
                      {t.resistancesLabel}
                    </div>
                    <div className="mt-0.5 text-slate-200">
                      {latestBossAnalysis.resistances.join(', ')}
                    </div>
                  </div>
                )}
              </div>

              {latestBossAnalysis.immediateCounterStrategy && (
                <p className="mt-2.5 leading-relaxed text-slate-200">
                  <strong className="text-white">{t.immediateCounterplanLabel}: </strong>
                  {latestBossAnalysis.immediateCounterStrategy}
                </p>
              )}

              {latestBossAnalysis.keyMoveCounters.length > 0 && (
                <ul className="mt-2 space-y-1.5">
                  {latestBossAnalysis.keyMoveCounters.map((m, i) => (
                    <li
                      key={`${m.attackName}-${i}`}
                      className="rounded-lg border border-white/[0.06] bg-[#11151E] px-2.5 py-2 text-slate-300"
                    >
                      <span className="font-semibold text-white">{m.attackName}</span>
                      {m.telegraph ? (
                        <span className="text-slate-400"> ({m.telegraph})</span>
                      ) : null}
                      <span className="text-[#00D4FF]"> → {m.counter}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>

        {/* Messages */}
        <div aria-live="polite" className="mt-4 max-h-[460px] space-y-4 overflow-y-auto pe-1">
          {coachState.messages.map((msg) => {
            const isUser = msg.role === 'user';
            const voiceId = `boss-coach-${msg.id}`;
            const isPlayingThis = playingVoiceId === voiceId;
            const isLoadingThis = loadingVoiceId === voiceId;
            const isCopied = copiedId === msg.id;
            const displayContent = msg.id === 'boss-coach-welcome' ? t.mimirWelcome : msg.content;

            if (isUser) {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[88%] rounded-2xl rounded-ee-sm border border-[#00D4FF]/25 bg-[#122030] px-4 py-3 text-sm leading-relaxed text-white sm:max-w-[78%]">
                    {displayContent}
                  </div>
                </div>
              );
            }

            if (msg.isRefusal) {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div
                    data-testid="boss-coach-refusal"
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
                  {msg.isDeathDiagnosis && (
                    <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-[#10B981]">
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {isAr ? 'تعديل الاستراتيجية بعد الخسارة' : 'Death-Diagnosis Counter Adaptation'}
                      </span>
                    </div>
                  )}

                  {renderCoachText(displayContent)}

                  <SourceCitations sources={msg.sources} accentColor="cyan" />

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {onSpeakText && (
                      <button
                        type="button"
                        onClick={() =>
                          onSpeakText(
                            voiceId,
                            displayContent
                              .replace(/\*\*([^*]+)\*\*/g, '$1')
                              .replace(/\*([^*]+)\*/g, '$1')
                          )
                        }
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
                      onClick={() =>
                        handleCopy(
                          msg.id,
                          displayContent
                            .replace(/\*\*([^*]+)\*\*/g, '$1')
                            .replace(/\*([^*]+)\*/g, '$1')
                        )
                      }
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
                  ? 'جارٍ تحليل نمط الهجوم وتحديد نافذة العقاب...'
                  : 'Diagnosing pattern & locking punish window...'}
              </div>
            </div>
          )}

          <div ref={feedEndRef} />
        </div>

        {/* Quick Tactical Callouts */}
        {coachState.messages.length <= 1 && !isSending && (
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {quickCallouts.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => void sendCallout(item.prompt)}
                className="min-h-[44px] rounded-xl border border-white/[0.08] bg-[#090B10] px-3 py-2 text-start text-xs font-medium text-slate-200 transition-colors hover:border-[#00D4FF]/40 hover:text-white cursor-pointer"
              >
                {item.label}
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

        {/* Prompt Bar */}
        <form
          onSubmit={handleSubmit}
          className="mt-4 flex items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#090B10] p-1.5"
        >
          <Swords className="ms-2.5 h-4 w-4 shrink-0 text-[#00D4FF]" aria-hidden="true" />
          <label htmlFor="boss-coach-input" className="sr-only">
            {t.mimirInputPlaceholder}
          </label>
          <input
            id="boss-coach-input"
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder={t.mimirInputPlaceholder}
            disabled={isSending}
            className="min-h-[44px] min-w-0 flex-1 bg-transparent px-2 text-sm text-white placeholder:text-slate-500 focus:outline-none disabled:opacity-60"
          />

          <button
            type="submit"
            disabled={!promptInput.trim() || isSending}
            aria-label={t.coachMe}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#00D4FF] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#38DFFF] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">{t.coachMe}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
