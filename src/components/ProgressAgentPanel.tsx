import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Send,
  Square,
  Trophy,
  Volume2,
  X,
} from 'lucide-react';
import type {
  GamingNewsSource,
  ProgressAgentMessage,
  ProgressAgentSessionState,
  ProgressRunGoal,
  ProgressVisionScan,
  TrackedGame,
} from '../types/gaming';
import {
  appendProgressAgentTurn,
  createDefaultProgressAgentState,
  formatProgressLines,
  parseProgressInlineSegments,
} from '../utils/progressAgent';
import { fetchJsonWithTimeout, isAbortOrTimeoutError } from '../utils/apiClient';
import { DEFAULT_VISION_INTERVAL_MS } from '../utils/visionAgents';
import { useVisionFeed } from '../hooks/useVisionFeed';
import { SourceCitations } from './SourceCitations';
import { VisionFeedDock } from './VisionFeedDock';
import { useLanguage } from '../contexts/LanguageContext';

interface ProgressAgentPanelProps {
  agentState: ProgressAgentSessionState;
  onUpdateState: (next: ProgressAgentSessionState) => void;
  trackedGames: TrackedGame[];
  onApplyVisualRoadmap?: (scan: ProgressVisionScan) => {
    addedCount: number;
    completedCount: number;
  };
  playingVoiceId?: string | null;
  loadingVoiceId?: string | null;
  onSpeakText?: (id: string, text: string) => void;
}

const QUICK_ACTIONS_EN = [
  {
    label: 'Scan current area missables',
    prompt:
      'Scan my current chapter/region for any Missable Achievements or Points of No Return without spoiling why.',
  },
  {
    label: 'Update chapter & route',
    prompt:
      'Update my completion percentage estimate and give me the next 1-3 optimal steps balancing story and collectibles.',
  },
  {
    label: 'Regional cleanup synergy',
    prompt:
      'Group nearby collectibles, side quests, and combat trophies in my current area so I can clear them in one pass.',
  },
];

const QUICK_ACTIONS_AR = [
  {
    label: 'فحص القابل للفوات حالياً',
    prompt:
      'افحص فصلي أو منطقتي الحالية بحثاً عن أي إنجازات قابلة للفوات أو نقاط لا عودة منها دون حرق السبب.',
  },
  {
    label: 'تحديث الفصل والمسار الأمثل',
    prompt:
      'حدّث تقدير نسبة الإكمال وأعطني أفضل 1-3 خطوات تالية توازن بين القصة والمقتنيات.',
  },
  {
    label: 'دمج مهام المنطقة معاً',
    prompt:
      'اجمع المقتنيات والمهام الجانبية وتروفيز القتال القريبة في منطقتي الحالية لإنجازها في جولة واحدة.',
  },
];

function renderProgressText(content: string): React.ReactNode {
  const lines = formatProgressLines(content);
  return (
    <div className="space-y-2">
      {lines.map((line, lineIdx) => {
        if (!line.trim()) {
          return <div key={lineIdx} className="h-1" />;
        }
        const segments = parseProgressInlineSegments(line);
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

export const ProgressAgentPanel: React.FC<ProgressAgentPanelProps> = ({
  agentState,
  onUpdateState,
  trackedGames,
  onApplyVisualRoadmap,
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
  const [latestScan, setLatestScan] = useState<{
    scan: ProgressVisionScan;
    addedCount: number;
    completedCount: number;
  } | null>(null);
  const [visionNote, setVisionNote] = useState<string | null>(null);

  const runGoalOptions: { id: ProgressRunGoal; label: string }[] = [
    { id: 'casual', label: t.casualStory },
    { id: '100%', label: t.platinum100 },
  ];
  const quickActions = isAr ? QUICK_ACTIONS_AR : QUICK_ACTIONS_EN;

  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const agentStateRef = useRef(agentState);
  agentStateRef.current = agentState;
  const lastSummaryKeyRef = useRef<string>('');
  const prevMsgCountRef = useRef(agentState.messages.length);

  useEffect(() => {
    const msgIncreased = agentState.messages.length > prevMsgCountRef.current;
    prevMsgCountRef.current = agentState.messages.length;
    if (msgIncreased || isSending) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [agentState.messages.length, isSending]);

  const trackedGamesSummary = useMemo(() => {
    if (!trackedGames.length) return '';
    return trackedGames
      .slice(0, 5)
      .map((game) => {
        const done = game.items.filter((i) => i.completed).map((i) => i.title);
        const remaining = game.items.filter((i) => !i.completed).map((i) => i.title);
        return `${game.title} (${game.platform}): ${done.length}/${game.items.length} complete. Done: [${done
          .slice(0, 4)
          .join(', ')}]. Pending: [${remaining.slice(0, 4).join(', ')}]`;
      })
      .join('\n');
  }, [trackedGames]);

  const trackedGamesSummaryRef = useRef(trackedGamesSummary);
  trackedGamesSummaryRef.current = trackedGamesSummary;

  const progressVision = useVisionFeed<ProgressVisionScan>({
    intervalMs: visionIntervalMs,
    analyzeFrame: async (frame) => {
      try {
        const { res, data } = await fetchJsonWithTimeout<
          ProgressVisionScan & { error?: string }
        >('/api/vision/progress-scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            frameBase64: frame.base64,
            mimeType: frame.mimeType,
            sourceType: frame.sourceType,
            runGoal: agentStateRef.current.runGoal,
            trackedGamesSummary: trackedGamesSummaryRef.current,
          }),
        });
        if (!res.ok) {
          throw new Error(
            data.error ||
              (isAr ? 'تعذر فحص شاشة ملخص التقدم.' : 'Unable to scan progress summary screen.')
          );
        }
        return data;
      } catch (err) {
        if (isAbortOrTimeoutError(err)) {
          throw new Error(
            isAr
              ? 'انتهت مهلة فحص شاشة الملخص — ستتم إعادة المحاولة.'
              : 'Summary screen scan timed out — retrying next cycle.'
          );
        }
        throw err;
      }
    },
    onResult: (scan, frame) => {
      if (!scan.summaryScreenDetected || !scan.gameTitle) {
        setVisionNote(
          isAr
            ? 'جارٍ فحص البث — لم يتم رصد شاشة ملخص أو تروفيز أو إكمال بعد.'
            : 'Scanning feed — no game summary, trophy, or completion screen detected yet.'
        );
        return;
      }

      setVisionNote(null);
      const mergeStats = onApplyVisualRoadmap?.(scan) ?? { addedCount: 0, completedCount: 0 };
      setLatestScan({
        scan,
        addedCount: mergeStats.addedCount,
        completedCount: mergeStats.completedCount,
      });

      const scanKey = `${scan.gameTitle.toLowerCase()}|${scan.completionPct}|${scan.recognizedCompleted.length}`;
      const shouldAppend =
        frame.sourceType === 'image' || scanKey !== lastSummaryKeyRef.current;
      lastSummaryKeyRef.current = scanKey;

      const current = agentStateRef.current;
      const mergedMilestones = [...current.completedMilestones];
      for (const m of scan.recognizedCompleted) {
        if (!mergedMilestones.some((x) => x.toLowerCase() === m.toLowerCase())) {
          mergedMilestones.push(m);
        }
      }

      const nextAlerts =
        scan.missableWarning &&
        !current.activeMissableAlerts.some(
          (a) => a.toLowerCase() === scan.missableWarning!.toLowerCase()
        )
          ? [scan.missableWarning, ...current.activeMissableAlerts].slice(0, 6)
          : current.activeMissableAlerts;

      const roadmapLines = scan.achievableRoadmap
        .slice(0, 5)
        .map(
          (item, i) =>
            `${i + 1}. **${item.title}** (${item.type}${item.completed ? (isAr ? ' · مكتمل' : ' · Cleared') : ''}) — ${item.description}`
        );

      const autoMsg: ProgressAgentMessage = {
        id: `pa-vision-${Date.now()}`,
        role: 'agent',
        content: [
          isAr
            ? `**فحص الإنجاز البصري:** ${scan.gameTitle} (${scan.platform}) — ${scan.completionPct}%`
            : `**Visual Milestone Scan:** ${scan.gameTitle} (${scan.platform}) — ${scan.completionPct}%`,
          scan.detectedChapterOrArea
            ? isAr
              ? `**المنطقة / الفصل المكتشف:** ${scan.detectedChapterOrArea}`
              : `**Detected Area / Chapter:** ${scan.detectedChapterOrArea}`
            : '',
          roadmapLines.length > 0
            ? isAr
              ? `**تمت مزامنة خارطة الإنجازات المتاحة (${scan.achievableRoadmap.length} خطوات):**\n${roadmapLines.join('\n')}`
              : `**Achievable Achievement Roadmap Synced (${scan.achievableRoadmap.length} steps):**\n${roadmapLines.join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
        missableAlert: scan.missableWarning,
        completionEstimate: scan.completionPct,
        newlyCompleted: scan.recognizedCompleted,
        timestamp: scan.scannedAt || new Date().toISOString(),
      };

      onUpdateState({
        ...current,
        gameTitle: scan.gameTitle || current.gameTitle,
        currentChapter: scan.detectedChapterOrArea || current.currentChapter,
        completionEstimatePct: scan.completionPct,
        completedMilestones: mergedMilestones.slice(-24),
        activeMissableAlerts: nextAlerts,
        messages: shouldAppend ? [...current.messages, autoMsg] : current.messages,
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

  const sendUpdate = async (overrideText?: string) => {
    const text = (overrideText ?? promptInput).trim();
    if (!text || isSending) return;

    setErrorMsg(null);
    if (!overrideText) setPromptInput('');

    const userMsg: ProgressAgentMessage = {
      id: `pa-user-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };

    setIsSending(true);
    try {
      const { res, data } = await fetchJsonWithTimeout<{
        error?: string;
        replyText?: string;
        missableAlert?: string;
        completionEstimatePct?: number;
        newlyCompleted?: string[];
        kind?: string;
        isOffTopic?: boolean;
        detectedGame?: string;
        updatedChapter?: string;
        sources?: GamingNewsSource[];
      }>('/api/progress-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          gameTitle: agentState.gameTitle,
          currentChapter: agentState.currentChapter,
          runGoal: agentState.runGoal,
          spoilerShieldEnabled: agentState.spoilerShieldEnabled,
          completionEstimatePct: agentState.completionEstimatePct,
          completedMilestones: agentState.completedMilestones,
          trackedGamesSummary,
          history: agentState.messages.slice(-4).map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });

      if (!res.ok) {
        setErrorMsg(
          data.error ||
            (isAr ? 'تعذر الوصول إلى سونيك حالياً.' : 'Unable to reach Sonic right now.')
        );
        return;
      }

      const agentMsg: ProgressAgentMessage = {
        id: `pa-agent-${Date.now()}`,
        role: 'agent',
        content:
          data.replyText ||
          (isAr
            ? 'شاركني اسم اللعبة والفصل الحالي وهدفك (القصة أم البلاتينيوم 100%).'
            : 'Share your game title, current chapter, and casual or 100% completion goal.'),
        missableAlert: data.missableAlert || undefined,
        completionEstimate:
          typeof data.completionEstimatePct === 'number'
            ? data.completionEstimatePct
            : undefined,
        newlyCompleted: Array.isArray(data.newlyCompleted) ? data.newlyCompleted : undefined,
        sources: Array.isArray(data.sources) ? data.sources : undefined,
        isRefusal: data.kind === 'refusal' || Boolean(data.isOffTopic),
        timestamp: new Date().toISOString(),
      };

      const nextState = appendProgressAgentTurn(agentState, userMsg, agentMsg, {
        detectedGame: data.detectedGame,
        updatedChapter: data.updatedChapter,
        completionEstimatePct:
          typeof data.completionEstimatePct === 'number'
            ? data.completionEstimatePct
            : undefined,
        newlyCompleted: Array.isArray(data.newlyCompleted) ? data.newlyCompleted : undefined,
        missableAlert: data.missableAlert,
      });

      onUpdateState(nextState);
    } catch (err) {
      setErrorMsg(
        isAbortOrTimeoutError(err)
          ? isAr
            ? 'انتهت مهلة سونيك — يرجى المحاولة مجدداً.'
            : 'Sonic timed out — please retry.'
          : isAr
          ? 'خطأ في الشبكة أثناء التواصل مع سونيك.'
          : 'Network error reaching Sonic.'
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendUpdate();
  };

  const handleRemoveMilestone = (milestone: string) => {
    onUpdateState({
      ...agentState,
      completedMilestones: agentState.completedMilestones.filter((m) => m !== milestone),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDismissAlert = (alertText: string) => {
    onUpdateState({
      ...agentState,
      activeMissableAlerts: agentState.activeMissableAlerts.filter((a) => a !== alertText),
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[328px_1fr] lg:items-start">
      {/* Live Campaign & Missable Radar Sidebar */}
      <aside
        aria-label={t.liveCampaignState}
        className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
            <h2 className="font-display text-sm font-semibold text-white">
              {t.liveCampaignState}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onUpdateState(createDefaultProgressAgentState())}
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
              htmlFor="progress-agent-game"
              className="block text-xs font-medium text-slate-300"
            >
              {t.gameTitle}
            </label>
            <input
              id="progress-agent-game"
              type="text"
              value={agentState.gameTitle}
              onChange={(e) =>
                onUpdateState({
                  ...agentState,
                  gameTitle: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
              placeholder={isAr ? "مثال: Baldur's Gate 3 أو Elden Ring" : "e.g. Baldur's Gate 3, Elden Ring"}
              className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#10B981] focus:outline-none sm:text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="progress-agent-chapter"
              className="block text-xs font-medium text-slate-300"
            >
              {t.currentChapterArea}
            </label>
            <input
              id="progress-agent-chapter"
              type="text"
              value={agentState.currentChapter}
              onChange={(e) =>
                onUpdateState({
                  ...agentState,
                  currentChapter: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
              placeholder={
                isAr ? 'مثال: الفصل 3 — الحلبة أو Act 2 Moonrise' : 'e.g. Chapter 3 — Arena, Act 2 Moonrise'
              }
              className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-xs text-white placeholder:text-slate-500 focus:border-[#10B981] focus:outline-none sm:text-sm"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-300">
              {t.completionGoal}
            </span>
            <div
              role="group"
              aria-label={t.completionGoal}
              className="mt-1.5 flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#090B10] p-1"
            >
              {runGoalOptions.map((opt) => {
                const active = agentState.runGoal === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onUpdateState({
                        ...agentState,
                        runGoal: opt.id,
                        updatedAt: new Date().toISOString(),
                      })
                    }
                    className={`min-h-[38px] flex-1 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#182232] text-[#10B981]'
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
            <button
              type="button"
              aria-pressed={agentState.spoilerShieldEnabled}
              onClick={() =>
                onUpdateState({
                  ...agentState,
                  spoilerShieldEnabled: !agentState.spoilerShieldEnabled,
                  updatedAt: new Date().toISOString(),
                })
              }
              className={`flex min-h-[42px] w-full items-center justify-between rounded-xl border px-3 text-xs font-medium transition-colors cursor-pointer ${
                agentState.spoilerShieldEnabled
                  ? 'border-[#10B981]/35 bg-[#090B10] text-slate-200'
                  : 'border-amber-500/35 bg-[#16130E] text-amber-200'
              }`}
            >
              <span className="flex items-center gap-2">
                {agentState.spoilerShieldEnabled ? (
                  <EyeOff className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                )}
                <span>
                  {agentState.spoilerShieldEnabled
                    ? t.hiddenTrophiesMasked
                    : isAr
                    ? 'حرق التروفيز الكاملة مفتوح'
                    : 'Full Trophy Spoilers Unlocked'}
                </span>
              </span>
            </button>
          </div>

          {/* Completion Estimate Meter */}
          <div className="border-t border-white/[0.08] pt-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">{t.completionEstimate}</span>
              <span
                data-testid="progress-agent-estimate"
                className="font-mono font-semibold tabular-nums text-[#10B981]"
              >
                ~{agentState.completionEstimatePct}%
              </span>
            </div>
            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#090B10]">
              <div
                className="h-full bg-[#10B981] transition-all duration-200"
                style={{ width: `${agentState.completionEstimatePct}%` }}
              />
            </div>
          </div>

          {/* Active Missable Radar */}
          {agentState.activeMissableAlerts.length > 0 && (
            <div className="border-t border-white/[0.08] pt-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {isAr ? 'رادار القابل للفوات' : 'Missable Radar'} ({agentState.activeMissableAlerts.length})
                </span>
              </div>
              <div className="mt-2 space-y-2">
                {agentState.activeMissableAlerts.map((alert) => (
                  <div
                    key={alert}
                    className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/30 bg-[#16130E] p-2.5 text-xs leading-relaxed text-amber-100"
                  >
                    <span>{alert}</span>
                    <button
                      type="button"
                      onClick={() => handleDismissAlert(alert)}
                      aria-label={t.close}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-amber-300/75 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tracked Completed Milestones */}
          <div className="border-t border-white/[0.08] pt-3.5">
            <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
              <span>{t.checkedMilestones}</span>
              <span className="font-mono font-semibold text-white">
                {agentState.completedMilestones.length}
              </span>
            </div>
            {agentState.completedMilestones.length === 0 ? (
              <p className="mt-1.5 text-xs text-slate-500">
                {isAr
                  ? 'أبلغ عن فصل مكتمل أو زعيم مهزوم أو تروفي ليُسجل هنا تلقائياً.'
                  : 'Report a cleared chapter, boss, or trophy to auto-log it here.'}
              </p>
            ) : (
              <ul className="mt-2 max-h-40 divide-y divide-white/[0.06] overflow-y-auto rounded-xl border border-white/[0.06] bg-[#090B10]">
                {agentState.completedMilestones.map((m) => (
                  <li
                    key={m}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-slate-200"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <CheckCircle2
                        className="h-3.5 w-3.5 shrink-0 text-[#10B981]"
                        aria-hidden="true"
                      />
                      <span className="truncate">{m}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveMilestone(m)}
                      aria-label={`${t.remove} ${m}`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </aside>

      {/* Progress & Achievement Feed */}
      <div className="flex min-w-0 flex-col rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              {agentState.gameTitle.trim()
                ? isAr
                  ? `سونيك — متتبع ${agentState.gameTitle}`
                  : `Sonic — ${agentState.gameTitle} Tracker`
                : t.sonicTitle}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {[
                agentState.currentChapter.trim() || (isAr ? 'الفصل غير محدد' : 'Chapter unset'),
                agentState.runGoal === 'casual' ? t.casualStory : t.platinum100,
                agentState.spoilerShieldEnabled
                  ? isAr
                    ? 'درع الحرق مفعل'
                    : 'Spoiler Shield On'
                  : isAr
                  ? 'الحرق الكامل مفتوح'
                  : 'Full Spoilers Open',
              ].join(' · ')}
            </p>
          </div>
        </div>

        {/* Visual Summary Screen & Achievement Roadmap Scanner */}
        <div className="mt-3 space-y-3">
          <VisionFeedDock
            title={t.sonicVisionTitle}
            subtitle={t.sonicVisionSubtitle}
            accent="emerald"
            videoRef={progressVision.videoRef}
            sourceType={progressVision.sourceType}
            status={progressVision.status}
            isPaused={progressVision.isPaused}
            isAnalyzing={progressVision.isAnalyzing}
            scanCount={progressVision.scanCount}
            lastScannedAt={progressVision.lastScannedAt}
            lastPreviewUrl={progressVision.lastPreviewUrl}
            errorMsg={progressVision.errorMsg}
            intervalMs={visionIntervalMs}
            onChangeIntervalMs={setVisionIntervalMs}
            onStartScreen={() => void progressVision.startScreenFeed()}
            onStartCamera={() => void progressVision.startCameraFeed()}
            onUploadFrame={(file) => void progressVision.analyzeUploadedFile(file)}
            onScanNow={() => void progressVision.scanNow()}
            onTogglePause={progressVision.togglePause}
            onStop={progressVision.stopFeed}
            onClearError={progressVision.clearError}
            testIdPrefix="sonic-vision"
          />

          {visionNote && (
            <p className="px-1 text-[11px] text-slate-400">{visionNote}</p>
          )}

          {latestScan && latestScan.scan.summaryScreenDetected && (
            <section
              data-testid="sonic-roadmap-sync-card"
              aria-label={t.visualRoadmapSyncTitle}
              className="rounded-xl border border-[#10B981]/35 bg-[#090B10] p-3.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
                <div className="font-display text-sm font-semibold text-white">
                  {latestScan.scan.gameTitle} · {latestScan.scan.completionPct}%{' '}
                  {isAr ? 'مكتمل' : 'Complete'}
                </div>
                <span className="font-mono text-[11px] text-[#10B981]">
                  {isAr
                    ? `تمت المزامنة (${latestScan.scan.achievableRoadmap.length} عناصر)`
                    : `Synced to Checklist (${latestScan.scan.achievableRoadmap.length} roadmap items)`}
                </span>
              </div>
              {latestScan.scan.achievableRoadmap.length > 0 && (
                <ul className="mt-2 space-y-1.5">
                  {latestScan.scan.achievableRoadmap.slice(0, 4).map((item, idx) => (
                    <li
                      key={`${item.title}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#11151E] px-2.5 py-1.5"
                    >
                      <span className="font-medium text-white">{item.title}</span>
                      <span
                        className={
                          item.completed ? 'font-mono text-[#10B981]' : 'font-mono text-[#00D4FF]'
                        }
                      >
                        {item.completed
                          ? isAr
                            ? 'مفتوح'
                            : 'Unlocked'
                          : isAr
                          ? 'الهدف التالي'
                          : 'Next Target'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>

        {/* Messages */}
        <div aria-live="polite" className="mt-4 max-h-[480px] space-y-4 overflow-y-auto pe-1">
          {agentState.messages.map((msg) => {
            const isUser = msg.role === 'user';
            const voiceId = `progress-agent-${msg.id}`;
            const isPlayingThis = playingVoiceId === voiceId;
            const isLoadingThis = loadingVoiceId === voiceId;
            const isCopied = copiedId === msg.id;
            const displayContent = msg.id === 'progress-agent-welcome' ? t.sonicWelcome : msg.content;
            const cleanPlainText = displayContent
              .replace(/\*\*([^*]+)\*\*/g, '$1')
              .replace(/\*([^*]+)\*/g, '$1');

            if (isUser) {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[88%] rounded-2xl rounded-ee-sm border border-[#10B981]/30 bg-[#0E1E1A] px-4 py-3 text-sm leading-relaxed text-white sm:max-w-[78%]">
                    {displayContent}
                  </div>
                </div>
              );
            }

            if (msg.isRefusal) {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div
                    data-testid="progress-agent-refusal"
                    className="max-w-[88%] rounded-2xl rounded-es-sm border border-amber-500/35 bg-[#16130E] px-4 py-3 text-sm font-medium text-amber-100 sm:max-w-[78%]"
                  >
                    {displayContent}
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex justify-start">
                <div
                  data-testid="progress-agent-assistant-msg"
                  className="w-full max-w-[96%] rounded-2xl rounded-es-sm border border-white/[0.08] bg-[#090B10] p-4 text-sm text-slate-200 sm:max-w-[92%]"
                >
                  {msg.missableAlert && (
                    <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-[#16130E] px-3 py-2 text-xs leading-relaxed text-amber-100">
                      <AlertTriangle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300"
                        aria-hidden="true"
                      />
                      <span>
                        <strong className="font-semibold text-amber-200">
                          {isAr ? 'تنبيه قابل للفوات:' : 'Missable Alert:'}
                        </strong>{' '}
                        {msg.missableAlert}
                      </span>
                    </div>
                  )}

                  {renderProgressText(displayContent)}

                  {msg.newlyCompleted && msg.newlyCompleted.length > 0 && (
                    <div className="mt-3 border-t border-white/[0.06] pt-2.5 text-xs text-slate-300">
                      <span className="font-medium text-[#10B981]">
                        {isAr ? 'تم تسجيل إنجازه:' : 'Checked off:'}
                      </span>{' '}
                      {msg.newlyCompleted.join(' · ')}
                    </div>
                  )}

                  <SourceCitations sources={msg.sources} accentColor="emerald" />

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {onSpeakText && (
                      <button
                        type="button"
                        onClick={() => onSpeakText(voiceId, cleanPlainText)}
                        aria-label={isPlayingThis ? t.stopAudio : t.listen}
                        className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isPlayingThis
                            ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]'
                            : 'border-white/10 bg-[#11151E] text-slate-300 hover:border-[#10B981]/40 hover:text-white'
                        }`}
                      >
                        {isLoadingThis ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#10B981]" aria-hidden="true" />
                            <span>{t.generatingAudio}</span>
                          </>
                        ) : isPlayingThis ? (
                          <>
                            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                            <span>{t.stopAudio}</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                            <span>{t.listen}</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopy(msg.id, cleanPlainText)}
                      aria-label={t.copy}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#11151E] px-3 text-xs font-medium text-slate-300 hover:border-[#10B981]/40 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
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
                  ? 'جارٍ تحديث مسار الإنجاز وفحص المهام القابلة للفوات...'
                  : 'Updating completion route & scanning missables...'}
              </div>
            </div>
          )}

          <div ref={feedEndRef} />
        </div>

        {/* Quick Actions */}
        {agentState.messages.length <= 1 && !isSending && (
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {quickActions.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => void sendUpdate(item.prompt)}
                className="min-h-[44px] rounded-xl border border-white/[0.08] bg-[#090B10] px-3 py-2 text-start text-xs font-medium text-slate-200 transition-colors hover:border-[#10B981]/40 hover:text-white cursor-pointer"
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
          <Trophy className="ms-2.5 h-4 w-4 shrink-0 text-[#10B981]" aria-hidden="true" />
          <label htmlFor="progress-agent-input" className="sr-only">
            {t.sonicInputPlaceholder}
          </label>
          <input
            id="progress-agent-input"
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder={t.sonicInputPlaceholder}
            disabled={isSending}
            className="min-h-[44px] min-w-0 flex-1 bg-transparent px-2 text-sm text-white placeholder:text-slate-500 focus:outline-none disabled:opacity-60"
          />

          <button
            type="submit"
            disabled={!promptInput.trim() || isSending}
            aria-label={t.trackBtn}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#10B981] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#34D399] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">{t.trackBtn}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
