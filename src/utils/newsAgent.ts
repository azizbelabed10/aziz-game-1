import type {
  NewsAgentFocus,
  NewsAgentMessage,
  NewsAgentSessionState,
} from '../types/gaming.ts';

export const NEWS_AGENT_WELCOME_MESSAGE: NewsAgentMessage = {
  id: 'news-agent-welcome',
  role: 'agent',
  content: [
    '**Headline / TL;DR:** **Chloe** (Live Ops Intel) ready — verified patch impacts, server alerts, expiring drops, and release dates with zero clickbait.',
    '- **Patch & Update Translator:** Paste or name any game for 3–5 concrete buffs, nerfs, bug fixes, and performance notes.',
    '- **Freebies & Expiring Drops:** Surface active Epic/PS Plus/Game Pass freebies, redeem codes, and Twitch Drops first.',
    '- **Release & Server Radar:** Confirm launch dates, open betas, delays, and live server outages.',
    '- **Meta & Breaking Issues:** Spot post-patch crash waves, server lag, or sudden meta shifts.',
  ].join('\n'),
  timestamp: '2026-11-19T00:00:00.000Z',
};

export function createDefaultNewsAgentState(
  overrides?: Partial<NewsAgentSessionState>
): NewsAgentSessionState {
  return {
    focusMode: 'all',
    gameOrPlatformFilter: '',
    messages: [NEWS_AGENT_WELCOME_MESSAGE],
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function normalizeNewsAgentFocus(val?: string): NewsAgentFocus {
  if (
    val === 'patches' ||
    val === 'releases' ||
    val === 'freebies' ||
    val === 'meta'
  ) {
    return val;
  }
  return 'all';
}

export function formatNewsFocusLabel(
  focus: NewsAgentFocus,
  lang: 'en' | 'ar' = 'en'
): string {
  if (lang === 'ar') {
    switch (focus) {
      case 'patches':
        return 'مترجم التحديثات';
      case 'releases':
        return 'الإصدارات والخوادم';
      case 'freebies':
        return 'المجانيات والهدايا';
      case 'meta':
        return 'الميتا والأعطال';
      default:
        return 'كل البث الحي';
    }
  }
  switch (focus) {
    case 'patches':
      return 'Patch Translator';
    case 'releases':
      return 'Releases & Servers';
    case 'freebies':
      return 'Freebies & Drops';
    case 'meta':
      return 'Meta & Issues';
    default:
      return 'All Live Ops';
  }
}

const EXPLICIT_RUMOR_RE =
  /\b(leak|leaks|leaked|rumor|rumors|rumour|rumours|datamine|datamined|datamines|insider|unverified)\b|(?:تسريب|تسريبات|شائعة|شائعات|إشاعة)/i;

export function userExplicitlyAskedForRumors(message: string): boolean {
  return EXPLICIT_RUMOR_RE.test(message);
}

const OUT_OF_LANE_WALKTHROUGH_RE =
  /\b(full walkthrough|step[- ]by[- ]step walkthrough|how do i beat|beat (this|the) boss|boss strategy|boss phases|dodge timing|build calculator|dps calculator|stat spread|hardware troubleshooting|fps stutter fix|blue screen|bsod|driver rollback|trophy roadmap|platinum roadmap|missable achievement)\b/i;

const NEWS_SIGNAL_RE =
  /\b(patch|update|hotfix|nerf|buff|release date|delay|beta|server|maintenance|outage|free|freebie|redeem code|twitch drop|ps plus|game pass|epic games|discount|meta|crash wave|news)\b|(?:تحديث|باتش|خادم|سيرفر|صيانة|مجانية|هدايا|تخفيض|أخبار|موعد إصدار)/i;

export function detectOutOfLaneRequest(
  message: string,
  lang: 'en' | 'ar' = 'en'
): {
  outOfLane: boolean;
  redirectTarget?: 'Game Guides' | 'Boss & Build Hub' | 'Progress Tracker' | 'Chat Assistant';
  redirectMessage?: string;
} {
  const trimmed = message.trim();
  if (!trimmed || NEWS_SIGNAL_RE.test(trimmed)) {
    return { outOfLane: false };
  }

  if (!OUT_OF_LANE_WALKTHROUGH_RE.test(trimmed)) {
    return { outOfLane: false };
  }

  const isAr = lang === 'ar';

  if (/\b(boss|phases|dodge timing|build calculator|dps calculator|stat spread)\b/i.test(trimmed)) {
    return {
      outOfLane: true,
      redirectTarget: 'Boss & Build Hub',
      redirectMessage: isAr
        ? '**العنوان / الملخص:** ميكانيكيات الزعماء وحسابات العتاد مكانها في **مركز الزعماء والعتاد** — هذه القناة مخصصة للأخبار الموثقة والتحديثات والخوادم والهدايا.\n- **الإجراء:** انتقل إلى **الزعماء والعتاد** من الشريط السفلي لتحليل المراحل والعتاد.'
        : '**Headline / TL;DR:** Boss mechanics and build calculators belong in the **Boss & Build Hub** agent — this channel tracks verified news, patches, servers, and drops.\n- **Action:** Switch to **Boss & Build Hub** (bottom nav) for phase-locked counters and stat loadouts.',
    };
  }

  if (/\b(trophy roadmap|platinum roadmap|missable achievement)\b/i.test(trimmed)) {
    return {
      outOfLane: true,
      redirectTarget: 'Progress Tracker',
      redirectMessage: isAr
        ? '**العنوان / الملخص:** خرائط التروفيز وفحص المهام القابلة للفوات موجودة في **متتبع التقدم**.\n- **الإجراء:** افتح **التقدم** من الشريط السفلي لتخطيط الإنجازات وتجنب نقاط اللاعودة.'
        : '**Headline / TL;DR:** Achievement roadmaps and missable scans live in the **Progress Tracker** agent.\n- **Action:** Open **Progress Tracker** (bottom nav) to map trophies and avoid points of no return.',
    };
  }

  if (/\b(hardware troubleshooting|fps stutter fix|blue screen|bsod|driver rollback)\b/i.test(trimmed)) {
    return {
      outOfLane: true,
      redirectTarget: 'Chat Assistant',
      redirectMessage: isAr
        ? '**العنوان / الملخص:** تشخيص أعطال الهاردوير المتقدم يتم في **المساعد الذكي** وليس في أخبار الألعاب.\n- **الإجراء:** افتح **المحادثة** من الشريط السفلي واذكر مواصفات جهازك للتشخيص الفوري.'
        : '**Headline / TL;DR:** Deep hardware troubleshooting is handled in **Chat Assistant** rather than Live Ops News.\n- **Action:** Open **Chat Assistant** (bottom nav) with your GPU/OS specs for step-by-step diagnostics.',
    };
  }

  return {
    outOfLane: true,
    redirectTarget: 'Game Guides',
    redirectMessage: isAr
      ? '**العنوان / الملخص:** أدلة التختيم الكاملة ومسارات التقدم مكانها في **أدلة الألعاب** — هذا الوكيل مخصص للأخبار والتحديثات وحالة الخوادم والهدايا.\n- **الإجراء:** افتح **الأدلة** من الشريط السفلي لخطوات التختيم بدون حرق.'
      : '**Headline / TL;DR:** Full walkthroughs and step-by-step progression belong in **Game Guides** — this agent strictly delivers news, patches, server radar, and drops.\n- **Action:** Open **Game Guides** (bottom nav) for spoiler-shielded walkthrough steps.',
  };
}

const FILLER_PREFIX_RE =
  /^(?:here(?:'s| is) (?:the |your )?(?:latest )?(?:gaming )?(?:news|updates?|intel|summary|breakdown)[^:\n]*[:\-]?\s*|sure[,!]?\s*here[^:\n]*[:\-]?\s*)/i;

export function sanitizeNewsAgentReply(rawText: string): {
  content: string;
  actionDeadline?: string;
} {
  const cleaned = rawText
    .replace(/\r\n/g, '\n')
    .trim()
    .replace(FILLER_PREFIX_RE, '')
    .trim();

  const lines = cleaned.split('\n');
  let actionDeadline: string | undefined;

  for (const line of lines) {
    const m = line.match(
      /^\s*(?:[-*]\s*)?\*\*(?:Action\s*\/\s*Deadline|الإجراء\s*\/\s*الموعد النهائي)[^:]*:\*\*\s*(.+)$/i
    );
    if (m && m[1]?.trim()) {
      actionDeadline = m[1].trim();
      break;
    }
    const plainMatch = line.match(
      /^\s*(?:[-*]\s*)?(?:Action\s*\/\s*Deadline|الإجراء\s*\/\s*الموعد النهائي)\s*:\s*(.+)$/i
    );
    if (plainMatch && plainMatch[1]?.trim()) {
      actionDeadline = plainMatch[1].trim();
      break;
    }
  }

  return {
    content: cleaned,
    actionDeadline,
  };
}

export function formatNewsAgentLines(content: string): string[] {
  const expanded = content
    .replace(/\r\n/g, '\n')
    .replace(
      /\s+(?=\*\*(?:Headline\s*\/\s*TL;DR|Key Updates|Action\s*\/\s*Deadline|العنوان\s*\/\s*الملخص|أهم التحديثات|الإجراء\s*\/\s*الموعد النهائي))/gi,
      '\n'
    )
    .replace(/\s+(?=-\s+\*\*)/g, '\n');
  return expanded.split('\n');
}

export interface NewsInlineSegment {
  text: string;
  bold: boolean;
  italic: boolean;
}

export function parseNewsAgentInlineSegments(line: string): NewsInlineSegment[] {
  const segments: NewsInlineSegment[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;

  for (const match of line.matchAll(tokenRegex)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      segments.push({ text: line.slice(lastIndex, idx), bold: false, italic: false });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      segments.push({ text: token.slice(2, -2), bold: true, italic: false });
    } else {
      segments.push({ text: token.slice(1, -1), bold: false, italic: true });
    }
    lastIndex = idx + token.length;
  }

  if (lastIndex < line.length) {
    segments.push({ text: line.slice(lastIndex), bold: false, italic: false });
  }

  return segments.length > 0 ? segments : [{ text: line, bold: false, italic: false }];
}

export function appendNewsAgentTurn(
  state: NewsAgentSessionState,
  userMessage: NewsAgentMessage,
  agentMessage: NewsAgentMessage,
  updates?: {
    focusMode?: NewsAgentFocus;
  }
): NewsAgentSessionState {
  return {
    ...state,
    focusMode: updates?.focusMode ?? state.focusMode,
    messages: [...state.messages, userMessage, agentMessage],
    updatedAt: new Date().toISOString(),
  };
}

export const NEWS_AGENT_SEARCH_TIMEOUT_MS = 8_500;
export const NEWS_AGENT_MODEL_TIMEOUT_MS = 8_500;
export const SEARCH_GROUNDING_COOLDOWN_MS = 15 * 60 * 1000;

export interface NewsAgentAttemptSpec {
  model: string;
  thinkingTier: 'minimal' | 'low';
  useSearch: boolean;
  timeoutMs: number;
}

export function buildNewsAgentAttemptPlan(params: {
  fastModel: string;
  fallbackModel: string;
  hasLiveFeedContext: boolean;
  searchCooldownUntil: number;
  preferSearch?: boolean;
  nowMs?: number;
}): NewsAgentAttemptSpec[] {
  const now = params.nowMs ?? Date.now();
  const canTrySearch =
    (params.preferSearch || !params.hasLiveFeedContext) && now >= params.searchCooldownUntil;

  const tierForModel = (model: string): 'minimal' | 'low' =>
    model === 'gemini-4-hydrogen' ? 'low' : 'minimal';

  const plan: NewsAgentAttemptSpec[] = [];
  if (canTrySearch) {
    plan.push({
      model: params.fastModel,
      thinkingTier: tierForModel(params.fastModel),
      useSearch: true,
      timeoutMs: NEWS_AGENT_SEARCH_TIMEOUT_MS,
    });
    if (params.fallbackModel && params.fallbackModel !== params.fastModel) {
      plan.push({
        model: params.fallbackModel,
        thinkingTier: tierForModel(params.fallbackModel),
        useSearch: true,
        timeoutMs: NEWS_AGENT_SEARCH_TIMEOUT_MS,
      });
    }
  }

  plan.push({
    model: params.fastModel,
    thinkingTier: tierForModel(params.fastModel),
    useSearch: false,
    timeoutMs: NEWS_AGENT_MODEL_TIMEOUT_MS,
  });

  if (params.fallbackModel && params.fallbackModel !== params.fastModel) {
    plan.push({
      model: params.fallbackModel,
      thinkingTier: tierForModel(params.fallbackModel),
      useSearch: false,
      timeoutMs: NEWS_AGENT_MODEL_TIMEOUT_MS,
    });
  }

  return plan;
}

export function isQuotaExhaustedError(err: unknown): boolean {
  const errObj = err as { status?: number; message?: string };
  const status = errObj?.status;
  const msg = String(errObj?.message ?? err ?? '');
  return (
    status === 429 ||
    msg.includes('"code":429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota')
  );
}

export function isTransientUnavailableError(err: unknown): boolean {
  const errObj = err as { status?: number; message?: string };
  const msg = String(errObj?.message ?? err ?? '');
  return (
    errObj?.status === 503 ||
    msg.includes('"code":503') ||
    msg.includes('UNAVAILABLE') ||
    msg.toLowerCase().includes('high demand')
  );
}

export function isRetryableNewsAttemptError(err: unknown, wasSearchAttempt: boolean): boolean {
  const errObj = err as { status?: number; message?: string };
  const msg = String(errObj?.message ?? err ?? '');
  return (
    wasSearchAttempt ||
    isQuotaExhaustedError(err) ||
    isTransientUnavailableError(err) ||
    errObj?.status === 404 ||
    msg.toLowerCase().includes('timeout') ||
    msg.toLowerCase().includes('aborted')
  );
}

