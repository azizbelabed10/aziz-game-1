import type {
  ProgressAgentMessage,
  ProgressAgentSessionState,
  ProgressRunGoal,
} from '../types/gaming.ts';

export const PROGRESS_AGENT_WELCOME_MESSAGE: ProgressAgentMessage = {
  id: 'progress-agent-welcome',
  role: 'agent',
  content:
    '**Sonic** (AI Progress & Achievement Tracker) ready with **Missable Radar** and **Spoiler Shield** active. Tell me: (1) your **Game Title**, (2) your **current chapter or location**, and (3) whether you want a **casual story run** or **100% Platinum/completion**.',
  timestamp: '2026-11-18T00:00:00.000Z',
};

export function createDefaultProgressAgentState(
  overrides?: Partial<ProgressAgentSessionState>
): ProgressAgentSessionState {
  return {
    gameTitle: '',
    currentChapter: '',
    runGoal: '100%',
    spoilerShieldEnabled: true,
    completionEstimatePct: 0,
    completedMilestones: [],
    activeMissableAlerts: [],
    messages: [PROGRESS_AGENT_WELCOME_MESSAGE],
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function normalizeRunGoal(val?: string): ProgressRunGoal {
  return val === 'casual' ? 'casual' : '100%';
}

export function clampCompletionPct(val?: number): number {
  if (typeof val !== 'number' || Number.isNaN(val)) return 0;
  return Math.max(0, Math.min(100, Math.round(val)));
}

const VAGUE_START_RE =
  /^(hi|hello|hey|start|begin|help|help me|track progress|track my game|new session|ready|مرحبا|أهلا|اهلا|ابدأ|ساعدني|مساعدة|تتبع التقدم|جلسة جديدة|جاهز)[!.?\s؟]*$/i;

export function needsInitialProgressScope(
  state: Pick<ProgressAgentSessionState, 'gameTitle' | 'currentChapter'>,
  message: string
): boolean {
  const trimmed = message.trim();
  if (!trimmed) return true;
  if (!state.gameTitle.trim() && VAGUE_START_RE.test(trimmed)) {
    return true;
  }
  return false;
}

export function buildProgressInitializationPrompt(lang: 'en' | 'ar' = 'en'): string {
  if (lang === 'ar') {
    return [
      'قبل أن أفعّل **رادار الإنجازات القابلة للفوات** وأفضل مسار، شاركني 3 تفاصيل سريعة:',
      '1. **اسم اللعبة** (مثل *Elden Ring* أو *Baldur\'s Gate 3* أو *Persona 5 Royal*)',
      '2. **الفصل / الموقع الحالي** (لإبقاء تروفيز نهاية اللعبة محمية من الحرق)',
      '3. **هدف اللعب** — **إنهاء القصة** أم **تختيم 100% / بلاتينيوم**',
    ].join('\n');
  }
  return [
    'Before I lock in your **Missable Achievement Radar** and optimal route, share 3 quick details:',
    '1. **Game Title** (e.g. *Elden Ring*, *Baldur\'s Gate 3*, *Persona 5 Royal*)',
    '2. **Current Chapter / Location** (so secret late-game trophies stay shielded)',
    '3. **Run Goal** — **Casual Story Run** or **100% Platinum/Completion**',
  ].join('\n');
}

export interface ProgressInlineSegment {
  text: string;
  bold: boolean;
  italic: boolean;
}

export function formatProgressLines(content: string): string[] {
  const expanded = content
    .replace(/\r\n/g, '\n')
    .replace(
      /\s+(?=\*\*(?:Current Status|Newly Completed|Missable Alert|Next Optimal Route|Achievement Name & Type|Requirement|Fastest Method \/ Farm Spot|الحالة الحالية|المكتمل حديثاً|تنبيه قابل للفوات|المسار الأمثل التالي|اسم الإنجاز ونوعه|المتطلب|أسرع طريقة))/g,
      '\n'
    )
    .replace(/\s+(?=-\s+\*\*)/g, '\n');
  return expanded.split('\n');
}

export function parseProgressInlineSegments(line: string): ProgressInlineSegment[] {
  const segments: ProgressInlineSegment[] = [];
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

export function appendProgressAgentTurn(
  state: ProgressAgentSessionState,
  userMessage: ProgressAgentMessage,
  agentMessage: ProgressAgentMessage,
  updates?: {
    detectedGame?: string;
    updatedChapter?: string;
    completionEstimatePct?: number;
    newlyCompleted?: string[];
    missableAlert?: string;
  }
): ProgressAgentSessionState {
  const nextGame =
    updates?.detectedGame && updates.detectedGame.trim() && !state.gameTitle.trim()
      ? updates.detectedGame.trim()
      : state.gameTitle;

  const nextChapter =
    updates?.updatedChapter && updates.updatedChapter.trim()
      ? updates.updatedChapter.trim()
      : state.currentChapter;

  const nextPct =
    typeof updates?.completionEstimatePct === 'number' && !Number.isNaN(updates.completionEstimatePct)
      ? clampCompletionPct(updates.completionEstimatePct)
      : state.completionEstimatePct;

  const incomingMilestones = Array.isArray(updates?.newlyCompleted)
    ? updates.newlyCompleted.map((m) => m.trim()).filter(Boolean)
    : [];

  const mergedMilestones = [...state.completedMilestones];
  for (const item of incomingMilestones) {
    if (!mergedMilestones.some((existing) => existing.toLowerCase() === item.toLowerCase())) {
      mergedMilestones.push(item);
    }
  }

  const incomingAlert = updates?.missableAlert?.trim();
  const mergedAlerts = [...state.activeMissableAlerts];
  if (
    incomingAlert &&
    !mergedAlerts.some((existing) => existing.toLowerCase() === incomingAlert.toLowerCase())
  ) {
    mergedAlerts.unshift(incomingAlert);
  }

  return {
    ...state,
    gameTitle: nextGame,
    currentChapter: nextChapter,
    completionEstimatePct: nextPct,
    completedMilestones: mergedMilestones.slice(-24),
    activeMissableAlerts: mergedAlerts.slice(0, 6),
    messages: [...state.messages, userMessage, agentMessage],
    updatedAt: new Date().toISOString(),
  };
}

export function extractProgressMetadataFromReply(
  replyText: string,
  fallbackPct = 0
): {
  updatedChapter: string;
  completionEstimatePct: number;
  newlyCompleted: string[];
  missableAlert: string;
} {
  let updatedChapter = '';
  let completionEstimatePct = clampCompletionPct(fallbackPct);
  const newlyCompleted: string[] = [];
  let missableAlert = '';

  const lines = replyText.replace(/\r\n/g, '\n').split('\n');
  let inNewlyCompleted = false;
  let inMissableAlert = false;
  const missableParts: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const cleanLine = line.replace(/\*\*/g, '').trim();

    const statusMatch = cleanLine.match(/^(?:Current Status|الحالة الحالية)\s*:\s*(.+)$/i);
    if (statusMatch) {
      inNewlyCompleted = false;
      inMissableAlert = false;
      const statusBody = statusMatch[1].trim();
      const pctMatch = statusBody.match(/~?(\d{1,3})\s*%\s*(?:complete|مكتمل)?/i);
      if (pctMatch) {
        completionEstimatePct = clampCompletionPct(Number(pctMatch[1]));
      }
      const chapterPart = statusBody
        .split(/\s*[—\-|]\s*~?\d{1,3}%/)[0]
        .replace(/^\[|\]$/g, '')
        .trim();
      if (chapterPart && !/^(chapter\/region|unknown|unset|غير محدد)$/i.test(chapterPart)) {
        updatedChapter = chapterPart;
      }
      continue;
    }

    if (/^(?:Newly Completed|المكتمل حديثاً)\s*:/i.test(cleanLine)) {
      inNewlyCompleted = true;
      inMissableAlert = false;
      const inlineRest = cleanLine.replace(/^(?:Newly Completed|المكتمل حديثاً)\s*:\s*/i, '').trim();
      if (inlineRest && !/^(none|n\/a|لا يوجد)/i.test(inlineRest)) {
        const cleaned = inlineRest.replace(/^[-*•]\s*/, '').trim();
        if (cleaned) newlyCompleted.push(cleaned);
      }
      continue;
    }

    if (/^(?:Missable Alert|تنبيه قابل للفوات)(?:\s*\([^)]*\))?\s*:/i.test(cleanLine)) {
      inNewlyCompleted = false;
      inMissableAlert = true;
      const inlineAlert = cleanLine
        .replace(/^(?:Missable Alert|تنبيه قابل للفوات)(?:\s*\([^)]*\))?\s*:\s*/i, '')
        .trim();
      if (inlineAlert && !/^(none|no missables|n\/a|لا يوجد)/i.test(inlineAlert)) {
        missableParts.push(inlineAlert.replace(/^[-*•]\s*/, '').trim());
      }
      continue;
    }

    if (/^(?:Next Optimal Route|Achievement Name|Requirement|Fastest Method|المسار الأمثل التالي|اسم الإنجاز|المتطلب|أسرع طريقة)/i.test(cleanLine)) {
      inNewlyCompleted = false;
      inMissableAlert = false;
      continue;
    }

    if (inNewlyCompleted && /^[-*•]\s+/.test(cleanLine)) {
      const item = cleanLine.replace(/^[-*•]\s+/, '').trim();
      if (item && !/^(none|n\/a|لا يوجد)/i.test(item)) {
        newlyCompleted.push(item);
      }
    } else if (inMissableAlert && /^[-*•]\s+/.test(cleanLine)) {
      const item = cleanLine.replace(/^[-*•]\s+/, '').trim();
      if (item && !/^(none|no missables|n\/a|لا يوجد)/i.test(item)) {
        missableParts.push(item);
      }
    }
  }

  missableAlert = missableParts.join(' · ');

  return {
    updatedChapter,
    completionEstimatePct,
    newlyCompleted: newlyCompleted.slice(0, 8),
    missableAlert,
  };
}
