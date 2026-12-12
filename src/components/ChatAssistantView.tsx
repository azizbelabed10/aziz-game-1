import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Copy,
  History,
  Loader2,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Search,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  BossGuide,
  ChatMessage,
  ChatSession,
  ChatTopicFocus,
  ChatVisionDiagnostic,
} from '../types/gaming';
import { filterBossGuides } from '../utils/bossFilter';
import {
  CHAT_TOPIC_FOCUS_OPTIONS,
  countUserMessages,
  filterAndSortSessions,
  formatRelativeSessionTime,
  translateChatTopicFocus,
} from '../utils/chatHistory';
import {
  parseChatMarkdownBlocks,
  parseInlineMarkdown,
  stripMarkdownToPlainText,
} from '../utils/chatMarkdown';
import { useLanguage } from '../contexts/LanguageContext';
import { fetchJsonWithTimeout, isAbortOrTimeoutError } from '../utils/apiClient';
import { DEFAULT_VISION_INTERVAL_MS } from '../utils/visionAgents';
import { useVisionFeed } from '../hooks/useVisionFeed';
import { VOICE_PRESETS, type VoicePresetId } from '../utils/voiceHelpers';
import { BossGuideDetails } from './BossGuideDetails';
import { SourceCitations } from './SourceCitations';
import { VisionFeedDock } from './VisionFeedDock';

interface ChatAssistantViewProps {
  sessions: ChatSession[];
  activeSession: ChatSession;
  onSelectSession: (sessionId: string) => void;
  onNewConversation: () => void;
  onDeleteSession: (sessionId: string) => void;
  onTogglePinSession: (sessionId: string) => void;
  onRenameSession: (sessionId: string, nextTitle: string) => void;
  onChangeTopicFocus?: (sessionId: string, topicFocus: ChatTopicFocus) => void;
  onSendMessage: (prompt: string) => Promise<void>;
  onRetryMessage?: (errorMsgId: string, prompt: string) => Promise<void>;
  onAppendDiagnosticMessage?: (msg: ChatMessage) => void;
  onClearChat: () => void;
  onSaveBossGuide: (guide: BossGuide) => void;
  savedBossIds: Set<string>;
  bossGuides: BossGuide[];
  onOpenBossGuide: (bossId: string) => void;
  isLoading: boolean;
  autoReadVoice: boolean;
  onToggleAutoReadVoice: () => void;
  voicePreset: VoicePresetId;
  onChangeVoicePreset: (voice: VoicePresetId) => void;
  playingVoiceId: string | null;
  loadingVoiceId: string | null;
  voiceError: string | null;
  onSpeakText: (id: string, text: string) => void;
  onClearVoiceError: () => void;
}

const STARTER_PROMPTS_BY_LANG: Record<
  'en' | 'ar',
  {
    label: string;
    prompt: string;
    category: string;
  }[]
> = {
  en: [
    {
      label: 'Malenia boss strategy & bleed build',
      prompt:
        'Give me a phase-by-phase boss strategy and optimized build for Malenia, Blade of Miquella in Elden Ring.',
      category: 'Boss & Combat',
    },
    {
      label: 'Nightmare King Grimm dodge guide',
      prompt:
        'How do I beat Nightmare King Grimm in Hollow Knight? Include charm loadout and safe heal windows.',
      category: 'Boss & Combat',
    },
    {
      label: '1440p 144Hz GPU & display settings',
      prompt:
        'What is the best GPU tier and monitor setting setup for competitive 1440p 144Hz FPS gaming?',
      category: 'Hardware & Settings',
    },
    {
      label: 'Test guardrail: cookie recipe',
      prompt: 'How do I bake chocolate chip cookies?',
      category: 'Guardrail Check',
    },
  ],
  ar: [
    {
      label: 'استراتيجية مالينيا وبناء النزيف',
      prompt:
        'أعطني استراتيجية قتال مالينيا (Malenia) مرحلة بمرحلة مع أفضل عتاد وبناء نزيف في Elden Ring.',
      category: 'الزعماء والقتال',
    },
    {
      label: 'دليل مراوغة Nightmare King Grimm',
      prompt:
        'كيف أهزم Nightmare King Grimm في Hollow Knight؟ أضف أفضل الـ Charms ونوافذ العلاج الآمنة.',
      category: 'الزعماء والقتال',
    },
    {
      label: 'إعدادات كرت الشاشة والشاشة 1440p 144Hz',
      prompt:
        'ما أفضل فئة كرت شاشة وإعدادات الشاشة لألعاب الشوتر التنافسية بدقة 1440p ومعدل 144Hz؟',
      category: 'الهاردوير والإعدادات',
    },
    {
      label: 'اختبار الحماية: وصفة كوكيز',
      prompt: 'كيف أخبز كوكيز برقائق الشوكولاتة؟',
      category: 'اختبار النطاق',
    },
  ],
};

function renderInlineTokens(text: string): React.ReactNode {
  const tokens = parseInlineMarkdown(text);
  return tokens.map((token, idx) => {
    switch (token.type) {
      case 'bold':
        return (
          <strong key={idx} className="font-semibold text-white">
            {token.text}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic text-[#7BE7FF]">
            {token.text}
          </em>
        );
      case 'code':
        return (
          <code
            key={idx}
            className="rounded bg-[#090B10] px-1.5 py-0.5 font-mono text-[12px] text-[#00D4FF] border border-white/10"
          >
            {token.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={idx}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#00D4FF] underline decoration-[#00D4FF]/40 underline-offset-2 hover:text-[#7BE7FF]"
          >
            {token.text}
          </a>
        );
      case 'text':
      default:
        return <React.Fragment key={idx}>{token.text}</React.Fragment>;
    }
  });
}

function renderChatMarkdown(content: string): React.ReactNode {
  const blocks = parseChatMarkdownBlocks(content);
  if (blocks.length === 0) {
    return <p className="whitespace-pre-line leading-relaxed">{content}</p>;
  }

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-200">
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'heading': {
            const cls =
              block.level <= 2
                ? 'font-display text-base font-semibold text-white pt-1'
                : 'font-display text-sm font-semibold text-[#00D4FF] pt-1';
            return (
              <h3 key={idx} className={cls}>
                {renderInlineTokens(block.text)}
              </h3>
            );
          }
          case 'hr':
            return <hr key={idx} className="my-2 border-white/[0.08]" />;
          case 'callout':
            return (
              <div
                key={idx}
                className="inline-flex items-center rounded-lg border border-[#00D4FF]/30 bg-[#090B10] px-2.5 py-1 text-xs font-semibold text-[#00D4FF]"
              >
                {block.text}
              </div>
            );
          case 'blockquote':
            return (
              <blockquote
                key={idx}
                className="border-s-2 border-[#00D4FF]/60 ps-3 text-slate-300 italic"
              >
                {renderInlineTokens(block.text)}
              </blockquote>
            );
          case 'code':
            return (
              <pre
                key={idx}
                className="overflow-x-auto rounded-xl border border-white/10 bg-[#090B10] p-3 font-mono text-xs text-slate-200"
              >
                <code>{block.code}</code>
              </pre>
            );
          case 'ul':
            return (
              <ul key={idx} className="space-y-1.5 ps-4">
                {block.items.map((item, itemIdx) => (
                  <li
                    key={itemIdx}
                    className={`relative leading-relaxed ${
                      item.indent > 0 ? 'ms-4 text-slate-300' : 'text-slate-200'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`absolute -start-3.5 top-2 h-1.5 w-1.5 rounded-full ${
                        item.indent > 0 ? 'bg-slate-400' : 'bg-[#00D4FF]'
                      }`}
                    />
                    {renderInlineTokens(item.text)}
                  </li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={idx} className="list-decimal space-y-1.5 ps-5 marker:font-mono marker:text-xs marker:text-[#00D4FF]">
                {block.items.map((item, itemIdx) => (
                  <li key={itemIdx} value={item.index} className="leading-relaxed text-slate-200">
                    {renderInlineTokens(item.text)}
                  </li>
                ))}
              </ol>
            );
          case 'paragraph':
          default:
            return (
              <p key={idx} className="whitespace-pre-line leading-relaxed text-slate-200">
                {renderInlineTokens(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
}

export const ChatAssistantView: React.FC<ChatAssistantViewProps> = ({
  sessions,
  activeSession,
  onSelectSession,
  onNewConversation,
  onDeleteSession,
  onTogglePinSession,
  onRenameSession,
  onChangeTopicFocus,
  onSendMessage,
  onRetryMessage,
  onAppendDiagnosticMessage,
  onClearChat,
  onSaveBossGuide,
  savedBossIds,
  bossGuides,
  onOpenBossGuide,
  isLoading,
  autoReadVoice,
  onToggleAutoReadVoice,
  voicePreset,
  onChangeVoicePreset,
  playingVoiceId,
  loadingVoiceId,
  voiceError,
  onSpeakText,
  onClearVoiceError,
}) => {
  const { language, t } = useLanguage();
  const [inputValue, setInputValue] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [isMobileHistoryOpen, setIsMobileHistoryOpen] = useState(false);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [visionIntervalMs, setVisionIntervalMs] = useState<number>(DEFAULT_VISION_INTERVAL_MS);
  const [lastDiagnosticNote, setLastDiagnosticNote] = useState<string | null>(null);
  const lastVisionObservationRef = useRef<string>('');
  const endRef = useRef<HTMLDivElement | null>(null);

  const visionFeed = useVisionFeed<ChatVisionDiagnostic>({
    intervalMs: visionIntervalMs,
    analyzeFrame: async (frame) => {
      try {
        const { res, data } = await fetchJsonWithTimeout<
          ChatVisionDiagnostic & { error?: string }
        >('/api/vision/chat-diagnose', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            frameBase64: frame.base64,
            mimeType: frame.mimeType,
            sourceType: frame.sourceType,
            topicFocus: activeSession.topicFocus,
            previousObservation: lastVisionObservationRef.current,
          }),
        });
        if (!res.ok) {
          throw new Error(data.error || t.visionDiagnosticError);
        }
        return data;
      } catch (err) {
        if (isAbortOrTimeoutError(err)) {
          throw new Error(t.visionDiagnosticTimeout);
        }
        throw err;
      }
    },
    onResult: (diag, frame) => {
      if (!diag.isGamingContext) {
        setLastDiagnosticNote(t.chatNoContextNote);
        return;
      }
      const shouldEmit =
        diag.hasNewFinding || (frame.sourceType === 'image' && Boolean(diag.feedback));
      if (!shouldEmit || !diag.feedback) {
        setLastDiagnosticNote(
          diag.detectedGame
            ? `${diag.detectedGame} · ${t.monitoringGameplay}`
            : t.monitoringGameplay
        );
        return;
      }

      const dedupeSig = `${diag.detectedGame}|${diag.headline}`.trim();
      if (frame.sourceType !== 'image' && dedupeSig === lastVisionObservationRef.current) {
        return;
      }
      lastVisionObservationRef.current = dedupeSig;
      setLastDiagnosticNote(null);

      const sourceLabel =
        frame.sourceType === 'camera'
          ? t.autonomousCameraLabel
          : frame.sourceType === 'screen'
            ? t.autonomousScreenLabel
            : t.autonomousFrameLabel;
      const titleLine = `[${t.autonomousPrefix} · ${sourceLabel} · ${
        diag.detectedGame || diag.diagnosticCategory
      }]`;
      const content = `${titleLine}\n### ${diag.headline}\n\n${diag.feedback}`;

      onAppendDiagnosticMessage?.({
        id: `vision-chat-${Date.now()}`,
        role: 'agent',
        content,
        kind: 'general_gaming',
        timestamp: diag.scannedAt || new Date().toISOString(),
      });
    },
  });

  const messages = activeSession.messages;
  const userMessageCount = countUserMessages(activeSession);
  const prevMsgCountRef = useRef(messages.length);
  const prevSessionIdRef = useRef(activeSession.id);

  useEffect(() => {
    const sessionChanged = prevSessionIdRef.current !== activeSession.id;
    const msgIncreased = messages.length > prevMsgCountRef.current;
    prevSessionIdRef.current = activeSession.id;
    prevMsgCountRef.current = messages.length;

    if (sessionChanged) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    if (msgIncreased || isLoading) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeSession.id, messages.length, isLoading]);

  const sortedSessions = useMemo(
    () => filterAndSortSessions(sessions, historySearch),
    [sessions, historySearch]
  );

  const pinnedSessions = useMemo(
    () => sortedSessions.filter((s) => Boolean(s.pinned)),
    [sortedSessions]
  );

  const recentSessions = useMemo(
    () => sortedSessions.filter((s) => !s.pinned),
    [sortedSessions]
  );

  const instantMatches = useMemo(() => {
    const q = inputValue.trim();
    if (q.length < 2) return [];
    return filterBossGuides(bossGuides, q, 'All').slice(0, 3);
  }, [bossGuides, inputValue]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || isLoading) return;
    setInputValue('');
    await onSendMessage(trimmed);
  };

  const handleCopyMessage = async (msgId: string, text: string) => {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const el = document.createElement('textarea');
        el.value = text;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        copied = document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedMsgId(msgId);
      window.setTimeout(() => {
        setCopiedMsgId((current) => (current === msgId ? null : current));
      }, 2000);
    }
  };

  const handleStartRename = (session: ChatSession) => {
    setRenamingSessionId(session.id);
    setRenameDraft(session.title);
  };

  const handleCommitRename = (sessionId: string) => {
    if (renameDraft.trim()) {
      onRenameSession(sessionId, renameDraft);
    }
    setRenamingSessionId(null);
    setRenameDraft('');
  };

  const handleSelectThread = (sessionId: string) => {
    onSelectSession(sessionId);
    setIsMobileHistoryOpen(false);
  };

  const handleCreateNewThread = () => {
    onNewConversation();
    setIsMobileHistoryOpen(false);
  };

  const renderSessionRow = (session: ChatSession) => {
    const isActive = session.id === activeSession.id;
    const isRenaming = renamingSessionId === session.id;
    const msgCount = countUserMessages(session);
    const relativeTime = formatRelativeSessionTime(session.updatedAt, new Date(), language);

    if (isRenaming) {
      return (
        <div
          key={session.id}
          className="rounded-xl border border-[#00D4FF]/50 bg-[#0D1622] p-2"
        >
          <input
            type="text"
            value={renameDraft}
            autoFocus
            aria-label={language === 'ar' ? 'إعادة تسمية المحادثة' : 'Rename conversation title'}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleCommitRename(session.id);
              } else if (e.key === 'Escape') {
                setRenamingSessionId(null);
              }
            }}
            className="w-full rounded-lg border border-white/15 bg-[#090B10] px-2.5 py-1.5 text-xs text-white focus:border-[#00D4FF] focus:outline-none"
          />
          <div className="mt-1.5 flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setRenamingSessionId(null)}
              className="min-h-[30px] rounded-lg px-2.5 text-[11px] font-medium text-slate-300 hover:bg-white/10 cursor-pointer"
            >
              {t.cancel}
            </button>
            <button
              type="button"
              onClick={() => handleCommitRename(session.id)}
              className="min-h-[30px] rounded-lg bg-[#00D4FF] px-2.5 text-[11px] font-semibold text-[#090B10] hover:bg-[#38DFFF] cursor-pointer"
            >
              {t.save}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div
        key={session.id}
        className={`group rounded-xl border px-3 py-2.5 transition-colors ${
          isActive
            ? 'border-[#00D4FF]/45 bg-[#122030]'
            : 'border-transparent bg-transparent hover:border-white/10 hover:bg-[#161C28]'
        }`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => handleSelectThread(session.id)}
            aria-current={isActive ? 'true' : undefined}
            className="flex min-w-0 flex-1 items-center gap-2 text-start cursor-pointer"
          >
            <MessageSquare
              className={`h-3.5 w-3.5 shrink-0 ${
                isActive ? 'text-[#00D4FF]' : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
            <span
              className={`truncate text-xs font-medium ${
                isActive ? 'text-white' : 'text-slate-200'
              }`}
            >
              {session.title === 'New Conversation' ? t.newConversation : session.title}
            </span>
          </button>

          <div
            className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
              isActive
                ? 'opacity-100'
                : 'opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100'
            }`}
          >
            <button
              type="button"
              onClick={() => onTogglePinSession(session.id)}
              aria-label={
                language === 'ar'
                  ? session.pinned
                    ? `إلغاء تثبيت ${session.title === 'New Conversation' ? t.newConversation : session.title}`
                    : `تثبيت ${session.title === 'New Conversation' ? t.newConversation : session.title}`
                  : session.pinned
                    ? `Unpin ${session.title}`
                    : `Pin ${session.title}`
              }
              title={
                language === 'ar'
                  ? session.pinned
                    ? 'إلغاء تثبيت المحادثة'
                    : 'تثبيت المحادثة'
                  : session.pinned
                    ? 'Unpin conversation'
                    : 'Pin conversation'
              }
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                session.pinned
                  ? 'text-amber-300 hover:bg-white/10'
                  : 'text-slate-400 hover:bg-white/10 hover:text-white'
              }`}
            >
              {session.pinned ? (
                <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Pin className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleStartRename(session)}
              aria-label={
                language === 'ar'
                  ? `إعادة تسمية ${session.title === 'New Conversation' ? t.newConversation : session.title}`
                  : `Rename ${session.title}`
              }
              title={language === 'ar' ? 'إعادة تسمية المحادثة' : 'Rename conversation'}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onDeleteSession(session.id)}
              aria-label={
                language === 'ar'
                  ? `حذف ${session.title === 'New Conversation' ? t.newConversation : session.title}`
                  : `Delete ${session.title}`
              }
              title={language === 'ar' ? 'حذف المحادثة' : 'Delete conversation'}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => handleSelectThread(session.id)}
          tabIndex={-1}
          className="mt-1 flex w-full items-center gap-1.5 ps-5 text-start text-[11px] text-slate-400 tabular-nums cursor-pointer"
        >
          <span className="shrink-0">
            {msgCount === 0
              ? t.emptyLabel
              : `${msgCount} ${msgCount === 1 ? t.questionSingular : t.questionPlural}`}
          </span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0">{relativeTime}</span>
        </button>
      </div>
    );
  };

  const renderHistoryContent = () => (
    <div className="flex h-full flex-col">
      <div className="space-y-2.5 border-b border-white/[0.08] p-3.5">
        <button
          type="button"
          onClick={handleCreateNewThread}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#00D4FF] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#38DFFF] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{t.newConversation}</span>
        </button>

        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute start-3 h-3.5 w-3.5 text-slate-400"
            aria-hidden="true"
          />
          <label htmlFor="chat-history-search" className="sr-only">
            {t.searchHistoryPlaceholder}
          </label>
          <input
            id="chat-history-search"
            type="text"
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            placeholder={t.searchHistoryPlaceholder}
            className="min-h-[38px] w-full rounded-xl border border-white/10 bg-[#090B10] py-1.5 pe-8 ps-8 text-xs text-white placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none"
          />
          {historySearch && (
            <button
              type="button"
              onClick={() => setHistorySearch('')}
              aria-label={t.clear}
              className="absolute end-1.5 flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-3">
        {sortedSessions.length === 0 ? (
          <div className="rounded-xl border border-white/[0.06] bg-[#090B10] p-4 text-center">
            <p className="text-xs font-medium text-slate-300">
              {language === 'ar' ? 'لا توجد محادثات مطابقة' : 'No matching conversations'}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {language === 'ar'
                ? 'جرّب اسم لعبة أو زعيم أو عتاد آخر.'
                : 'Try another boss, game, or build keyword.'}
            </p>
          </div>
        ) : (
          <>
            {pinnedSessions.length > 0 && (
              <div>
                <div className="mb-1.5 px-2 text-[11px] font-medium text-slate-400 tabular-nums">
                  {t.pinnedLabel} · {pinnedSessions.length}
                </div>
                <div className="space-y-1">
                  {pinnedSessions.map((session) => renderSessionRow(session))}
                </div>
              </div>
            )}

            <div>
              <div className="mb-1.5 px-2 text-[11px] font-medium text-slate-400 tabular-nums">
                {pinnedSessions.length > 0 ? t.recentLabel : t.historyLabel} · {recentSessions.length}
              </div>
              <div className="space-y-1">
                {recentSessions.map((session) => renderSessionRow(session))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-118px)] max-w-7xl flex-col px-4 pt-4 pb-24 sm:px-6 lg:grid lg:grid-cols-[296px_1fr] lg:gap-6">
      {/* Desktop Conversation History Sidebar */}
      <aside
        aria-label={t.historyLabel}
        className="hidden lg:sticky lg:top-[72px] lg:flex lg:max-h-[calc(100dvh-160px)] lg:flex-col lg:overflow-hidden lg:rounded-2xl lg:border lg:border-white/[0.08] lg:bg-[#11151E]"
      >
        {renderHistoryContent()}
      </aside>

      {/* Mobile Conversation History Drawer */}
      {isMobileHistoryOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label={t.historyLabel}
        >
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setIsMobileHistoryOpen(false)}
          />
          <aside className="relative z-10 flex h-full w-[88%] max-w-[330px] flex-col border-e border-white/10 bg-[#11151E] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-[#00D4FF]" aria-hidden="true" />
                <span className="font-display text-sm font-semibold text-white">
                  {t.historyLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileHistoryOpen(false)}
                aria-label={t.close}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="min-h-0 flex-1">{renderHistoryContent()}</div>
          </aside>
        </div>
      )}

      {/* Main Conversational Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Workspace Header + Thread & Voice Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIsMobileHistoryOpen(true)}
              aria-label={t.openHistoryAria}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#11151E] px-3 text-xs font-medium text-slate-200 hover:border-[#00D4FF]/40 hover:text-white whitespace-nowrap shrink-0 lg:hidden cursor-pointer"
            >
              <History className="h-4 w-4 text-[#00D4FF]" aria-hidden="true" />
              <span>{t.historyLabel}</span>
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                ({sessions.length})
              </span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="max-w-[220px] truncate font-display text-lg font-semibold text-white sm:max-w-md sm:text-xl">
                  {activeSession.title === 'New Conversation' ? t.newConversation : activeSession.title}
                </h1>
              </div>
              <div className="mt-0.5 text-xs text-slate-400 tabular-nums">
                {userMessageCount === 0
                  ? t.readyForIntel
                  : `${userMessageCount} ${userMessageCount === 1 ? t.questionSingular : t.questionPlural}`}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onChangeTopicFocus && (
              <>
                <label htmlFor="chat-topic-focus" className="sr-only">
                  {t.topicFocusLabel}
                </label>
                <select
                  id="chat-topic-focus"
                  value={activeSession.topicFocus}
                  onChange={(e) =>
                    onChangeTopicFocus(activeSession.id, e.target.value as ChatTopicFocus)
                  }
                  aria-label={t.topicFocusLabel}
                  className="min-h-[44px] rounded-lg border border-white/10 bg-[#11151E] px-2.5 text-xs font-medium text-slate-200 focus:border-[#00D4FF] focus:outline-none cursor-pointer"
                >
                  {CHAT_TOPIC_FOCUS_OPTIONS.map((focus) => (
                    <option key={focus} value={focus}>
                      {translateChatTopicFocus(focus, language)}
                    </option>
                  ))}
                </select>
              </>
            )}

            <button
              type="button"
              onClick={handleCreateNewThread}
              aria-label={t.newConversation}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#00D4FF]/40 bg-[#0D1A26] px-3 text-xs font-semibold text-[#00D4FF] transition-colors hover:bg-[#00D4FF]/15 whitespace-nowrap shrink-0 lg:hidden cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t.newShort}</span>
            </button>

            <label htmlFor="radahn-voice-preset" className="sr-only">
              {language === 'ar' ? 'اختر صوت RADAHN' : 'Select RADAHN voice'}
            </label>
            <select
              id="radahn-voice-preset"
              value={voicePreset}
              onChange={(e) => onChangeVoicePreset(e.target.value as VoicePresetId)}
              aria-label={language === 'ar' ? 'اختر صوت RADAHN' : 'Select RADAHN voice'}
              className="min-h-[44px] rounded-lg border border-white/10 bg-[#11151E] px-2.5 text-xs font-medium text-slate-200 focus:border-[#00D4FF] focus:outline-none cursor-pointer"
            >
              {VOICE_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onToggleAutoReadVoice}
              aria-pressed={autoReadVoice}
              aria-label={autoReadVoice ? t.autoReadOn : t.autoReadOff}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                autoReadVoice
                  ? 'border-[#00D4FF]/45 bg-[#00D4FF]/15 text-[#00D4FF]'
                  : 'border-white/10 bg-[#11151E] text-slate-300 hover:border-white/20 hover:text-white'
              }`}
            >
              {autoReadVoice ? (
                <>
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                  <span>{t.autoReadOn}</span>
                </>
              ) : (
                <>
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                  <span>{t.autoReadOff}</span>
                </>
              )}
            </button>

            {messages.length > 1 && (
              <button
                type="button"
                onClick={onClearChat}
                aria-label={t.clear}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/10 px-3 text-xs font-medium text-slate-300 transition-colors hover:border-white/20 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.clear}</span>
              </button>
            )}
          </div>
        </div>

        {/* Autonomous Live Camera & Screen Diagnostic Feed */}
        <div className="pt-4">
          <VisionFeedDock
            title={t.chatVisionTitle}
            subtitle={t.chatVisionSubtitle}
            accent="cyan"
            videoRef={visionFeed.videoRef}
            sourceType={visionFeed.sourceType}
            status={visionFeed.status}
            isPaused={visionFeed.isPaused}
            isAnalyzing={visionFeed.isAnalyzing}
            scanCount={visionFeed.scanCount}
            lastScannedAt={visionFeed.lastScannedAt}
            lastPreviewUrl={visionFeed.lastPreviewUrl}
            errorMsg={visionFeed.errorMsg}
            intervalMs={visionIntervalMs}
            onChangeIntervalMs={setVisionIntervalMs}
            onStartScreen={() => void visionFeed.startScreenFeed()}
            onStartCamera={() => void visionFeed.startCameraFeed()}
            onUploadFrame={(file) => void visionFeed.analyzeUploadedFile(file)}
            onScanNow={() => void visionFeed.scanNow()}
            onTogglePause={visionFeed.togglePause}
            onStop={visionFeed.stopFeed}
            onClearError={visionFeed.clearError}
            testIdPrefix="chat-vision"
          />
          {lastDiagnosticNote && (
            <p className="mt-2 px-1 text-[11px] text-slate-400">{lastDiagnosticNote}</p>
          )}
        </div>

        {/* Message Feed */}
        <div aria-live="polite" className="flex-1 space-y-4 py-4">
          {messages.map((msg, msgIndex) => {
            const isUser = msg.role === 'user';
            const isRefusal = msg.kind === 'refusal';
            const isError = msg.kind === 'error';
            const isPlayingThis = playingVoiceId === msg.id;
            const isLoadingThis = loadingVoiceId === msg.id;
            const isCopied = copiedMsgId === msg.id;

            if (isUser) {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-ee-sm border border-[#00D4FF]/25 bg-[#122030] px-4 py-3 text-sm leading-relaxed text-white sm:max-w-[75%]">
                    {msg.content}
                  </div>
                </div>
              );
            }

            if (isRefusal) {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div
                    data-testid="agent-refusal-message"
                    className="max-w-[88%] rounded-2xl rounded-es-sm border border-amber-500/35 bg-[#16130E] px-4 py-3 text-sm font-medium text-amber-100 sm:max-w-[78%]"
                  >
                    <p>{msg.content}</p>
                    <div className="mt-2 flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => onSpeakText(msg.id, msg.content)}
                        aria-label={isPlayingThis ? t.stopAudio : t.listen}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-500/25 px-2.5 text-xs font-medium text-amber-200 hover:bg-amber-500/10 cursor-pointer"
                      >
                        {isLoadingThis ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : isPlayingThis ? (
                          <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isLoadingThis ? t.generatingAudio : isPlayingThis ? t.stopAudio : t.listen}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            if (isError) {
              const fallbackRetryPrompt =
                msg.retryPrompt ||
                messages
                  .slice(0, msgIndex)
                  .reverse()
                  .find((prev) => prev.role === 'user')?.content;

              return (
                <div key={msg.id} className="flex justify-start">
                  <div
                    role="alert"
                    className="max-w-[88%] rounded-2xl rounded-es-sm border border-rose-500/40 bg-[#1B1014] px-4 py-3 text-sm text-rose-200 sm:max-w-[78%]"
                  >
                    <p>{msg.content}</p>
                    {fallbackRetryPrompt && (
                      <div className="mt-2.5 flex items-center justify-end">
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() => {
                            if (onRetryMessage) {
                              void onRetryMessage(msg.id, fallbackRetryPrompt);
                            } else {
                              void onSendMessage(fallbackRetryPrompt);
                            }
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 text-xs font-medium text-rose-100 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t.retryBtn}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            const alreadySaved = msg.bossGuide ? savedBossIds.has(msg.bossGuide.id) : false;

            const displayContent =
              msg.id === 'welcome-1' ? t.chatWelcomeMessage : msg.content;
            const plainTextContent = stripMarkdownToPlainText(displayContent);

            return (
              <div key={msg.id} className="flex justify-start">
                <div className="w-full max-w-[96%] rounded-2xl rounded-es-sm border border-white/[0.08] bg-[#11151E] p-4 text-sm leading-relaxed text-slate-200 sm:max-w-[90%]">
                  {renderChatMarkdown(displayContent)}

                  <SourceCitations sources={msg.sources} accentColor="cyan" />

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSpeakText(msg.id, plainTextContent)}
                      aria-label={isPlayingThis ? t.stopAudio : t.listen}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isPlayingThis
                          ? 'border-[#00D4FF]/50 bg-[#00D4FF]/15 text-[#00D4FF]'
                          : 'border-white/10 bg-[#0C0F16] text-slate-300 hover:border-[#00D4FF]/40 hover:text-white'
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

                    <button
                      type="button"
                      onClick={() => handleCopyMessage(msg.id, plainTextContent)}
                      aria-label={t.copy}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#0C0F16] px-3 text-xs font-medium text-slate-300 transition-colors hover:border-[#00D4FF]/40 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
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

                  {msg.bossGuide && (
                    <div className="mt-4 border-t border-white/[0.08] pt-4">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#10B981]">
                          {language === 'ar'
                            ? 'ملف الزعيم والعتاد المقترح'
                            : 'Structured Boss Dossier & Loadout'}
                        </span>
                        <button
                          type="button"
                          disabled={alreadySaved}
                          onClick={() => msg.bossGuide && onSaveBossGuide(msg.bossGuide)}
                          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            alreadySaved
                              ? 'border border-[#10B981]/30 bg-[#10B981]/10 text-[#10B981]'
                              : 'bg-[#00D4FF] text-[#090B10] hover:bg-[#38DFFF]'
                          }`}
                        >
                          {alreadySaved ? (
                            <>
                              <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              {language === 'ar' ? 'تم الحفظ في مركز الزعماء' : 'Saved to Boss Hub'}
                            </>
                          ) : (
                            <>
                              <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                              {language === 'ar' ? 'حفظ في مركز الزعماء' : 'Save to Boss Hub'}
                            </>
                          )}
                        </button>
                      </div>
                      <BossGuideDetails
                        guide={msg.bossGuide}
                        compact
                        playingVoiceId={playingVoiceId}
                        loadingVoiceId={loadingVoiceId}
                        onSpeakText={onSpeakText}
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {isLoading && (
            <div className="flex justify-start">
              <div className="rounded-2xl rounded-es-sm border border-white/[0.08] bg-[#11151E] px-4 py-3 text-xs font-medium text-slate-300">
                {language === 'ar' ? 'جارٍ جلب المعلومات التكتيكية...' : 'Fetching tactical intel...'}
              </div>
            </div>
          )}

          {/* Quick Tactical Prompts on Fresh Conversations */}
          {messages.length <= 1 && !isLoading && (
            <section aria-label={t.quickPromptsTitle} className="pt-2">
              <div className="mb-2.5 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-300">
                  {t.quickPromptsTitle}
                </h2>
                <span className="text-[11px] text-slate-500">
                  {t.quickPromptsSubtitle}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {STARTER_PROMPTS_BY_LANG[language].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      void onSendMessage(item.prompt);
                    }}
                    className="flex min-h-[54px] flex-col items-start justify-center rounded-xl border border-white/[0.08] bg-[#11151E] px-3.5 py-2.5 text-start transition-colors hover:border-[#00D4FF]/40 hover:bg-[#161C28] cursor-pointer"
                  >
                    <span className="text-[11px] font-medium text-[#00D4FF]">
                      {item.category}
                    </span>
                    <span className="mt-0.5 text-xs font-medium text-slate-100">
                      {item.label}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <div ref={endRef} />
        </div>

        {/* Sticky Composer + Instant Boss Match Docked Above Bottom Navigation */}
        <div className="sticky bottom-[70px] z-20 mt-auto space-y-2 pt-2">
          {voiceError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-[#1A140B]/95 px-3 py-2 text-xs text-amber-200 backdrop-blur-md"
            >
              <span>{voiceError}</span>
              <button
                type="button"
                onClick={onClearVoiceError}
                aria-label={t.close}
                className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-amber-200 hover:bg-white/10 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {instantMatches.length > 0 && (
            <div
              aria-label={t.instantMatchesAria}
              className="flex items-center gap-2 overflow-x-auto rounded-xl border border-[#10B981]/30 bg-[#0D1517]/95 px-3 py-2 backdrop-blur-md"
            >
              <Zap className="h-3.5 w-3.5 shrink-0 text-[#10B981]" aria-hidden="true" />
              <span className="text-[11px] font-medium text-[#10B981] whitespace-nowrap shrink-0">
                {language === 'ar' ? 'نتيجة فورية:' : 'Instant Hub:'}
              </span>
              {instantMatches.map((guide) => (
                <button
                  key={guide.id}
                  type="button"
                  onClick={() => onOpenBossGuide(guide.id)}
                  className="min-h-[32px] rounded-lg border border-white/10 bg-[#11151E] px-2.5 text-xs font-medium text-white hover:border-[#00D4FF]/50 hover:text-[#00D4FF] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {guide.bossName}
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#11151E]/95 p-1.5 shadow-xl backdrop-blur-md"
          >
            <label htmlFor="chat-prompt-input" className="sr-only">
              {t.askRadahnPlaceholder}
            </label>
            <input
              id="chat-prompt-input"
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder={t.askRadahnPlaceholder}
              disabled={isLoading}
              className="min-h-[44px] flex-1 bg-transparent px-3 text-sm text-white placeholder:text-slate-400 focus:outline-none disabled:opacity-60"
            />

            <button
              type="submit"
              disabled={!inputValue.trim() || isLoading}
              aria-label={t.send}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl bg-[#00D4FF] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#38DFFF] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t.send}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
