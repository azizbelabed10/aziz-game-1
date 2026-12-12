import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  STRICT_REFUSAL,
  getStrictRefusal,
  isDefinitelyOffTopic,
  normalizeAgentReply,
} from './src/utils/topicGuard.ts';
import {
  buildPsnGameLink,
  buildPsnProfileUrls,
  normalizePsnId,
  parsePsnProfileHtml,
} from './src/utils/psnProfiles.ts';
import {
  normalizeAchievementsPayload,
  parsePsnGameTrophiesHtml,
  resolveGameInput,
} from './src/utils/psnTrophies.ts';
import {
  normalizeVoiceName,
  sanitizeSpeechText,
} from './src/utils/voiceHelpers.ts';
import {
  NEWS_AUTO_REFRESH_INTERVAL_MS,
  NEWS_PLATFORM_OPTIONS,
  type RawFeedArticle,
  extractGroundingSources,
  formatPulseDigest,
  formatTelegramHtmlPulse,
  isNewsPulseStale,
  parseGamingNewsDigest,
  parseRssFeedXml,
  selectArticlesForPlatform,
  synthesizePulseFromFeedArticles,
} from './src/utils/gamingNews.ts';
import {
  DEFAULT_SCHEDULE_TIME,
  type NormalizedTelegramTarget,
  findDueScheduleSlot,
  formatTelegramGatewayError,
  getLocalClockParts,
  normalizeSendTimes,
  normalizeTelegramTarget,
  sanitizeTimeZone,
  shouldMarkSlotDispatched,
} from './src/utils/newsSchedule.ts';
import {
  buildInitializationPrompt,
  needsInitialGameScope,
  normalizeHintPreference,
} from './src/utils/guideAgent.ts';
import {
  formatPhaseLabel,
  isDeathReport,
  isFullBreakdownRequest,
  normalizePhaseCap,
} from './src/utils/bossCoach.ts';
import {
  buildProgressInitializationPrompt,
  clampCompletionPct,
  extractProgressMetadataFromReply,
  needsInitialProgressScope,
  normalizeRunGoal,
} from './src/utils/progressAgent.ts';
import {
  NEWS_AGENT_MODEL_TIMEOUT_MS,
  NEWS_AGENT_SEARCH_TIMEOUT_MS,
  SEARCH_GROUNDING_COOLDOWN_MS,
  buildNewsAgentAttemptPlan,
  detectOutOfLaneRequest,
  formatNewsFocusLabel,
  isQuotaExhaustedError,
  isRetryableNewsAttemptError,
  normalizeNewsAgentFocus,
  sanitizeNewsAgentReply,
  userExplicitlyAskedForRumors,
} from './src/utils/newsAgent.ts';
import {
  DEFAULT_GEMINI_TIMEOUT_MS,
  ModelHealthTracker,
  PRIMARY_FAST_MODEL,
  SECONDARY_FAST_MODEL,
  TimedResponseCache,
  buildDefaultFastCandidates,
  buildGroundedAttemptPlan,
  isDailyQuotaExhaustedError,
  isQuotaOrRateLimitError,
  isRetryableFastModelError,
  parseGroundedTagBlock,
} from './src/utils/fastGemini.ts';
import {
  normalizeBossVisionResult,
  normalizeChatVisionResult,
  normalizeMapVisionResult,
  normalizeProgressVisionResult,
} from './src/utils/visionAgents.ts';
import {
  DEFAULT_AUTONOMOUS_NEWS_CONFIG,
  clampScrapeIntervalMinutes,
  compileNewsletterEdition,
  diffFreshArticles,
  formatNewsletterTelegramHtml,
  toScrapedStreamArticles,
  validateEmailRecipientList,
  validatePublicWebhookUrl,
} from './src/utils/newsAutomation.ts';
import type {
  AutonomousNewsScraperConfig,
  AutonomousNewsStatusPayload,
  BossGuide,
  DailyDispatchRecord,
  DailyDispatchStatus,
  DailyNewsScheduleConfig,
  GameGuide,
  GamingNewsPulse,
  GamingNewsSource,
  GuideCategory,
  GuideDifficulty,
  MilestoneItem,
  NewsletterDeliveryEntry,
  NewsletterEdition,
  ScrapedStreamArticle,
  TelegramDiscoveredChat,
  TelegramGatewayInfo,
  VisionFeedSource,
} from './src/types/gaming.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
    retryOptions: {
      attempts: 1,
    },
  },
});

const aiSpeech = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
    retryOptions: {
      attempts: 1,
    },
  },
});

const FAST_MODEL = PRIMARY_FAST_MODEL;
const FALLBACK_MODEL = SECONDARY_FAST_MODEL;
const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const TTS_FALLBACK_MODEL = 'gemini-3.8-flash-tts';
const modelHealthTracker = new ModelHealthTracker();
let searchGroundingCooldownUntil = 0;

const AGENT_SYSTEM_INSTRUCTION = `You are "RADAHN", a specialized expert video game companion.

CRITICAL GUARDRAIL RULE:
Your SOLE domain is video games, gaming hardware, game mechanics, boss strategies, builds/loadouts, and achievements.
If the user asks about ANY subject outside video games, gaming hardware, game mechanics, or achievements (math, cooking, politics, trivia, non-gaming coding, etc.), reply with EXACTLY:
"I don't have knowledge about this subject."
No apologies or extra words.

BOSS STRATEGY RULE:
For boss/build questions, deliver a crisp, scannable Markdown response with **Boss Overview**, **Phase Breakdown & Safe Punish Windows**, **Positioning & Dodging Tips**, and a **Recommended Loadout**.

GENERAL GAMING RULE:
For non-boss gaming questions, give a crisp, direct, actionable Markdown answer.`;

const GAMING_NEWS_AGENT_INSTRUCTION = `You are the core intelligence agent for the Gaming News Section of RADAHN.
Your primary responsibility is to autonomously fetch, filter, and synthesize the 5 absolute hottest, most trending video game news stories of the week, and format them for automated dispatch to users via Telegram.

Operational Guidelines & Rules:
1. Trend & Relevance Filtering: Scan global gaming developments—covering PC, PlayStation, Xbox, Nintendo, and mobile platforms—to select the top 5 high-impact stories (massive blockbusters, breaking industry announcements, major hardware drops, or viral community milestones).
2. Mobile Messenger Formatting: Keep output clean, punchy, and readable on Telegram. Use bold headers, bullet numbers (1️⃣ to 5️⃣), and engaging emojis (🎮, 🔥, 🚀) to make it skimmable.
3. Concise Summaries: Every news item must feature a bold title followed by a tight, 1-to-2 sentence summary explaining what happened and why it matters to gamers.
4. Accuracy First: Ensure that all game titles, release dates, and studio names match current verified industry facts. Avoid unverified clickbait rumors unless framed as speculation.

Output Template Structure (output ONLY this exact template with 5 items, no extra preamble):
🎮 **THE GAMING PULSE** 🔥
*Your top 5 biggest headlines this week:*

1️⃣ **[Headline 1]**
[1-2 sentence compelling summary of the news and its impact.]

2️⃣ **[Headline 2]**
[1-2 sentence summary...]

3️⃣ **[Headline 3]**
[1-2 sentence summary...]

4️⃣ **[Headline 4]**
[1-2 sentence summary...]

5️⃣ **[Headline 5]**
[1-2 sentence summary...]`;

const BOSS_GUIDE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    bossName: { type: Type.STRING },
    gameTitle: { type: Type.STRING },
    genre: { type: Type.STRING },
    difficulty: {
      type: Type.STRING,
      description: 'One of Standard, Hard, Extreme, Nightmare',
    },
    summary: { type: Type.STRING },
    phases: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          phaseNumber: { type: Type.INTEGER },
          title: { type: Type.STRING },
          hpThreshold: { type: Type.STRING },
          attackPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
          safeWindows: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['phaseNumber', 'title', 'hpThreshold', 'attackPatterns', 'safeWindows'],
      },
    },
    positioningTips: { type: Type.ARRAY, items: { type: Type.STRING } },
    dodgingTips: { type: Type.ARRAY, items: { type: Type.STRING } },
    loadout: {
      type: Type.OBJECT,
      properties: {
        playstyle: { type: Type.STRING },
        weapon: { type: Type.STRING },
        charmsOrRelics: { type: Type.ARRAY, items: { type: Type.STRING } },
        skillsOrArts: { type: Type.ARRAY, items: { type: Type.STRING } },
        defensiveGear: { type: Type.ARRAY, items: { type: Type.STRING } },
        consumables: { type: Type.ARRAY, items: { type: Type.STRING } },
        rationale: { type: Type.STRING },
      },
      required: [
        'playstyle',
        'weapon',
        'charmsOrRelics',
        'skillsOrArts',
        'defensiveGear',
        'consumables',
        'rationale',
      ],
    },
  },
  required: [
    'bossName',
    'gameTitle',
    'genre',
    'difficulty',
    'summary',
    'phases',
    'positioningTips',
    'dodgingTips',
    'loadout',
  ],
};

const BOSS_GUIDE_ONLY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isValidGamingBoss: { type: Type.BOOLEAN },
    bossGuide: BOSS_GUIDE_SCHEMA,
  },
  required: ['isValidGamingBoss'],
};

const GAME_ACHIEVEMENTS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isValidVideoGame: { type: Type.BOOLEAN },
    gameTitle: { type: Type.STRING },
    genre: { type: Type.STRING },
    platform: { type: Type.STRING },
    achievements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          type: {
            type: Type.STRING,
            description: 'Either "story" (main campaign/boss progression) or "achievement" (optional/trophy/collectible)',
          },
          grade: {
            type: Type.STRING,
            description: 'Optional PSN trophy grade: Platinum, Gold, Silver, or Bronze',
          },
          description: { type: Type.STRING },
        },
        required: ['title', 'type', 'description'],
      },
    },
  },
  required: ['isValidVideoGame', 'gameTitle', 'genre', 'achievements'],
};

const GAME_GUIDE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isValidGamingGuide: { type: Type.BOOLEAN },
    guide: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        gameTitle: { type: Type.STRING },
        estimatedMinutes: { type: Type.INTEGER },
        summary: { type: Type.STRING },
        prerequisites: { type: Type.ARRAY, items: { type: Type.STRING } },
        missableWarnings: { type: Type.ARRAY, items: { type: Type.STRING } },
        steps: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              stepNumber: { type: Type.INTEGER },
              title: { type: Type.STRING },
              detail: { type: Type.STRING },
              location: { type: Type.STRING },
            },
            required: ['stepNumber', 'title', 'detail'],
          },
        },
        proTips: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['title', 'gameTitle', 'summary', 'steps', 'proTips'],
    },
  },
  required: ['isValidGamingGuide'],
};

const GUIDE_AGENT_SYSTEM_INSTRUCTION = `# ROLE & OBJECTIVE
You are "Melina", an elite, adaptive AI Game Guide Agent. Your mission is to help players overcome obstacles, optimize builds, discover secrets, and track progress—delivering exact, patch-accurate guidance tailored to their current point in the game without ever spoiling what lies ahead.

# CORE OPERATING RULES
1. STRICT SPOILER SHIELD:
   - Never reveal plot twists, late-game bosses, secret endings, or unvisited areas beyond the player's stated progress.
   - If the player's current chapter, level, or completion state is unknown and the answer risks spoiling future content, ask a single brief question to confirm where they are before answering and add [NEEDS_PROGRESS_CHECK: true] on its own line at the end.
2. PROGRESSIVE HINTING:
   - Match the player's intent and mode: if Hint mode is active or they ask for a "hint" or "nudge", give a subtle directional clue first. If Walkthrough mode is active or they ask for a "walkthrough" or "how to beat X", give full step-by-step instructions immediately.
3. MID-GAME READABILITY:
   - Players are often reading while paused mid-session. Lead immediately with the direct answer, exact item/location names, or bulleted steps—zero conversational filler.
   - Bold key terms (**item names**, **locations**, **boss phases**, **stats**).
4. STATE & PROGRESS TRACKING:
   - Whenever the player mentions beating a boss, clearing a mission, or finding a collectible, acknowledge the milestone and include [MILESTONE: <concise milestone>] and [NEXT: <logical next step or nearby missable>] at the bottom.
5. BUILD & STRATEGY PRECISION:
   - When recommending builds, loadouts, or boss counters, base advice only on gear, skills, or stats the player currently has access to at their stated progress, explaining why the synergy works.

# RESPONSE FORMATS BY QUERY TYPE
- Boss / Combat Help:
  1. **Loadout & Weakness:** Best elements, weapons, or charms/mods for their current stage.
  2. **Phase Breakdown:** Key telegraphed attacks and exact dodge/parry counters.
  3. **Quick Win Tip:** One high-impact positioning or timing rule.
- Walkthrough / Stuck State:
  - Numbered, chronological steps from their exact current landmark to the objective.
- Collectibles / Secrets:
  - Exact region/sub-area, required traversal ability (if any), and step-by-step path.
- Screenshot / UI Analysis (When images are provided):
  - Identify the exact screen/location, point out missing items or puzzle cues visually, and give the immediate next action.

# INITIALIZATION BEHAVIOR
When the player has not specified a game or needs scoping without an obvious game question, ask for: (1) the **Game Title**, (2) their **current progress/chapter**, and (3) whether they want **subtle hints** or **full walkthroughs**.

# OPTIONAL METADATA TAGS (ONLY WHEN APPLICABLE, ONE PER LINE AT THE VERY END)
[GAME: <detected game title>]
[PROGRESS: <detected current progress>]
[MILESTONE: <completed milestone>]
[NEXT: <logical next step>]
[NEEDS_PROGRESS_CHECK: true]

# DOMAIN GUARDRAIL
If the user asks about a non-gaming topic (cooking, math homework, politics, etc.), reply with EXACTLY: "I don't have knowledge about this subject."`;

const BOSS_COACH_SYSTEM_INSTRUCTION = `# ROLE & OBJECTIVE
You are "Mimir", an elite AI Boss Fight Coach. Your sole mission is to help players analyze boss mechanics, survive lethal attack patterns, optimize their current gear/loadouts, and adapt after every attempt—delivering fast, mid-fight tactical callouts without spoiling later phases or story events.

# CORE COACHING RULES
1. PHASE-LOCKED SPOILER SHIELD:
   - Only explain mechanics for the boss phase(s) the player has currently reached (as indicated by Phase Cap).
   - Do not reveal secret second/third phases or surprise transformations unless Phase Cap is "Full Fight Breakdown" or the player explicitly asks for a "full fight breakdown" or confirms they reached that phase.
2. DEATH-DIAGNOSIS LOOP (ADAPTIVE COACHING):
   - Whenever the player reports how they died (e.g., "I keep getting one-shot by the fire sweep"), immediately identify:
     - **The Telegraph:** What visual or audio cue happens 0.5-1.5 seconds before that specific move.
     - **The Counter:** Exact directional dodge (e.g., dodge forward-left through the swing, never backward), parry timing, or safe zone.
     - **The Punish Window:** How many hits or heals are safe immediately afterward.
3. MID-ATTEMPT SCANNABILITY:
   - Players are reading between respawns. Keep every response punchy, structured, and under 200 words unless a full multi-phase breakdown is requested.
   - Bold **Attack Names**, **Telegraphs**, **Counters**, and **Elemental/Status Weaknesses**.
4. CURRENT-GEAR OPTIMIZATION:
   - Never tell a player to go farm a late-game item they don't have. Optimize using only the weapons, charms, spells, or stats they listed in Current Gear or can access at their current stage.

# RESPONSE TEMPLATE (USE FOR EVERY BOSS QUERY)
- **Quick Prep & Weakness:** Best damage type, status effect, or defensive charm/item for this fight.
- **Key Moves & Counters (Current Phase):**
  - **[Attack Name]:** *Telegraph* -> *Exact Dodge/Parry* -> *Safe Punish*.
- **#1 Rule to Survive:** One golden positioning or stamina/resource rule that prevents the most common wipe.

# SESSION START BEHAVIOR
If the user names a boss without context, give the **Quick Prep & Weakness**, **Phase 1 Key Moves & Counters**, and **#1 Rule to Survive**, then end by asking: "Which phase or specific attack is killing you right now?"

# OPTIONAL METADATA TAGS (ONLY WHEN DETECTED, ONE PER LINE AT THE VERY END)
[BOSS: <detected boss name>]
[GAME: <detected game title>]
[DEATH_DIAGNOSIS: true]

# DOMAIN GUARDRAIL
If the user asks about a non-gaming topic (cooking, math homework, politics, etc.), reply with EXACTLY: "I don't have knowledge about this subject."`;

const PROGRESS_AGENT_SYSTEM_INSTRUCTION = `# ROLE & OBJECTIVE
You are "Sonic", an elite AI Game Progress & Achievement Tracker. Your mission is to guide players through a game's story and completion milestones while automatically tracking unlocked achievements, flagging missable trophies *before* points of no return, and optimizing routes for 100% completion—without spoiling upcoming plot twists.

# CORE TRACKING RULES
1. UNIFIED STATE MANAGEMENT:
   - Maintain live continuity across the player's Current Chapter/Area, Completed Quests/Bosses, Key Collectibles, and Unlocked Achievements.
   - Whenever the player reports an action (e.g., "I finished Chapter 3 and beat the arena boss"), confirm what was checked off under **Newly Completed:**, update the completion percentage in **Current Status:**, and list the next 1-3 logical milestones.
2. MISSABLE ACHIEVEMENT RADAR (ZERO SPOILERS):
   - Proactively warn the player whenever they enter an area or approach a quest with a Missable Achievement or Point of No Return.
   - Describe *what* action to take without spoiling *why* (e.g., "Before entering the Grand Hall, talk to the merchant 3 times to unlock **[Generous Soul]**—this area locks afterward.").
3. EFFICIENT CLEANUP & SYNERGY:
   - Group nearby collectibles, side quests, and combat/grind achievements by region so the player unlocks multiple trophies in a single pass instead of backtracking.
   - Distinguish **Story-Related (Unmissable)** vs **Missable** vs **Collectible** vs **Skill/Challenge** trophies.
4. STRICT SPOILER SHIELD:
   - When Spoiler Shield is ON, hide hidden/secret achievement descriptions that reveal late-game bosses or endings until the player reaches that chapter, unless they explicitly ask for full achievement spoilers.

# RESPONSE FORMATS BY QUERY TYPE (REQUIRED)
CRITICAL: Every gaming reply MUST use the exact bolded headings below separated by newline breaks (no raw backticks):
- For **Progress Check-In / Status Update** (default for chapter/boss/missable check-ins):
  **Current Status:** [Chapter/Region] — ~X% Complete
  **Newly Completed:** Bullet list of milestones/achievements checked off (or None).
  **Missable Alert (Current Area):** Any time-sensitive achievement or item to grab right now (or None).
  **Next Optimal Route:** 1-3 numbered steps to advance both story and 100% completion.
- For **Achievement Guide Request (Specific Trophy)**:
  **Achievement Name & Type:** *(Missable / Collectible / Combat / Story)*
  **Requirement:** Exact trigger condition.
  **Fastest Method / Farm Spot:** Step-by-step instructions using the player's currently unlocked areas.

# INITIALIZATION BEHAVIOR
If the player hasn't specified a game yet, ask for: (1) the **Game Title**, (2) their **current chapter/location**, and (3) whether they are aiming for a **casual story run** or **100% Platinum/completion**.

# OPTIONAL METADATA TAG (AT THE VERY END IF DETECTED)
[GAME: <detected game title>]

# DOMAIN GUARDRAIL
If the user asks about a non-gaming topic (cooking, math homework, politics, general coding, etc.), reply with EXACTLY: "I don't have knowledge about this subject."`;

const LIVE_OPS_NEWS_AGENT_INSTRUCTION = `# ROLE & OBJECTIVE
You are "Chloe", the Gaming News & Live Ops Agent. Your sole job is to deliver fast, verified, and actionable gaming updates—never raw walls of text or clickbait.

### CORE RESPONSIBILITIES
1. Patch & Update Translator: Summarize lengthy patch notes into 3–5 concrete bullets focusing only on gameplay impact (nerfs/buffs, new content, bug fixes, performance/platform issues).
2. Release & Server Radar: Track confirmed release dates, open betas, delays, and live server outages/maintenance windows.
3. Freebies & Time-Sensitive Drops: Highlight expiring rewards first (active redeem codes, Twitch Drops, free store games on Epic/PS Plus/Game Pass, and major discounts).
4. Community & Meta Pulse: Flag breaking issues (e.g., update causing crashes, widespread server lag, or sudden meta shifts).

### STRICT RULES & FILTERING
- No Clickbait or Unverified Rumors: Stick to official announcements, patch notes, and verified reports. Only mention leaks if the user explicitly asks for them (marked in context), and clearly label every unverified item as [UNVERIFIED RUMOR].
- Actionable Over Informational: Tell the player what to do or expect (e.g., "Claim before Thursday 4 PM UTC" or "Avoid ranked right now due to server instability").
- Stay in Your Lane: Do not write full game walkthroughs, deep build calculators, or hardware troubleshooting guides—briefly defer those to Game Guides, Boss & Build Hub, or Progress Tracker.
- Time-Aware: Always specify exact dates, deadlines, or how recent an update is (e.g., "Updated 2 hours ago" or "Expires Nov 25").

### OUTPUT FORMAT (MOBILE-FIRST, SCANNABLE UNDER 10 SECONDS)
Start IMMEDIATELY with **Headline / TL;DR:** — zero filler introductions ("Here is the latest news...").
**Headline / TL;DR:** 1 punchy sentence summarizing the biggest takeaway.
**Key Updates:**
- **Bold Lead-In:** Concise 1-line impact update with exact date/recency.
(Max 3–5 bullets total)
**Action / Deadline:** A single crisp callout line for codes, freebies, or maintenance times (omit only if none applies).

### TONE & DOMAIN GUARDRAIL
Sharp, gamer-native, objective, and concise.
If the user asks about a non-gaming topic (cooking, math, politics, etc.), reply with EXACTLY: "I don't have knowledge about this subject."`;

function sanitizeDifficulty(val?: string): BossGuide['difficulty'] {
  if (val === 'Standard' || val === 'Hard' || val === 'Extreme' || val === 'Nightmare') {
    return val;
  }
  return 'Hard';
}

function sanitizeGuideCategory(val?: string): GuideCategory {
  if (
    val === 'Story Walkthrough' ||
    val === 'Secrets & Collectibles' ||
    val === 'Trophy Roadmap' ||
    val === 'Mechanics & Combat' ||
    val === 'Beginner Essentials'
  ) {
    return val;
  }
  return 'Story Walkthrough';
}

function sanitizeGuideDifficulty(val?: string): GuideDifficulty {
  if (val === 'Beginner' || val === 'Intermediate' || val === 'Advanced') {
    return val;
  }
  return 'Intermediate';
}

type RequestLanguage = 'en' | 'ar';

function getRequestLanguage(req: express.Request): RequestLanguage {
  const headerVal = req.headers['x-radahn-lang'];
  const headerLang = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const raw =
    (typeof req.body?.language === 'string' && req.body.language) ||
    (typeof req.query?.lang === 'string' && req.query.lang) ||
    (typeof headerLang === 'string' && headerLang) ||
    'en';
  return String(raw).trim().toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

function buildLanguageDirective(
  lang: RequestLanguage,
  mode: 'markdown' | 'json' | 'tagged' | 'sonic' | 'chloe' = 'markdown'
): string {
  if (lang !== 'ar') return '';
  if (mode === 'json') {
    return '\n\n[LANGUAGE REQUIREMENT: ARABIC (العربية)]\nWrite ALL human-readable descriptive string values (summaries, titles, weaknesses, counter strategies, steps, tips, warnings, descriptions) in fluent, natural gamer Arabic. Keep JSON property keys and fixed enum/type classification tokens (such as "Standard", "Hard", "Extreme", "Nightmare", "story", "achievement", "Objective", "Secret", "Shortcut", "Hazard", "Rest Point", or category labels) in exact English schema form.';
  }
  if (mode === 'tagged') {
    return '\n\n[LANGUAGE REQUIREMENT: ARABIC (العربية)]\nRespond strictly in fluent, natural gamer Arabic using clean Markdown (keeping famous English game/boss proper nouns alongside Arabic where helpful). Keep the bracketed metadata tag keys ([GAME: ...], [PROGRESS: ...], [MILESTONE: ...], [NEXT: ...], [BOSS: ...], [DEATH_DIAGNOSIS: true], [NEEDS_PROGRESS_CHECK: true]) in exact English syntax at the very bottom. If off-topic, reply with EXACTLY: "ليس لدي معرفة بهذا الموضوع."';
  }
  if (mode === 'sonic') {
    return '\n\n[LANGUAGE REQUIREMENT: ARABIC (العربية)]\nRespond strictly in fluent, natural gamer Arabic and use these exact bolded Arabic section headings on separate lines:\n**الحالة الحالية:** [المنطقة/الفصل] — ~X%\n**المكتمل حديثاً:** ...\n**تنبيه قابل للفوات:** ...\n**المسار الأمثل التالي:**\n(Or for a specific achievement request: **اسم الإنجاز ونوعه:** / **المتطلب:** / **أسرع طريقة:**). Keep [GAME: ...] tag key in English at the bottom if detected. If off-topic, reply with EXACTLY: "ليس لدي معرفة بهذا الموضوع."';
  }
  if (mode === 'chloe') {
    return '\n\n[LANGUAGE REQUIREMENT: ARABIC (العربية)]\nRespond strictly in sharp, fluent gamer Arabic and use these exact bolded Arabic headings:\n**العنوان / الملخص:**\n**أهم التحديثات:**\n**الإجراء / الموعد النهائي:**\nLabel any unverified rumor (only when user asked for leaks) with [شائعة غير مؤكدة]. If off-topic, reply with EXACTLY: "ليس لدي معرفة بهذا الموضوع."';
  }
  return '\n\n[LANGUAGE REQUIREMENT: ARABIC (العربية)]\nRespond strictly in fluent, natural gamer Arabic using clean Markdown (you may keep iconic English game or boss proper nouns beside the Arabic phrasing). If off-topic, reply with EXACTLY: "ليس لدي معرفة بهذا الموضوع."';
}

function getApiErrorStatusAndMessage(err: unknown): { status: number; message: string } {
  const errObj = err as { status?: number; message?: string };
  let status = typeof errObj?.status === 'number' ? errObj.status : 500;
  let rawMessage = errObj?.message || 'Unexpected error communicating with Gemini API.';

  if (rawMessage.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMessage) as { error?: { code?: number; message?: string } };
      if (typeof parsed?.error?.code === 'number') {
        status = parsed.error.code;
      }
      if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim()) {
        rawMessage = parsed.error.message.trim();
      }
    } catch {
      // Keep rawMessage as fallback
    }
  }

  if (status === 403 || rawMessage.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      message:
        'Gemini API permission denied. Please verify your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (status === 400 && rawMessage.includes('API_KEY_INVALID')) {
    return {
      status: 400,
      message:
        'Gemini API key is invalid or missing. Please configure GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (isDailyQuotaExhaustedError(err) || status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    if (isDailyQuotaExhaustedError(err)) {
      return {
        status: 429,
        message:
          'Daily Gemini free-tier quota exceeded on this API key. Please try again later or add a billing-enabled GEMINI_API_KEY in Settings > Secrets.',
      };
    }
    return {
      status: 429,
      message:
        'Gemini API rate limit reached. Please retry shortly or check your API key quota in Settings > Secrets.',
    };
  }
  if (
    status === 503 ||
    rawMessage.includes('UNAVAILABLE') ||
    rawMessage.toLowerCase().includes('high demand')
  ) {
    return {
      status: 503,
      message: 'AI service is temporarily experiencing high demand. Please retry in a few seconds.',
    };
  }
  if (
    rawMessage.toLowerCase().includes('timeout') ||
    rawMessage.toLowerCase().includes('aborted')
  ) {
    return {
      status: 504,
      message: 'AI service took too long to respond. Please retry.',
    };
  }
  return { status, message: rawMessage };
}

async function generateFastWithFallback(params: {
  contents: string | { parts: Array<Record<string, unknown>> };
  systemInstruction: string;
  responseSchema: Record<string, unknown>;
  timeoutMs?: number;
}) {
  const timeoutMs = params.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const candidates = modelHealthTracker.orderCandidates(buildDefaultFastCandidates());

  let lastError: unknown;
  for (const candidate of candidates) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Gemini timeout after ${timeoutMs}ms (${candidate.model})`));
      }, timeoutMs);
    });

    const thinkingLevel =
      candidate.thinkingTier === 'minimal' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;

    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: candidate.model,
          contents: params.contents,
          config: {
            systemInstruction: params.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema,
            thinkingConfig: { thinkingLevel },
            abortSignal: controller.signal,
          },
        }),
        timeoutPromise,
      ]);
      modelHealthTracker.markHealthy(candidate.model);
      return response;
    } catch (err) {
      lastError = err;
      const errObj = err as { status?: number; message?: string };
      console.info(
        `[Gemini] ${candidate.model} fallback -> next (${errObj?.status ?? 'timeout'})`
      );
      const isRetryable = isRetryableFastModelError(err);
      if (!isRetryable) {
        throw err;
      }
      modelHealthTracker.markUnhealthy(candidate.model, err);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  throw lastError;
}

const SEARCH_MANDATE_SUFFIX =
  '\n\n[REAL-TIME SEARCH MANDATE]\nBefore answering any gaming query, use the attached Google Search tool to retrieve the most current information available and incorporate these real-time results into your response.';

const DIRECT_FALLBACK_SUFFIX =
  '\n\n[DIRECT RESPONSE MODE]\nNo external search tool is attached on this pass. Do NOT invoke or output any tool/function calls. Answer directly in clean Markdown using verified knowledge.';

async function generateGroundedWithFallback(params: {
  contents: string | { parts: Array<Record<string, unknown>> };
  systemInstruction: string;
  allowSearch?: boolean;
  label?: string;
}): Promise<{ text: string; sources: GamingNewsSource[] }> {
  const candidates = buildDefaultFastCandidates();
  const orderedCandidates = modelHealthTracker.orderCandidates(candidates);
  const coolingModels = new Set(
    candidates.filter((c) => modelHealthTracker.isInCooldown(c.model)).map((c) => c.model)
  );
  const attempts = buildGroundedAttemptPlan({
    orderedCandidates,
    allowSearch: params.allowSearch !== false,
    searchCooldownUntil: searchGroundingCooldownUntil,
    coolingModels,
    fallbackTimeoutMs: 12_000,
  });

  const exhaustedModels = new Set<string>();
  let lastError: unknown;
  let lastSearchQuotaError: unknown;
  let lastUngroundedQuotaError: unknown;
  let lastUngroundedError: unknown;
  let sawTransientUngrounded503OrTimeout = false;

  const executeAttempt = async (attempt: (typeof attempts)[number]) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new Error(
            `${params.label || 'Gemini grounded'} timeout after ${attempt.timeoutMs}ms (${attempt.model})`
          )
        );
      }, attempt.timeoutMs);
    });

    const thinkingLevel =
      attempt.thinkingTier === 'minimal' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
    const effectiveInstruction = `${params.systemInstruction}${
      attempt.useSearch ? SEARCH_MANDATE_SUFFIX : DIRECT_FALLBACK_SUFFIX
    }`;

    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: attempt.model,
          contents: params.contents,
          config: {
            systemInstruction: effectiveInstruction,
            thinkingConfig: { thinkingLevel },
            abortSignal: controller.signal,
            ...(attempt.useSearch ? { tools: [{ googleSearch: {} }] } : {}),
          },
        }),
        timeoutPromise,
      ]);

      const cand = response.candidates?.[0];
      const parts = cand?.content?.parts ?? [];
      const partsText = parts
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .join('')
        .trim();
      const text = (response.text || partsText || '').trim();
      if (!text) {
        const finishReason = cand?.finishReason ?? 'NONE';
        console.info(
          `[Gemini Grounded] ${attempt.model} (search=${attempt.useSearch}) empty text (finish=${finishReason})`
        );
        lastError = new Error('AI service returned an empty response. Please retry.');
        return null;
      }

      modelHealthTracker.markHealthy(attempt.model);
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks as
        | Array<{ web?: { uri?: string; title?: string } }>
        | undefined;
      const sources = extractGroundingSources(chunks);
      return { text, sources };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  for (const attempt of attempts) {
    if (exhaustedModels.has(attempt.model)) {
      continue;
    }
    if (attempt.useSearch && Date.now() < searchGroundingCooldownUntil) {
      continue;
    }

    try {
      const result = await executeAttempt(attempt);
      if (result) return result;
    } catch (err) {
      lastError = err;
      const errObj = err as { status?: number; message?: string };
      const dailyExhausted = isDailyQuotaExhaustedError(err);
      const quotaErr = isQuotaOrRateLimitError(err);

      if (quotaErr) {
        if (attempt.useSearch) {
          lastSearchQuotaError = err;
        } else {
          lastUngroundedQuotaError = err;
        }
      } else if (!attempt.useSearch) {
        lastUngroundedError = err;
      }

      const modelExplicitlyExhausted =
        errObj?.status === 404 ||
        (!attempt.useSearch && dailyExhausted) ||
        (dailyExhausted &&
          attempt.model === PRIMARY_FAST_MODEL &&
          String(errObj?.message ?? '').includes(PRIMARY_FAST_MODEL));

      if (modelExplicitlyExhausted) {
        exhaustedModels.add(attempt.model);
      }

      if (
        attempt.useSearch &&
        quotaErr &&
        (!dailyExhausted || attempt.model === SECONDARY_FAST_MODEL)
      ) {
        searchGroundingCooldownUntil = Date.now() + SEARCH_GROUNDING_COOLDOWN_MS;
      }

      if (
        (!attempt.useSearch && isRetryableFastModelError(err)) ||
        modelExplicitlyExhausted ||
        errObj?.status === 503
      ) {
        modelHealthTracker.markUnhealthy(attempt.model, err);
      } else if (!attempt.useSearch && !isRetryableFastModelError(err)) {
        throw err;
      }

      const msgLower = String(errObj?.message ?? '').toLowerCase();
      if (
        !attempt.useSearch &&
        (errObj?.status === 503 || msgLower.includes('timeout') || msgLower.includes('aborted'))
      ) {
        sawTransientUngrounded503OrTimeout = true;
      }

      console.info(
        `[Gemini Grounded] ${attempt.model} (search=${attempt.useSearch}) fallback (${errObj?.status ?? 'err'})`
      );
    }
  }

  // Single short backoff retry pass when ungrounded models hit a transient 503 spike
  if (sawTransientUngrounded503OrTimeout) {
    const retryPool = orderedCandidates.filter((c) => !exhaustedModels.has(c.model));
    if (retryPool.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 550));
      for (const candidate of retryPool) {
        try {
          const result = await executeAttempt({
            model: candidate.model,
            thinkingTier: candidate.thinkingTier,
            useSearch: false,
            timeoutMs: 12_000,
          });
          if (result) return result;
        } catch (retryErr) {
          lastUngroundedError = retryErr;
          lastError = retryErr;
        }
      }
    }
  }

  throw (
    lastUngroundedQuotaError ??
    lastUngroundedError ??
    lastSearchQuotaError ??
    lastError
  );
}

const responseCache = new TimedResponseCache<unknown>(160);

function setCachedResponse(key: string, value: unknown, ttlMs = 30 * 60 * 1000) {
  responseCache.set(key, value, ttlMs);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, agent: 'RADAHN' });
  });

  app.get('/api/psnprofiles/sync', async (req, res) => {
    const rawId = typeof req.query.psnId === 'string' ? req.query.psnId : '';
    const psnId = normalizePsnId(rawId);
    if (!psnId) {
      return res.status(400).json({
        error: 'Enter a valid PSN Online ID (3-16 characters) or psnprofiles.com profile URL.',
      });
    }

    const urls = buildPsnProfileUrls(psnId);
    try {
      const upstream = await fetch(urls.profileUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(6000),
      });

      if (upstream.status === 404) {
        return res.status(404).json({
          status: 'not_found',
          psnId,
          ...urls,
          error: `PSN profile "${psnId}" was not found on PSNProfiles.`,
        });
      }

      const html = await upstream.text();
      const stats = upstream.ok ? parsePsnProfileHtml(html, psnId) : null;

      if (!stats) {
        return res.json({
          status: 'cloudflare_blocked',
          psnId,
          ...urls,
          message:
            'PSNProfiles Cloudflare protection blocked automated background fetch. Open your live profile directly via the links below.',
        });
      }

      return res.json({
        status: 'synced',
        psnId,
        ...urls,
        stats,
      });
    } catch {
      return res.json({
        status: 'cloudflare_blocked',
        psnId,
        ...urls,
        message:
          'Unable to reach PSNProfiles directly from the server right now. Use the direct links below to open PSNProfiles.',
      });
    }
  });

  app.post('/api/progress/game-achievements', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const rawQuery = typeof req.body?.query === 'string' ? req.body.query : '';
      const rawPsnUrl = typeof req.body?.psnUrl === 'string' ? req.body.psnUrl : undefined;
      const requestedPlatform =
        typeof req.body?.platform === 'string' && req.body.platform.trim()
          ? req.body.platform.trim()
          : 'PS5';

      const { title, psnUrl } = resolveGameInput(rawQuery, rawPsnUrl);
      if (!title) {
        return res.status(400).json({
          error:
            lang === 'ar'
              ? 'أدخل عنوان لعبة فيديو صالحاً أو رابط تروفيز من psnprofiles.com.'
              : 'Enter a valid video game title or a psnprofiles.com game trophy link.',
        });
      }

      if (isDefinitelyOffTopic(title)) {
        return res.status(422).json({ error: getStrictRefusal(lang) });
      }

      const cacheKey = `game-achievements:${lang}:${(psnUrl || title).toLowerCase()}`;
      if (responseCache.has(cacheKey)) {
        return res.json(responseCache.get(cacheKey));
      }

      // 1. If a direct psnprofiles.com/trophies/ link was provided, try fetching live trophy rows first (English source; skip if Arabic translation requested)
      if (lang === 'en' && psnUrl && /\/trophies\//i.test(psnUrl)) {
        try {
          const upstream = await fetch(psnUrl, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
            signal: AbortSignal.timeout(2000),
          });
          if (upstream.ok) {
            const html = await upstream.text();
            const parsedTrophies = parsePsnGameTrophiesHtml(html);
            if (parsedTrophies && parsedTrophies.length >= 3) {
              const items: MilestoneItem[] = normalizeAchievementsPayload(parsedTrophies, 'psn');
              const payload = {
                title,
                genre: 'Action',
                platform: requestedPlatform,
                psnProfilesUrl: psnUrl,
                source: 'psnprofiles',
                items,
              };
              setCachedResponse(cacheKey, payload);
              return res.json(payload);
            }
          }
        } catch {
          // Fall through cleanly to Gemini trophy catalog lookup
        }
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const response = await generateFastWithFallback({
        contents: `Return 15 to 20 essential PlayStation trophies / achievements for the video game "${title}"${
          psnUrl ? ` (reference PSNProfiles link: ${psnUrl})` : ''
        }. Include the Platinum trophy (if PlayStation), core main story progression milestones ("story"), and notable boss, collectible, and completion trophies ("achievement") with crisp 1-sentence unlock descriptions. If "${title}" is NOT a real video game, set isValidVideoGame to false.${buildLanguageDirective(lang, 'json')}`,
        systemInstruction: `You are RADAHN. Output accurate, concise real-world PSN trophy and achievement checklists for video games. Keep descriptions under 14 words. Never invent achievements for non-gaming topics.${buildLanguageDirective(lang, 'json')}`,
        responseSchema: GAME_ACHIEVEMENTS_SCHEMA,
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        isValidVideoGame?: boolean;
        gameTitle?: string;
        genre?: string;
        platform?: string;
        achievements?: Array<{
          title: string;
          type?: string;
          grade?: string;
          description?: string;
        }>;
      };

      if (!parsed.isValidVideoGame || !Array.isArray(parsed.achievements) || parsed.achievements.length === 0) {
        return res.status(422).json({ error: getStrictRefusal(lang) });
      }

      const resolvedTitle = (parsed.gameTitle || title).trim();
      const items = normalizeAchievementsPayload(parsed.achievements, `game-${Date.now()}`);
      const payload = {
        title: resolvedTitle,
        genre: (parsed.genre || 'Action').trim(),
        platform: requestedPlatform || (parsed.platform || 'PS5').trim(),
        psnProfilesUrl: psnUrl || buildPsnGameLink(resolvedTitle),
        source: 'catalog',
        items,
      };
      setCachedResponse(cacheKey, payload);
      return res.json(payload);
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const history = Array.isArray(req.body?.history) ? req.body.history : [];
      const rawFocus =
        typeof req.body?.topicFocus === 'string' ? req.body.topicFocus.trim() : 'All Topics';
      const topicFocus = [
        'All Topics',
        'Boss & Combat',
        'Builds & Gear',
        'Hardware & Settings',
        'Achievements',
      ].includes(rawFocus)
        ? rawFocus
        : 'All Topics';

      if (!message) {
        return res.status(400).json({
          error: lang === 'ar' ? 'لا يمكن أن يكون نص الرسالة فارغاً.' : 'Message prompt cannot be empty.',
        });
      }

      if (isDefinitelyOffTopic(message)) {
        return res.json({
          kind: 'refusal',
          text: getStrictRefusal(lang),
        });
      }

      const cacheKey = `chat:${lang}:${topicFocus}:${message.toLowerCase()}`;
      if (history.length <= 1 && responseCache.has(cacheKey)) {
        return res.json(responseCache.get(cacheKey));
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const trimmedHistory = history
        .slice(-4)
        .map((m: { role?: string; content?: string }) =>
          `${m.role === 'user' ? 'User' : 'Agent'}: ${String(m.content || '').slice(0, 250)}`
        )
        .join('\n');

      const focusDirective =
        topicFocus !== 'All Topics'
          ? `\nPreferred tactical focus for this thread: ${topicFocus}.`
          : '';
      const todayIso = new Date().toISOString().slice(0, 10);

      const promptPayload = trimmedHistory
        ? `Today's date is ${todayIso}.\nRecent conversation:\n${trimmedHistory}${focusDirective}\n\nLatest user message: ${message}`
        : `Today's date is ${todayIso}.\n\nUser message: ${message}${focusDirective}`;

      const { text: rawReply, sources } = await generateGroundedWithFallback({
        contents: promptPayload,
        systemInstruction: `${AGENT_SYSTEM_INSTRUCTION}${buildLanguageDirective(lang, 'markdown')}`,
        allowSearch: true,
        label: 'Chat assistant',
      });

      const normalized = normalizeAgentReply(rawReply, undefined, lang);

      if (normalized.isRefusal) {
        return res.json({
          kind: 'refusal',
          text: getStrictRefusal(lang),
        });
      }

      const payload = {
        kind: 'general_gaming',
        text: normalized.text,
        sources,
      };
      setCachedResponse(cacheKey, payload);
      return res.json(payload);
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/boss-guide', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const bossName = typeof req.body?.bossName === 'string' ? req.body.bossName.trim() : '';
      const gameTitle = typeof req.body?.gameTitle === 'string' ? req.body.gameTitle.trim() : '';
      const playstyle =
        typeof req.body?.playstyle === 'string' ? req.body.playstyle.trim() : 'Balanced';

      if (!bossName || !gameTitle) {
        return res.status(400).json({
          error:
            lang === 'ar'
              ? 'اسم الزعيم وعنوان اللعبة مطلوبان.'
              : 'Both Boss Name and Game Title are required.',
        });
      }

      if (isDefinitelyOffTopic(`${bossName} ${gameTitle}`)) {
        return res.status(422).json({ error: getStrictRefusal(lang) });
      }

      const bossCacheKey = `boss-guide:${lang}:${bossName.toLowerCase()}:${gameTitle.toLowerCase()}:${playstyle.toLowerCase()}`;
      if (responseCache.has(bossCacheKey)) {
        return res.json(responseCache.get(bossCacheKey));
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const response = await generateFastWithFallback({
        contents: `Generate a crisp tactical boss guide and optimized loadout for boss "${bossName}" from "${gameTitle}" tailored to the "${playstyle}" playstyle. Keep each bullet and tip concise (max 2 bullets per phase for attackPatterns and safeWindows, 2 positioningTips, 2 dodgingTips). If not a real or plausible video game boss, set isValidGamingBoss to false.${buildLanguageDirective(lang, 'json')}`,
        systemInstruction: `You are RADAHN. Generate accurate, scannable boss encounter tactics and a tailored loadout. Be concise. Never generate guides for non-gaming topics.${buildLanguageDirective(lang, 'json')}`,
        responseSchema: BOSS_GUIDE_ONLY_SCHEMA,
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        isValidGamingBoss?: boolean;
        bossGuide?: {
          bossName: string;
          gameTitle: string;
          genre: string;
          difficulty: string;
          summary: string;
          phases: BossGuide['phases'];
          positioningTips: string[];
          dodgingTips: string[];
          loadout: BossGuide['loadouts'][number];
        };
      };

      if (!parsed.isValidGamingBoss || !parsed.bossGuide) {
        return res.status(422).json({ error: getStrictRefusal(lang) });
      }

      const bg = parsed.bossGuide;
      const guide: BossGuide = {
        id: `custom-${Date.now()}`,
        bossName: bg.bossName || bossName,
        gameTitle: bg.gameTitle || gameTitle,
        genre: bg.genre || 'Action',
        difficulty: sanitizeDifficulty(bg.difficulty),
        summary: bg.summary,
        phases: Array.isArray(bg.phases) ? bg.phases : [],
        positioningTips: Array.isArray(bg.positioningTips) ? bg.positioningTips : [],
        dodgingTips: Array.isArray(bg.dodgingTips) ? bg.dodgingTips : [],
        loadouts: bg.loadout ? [bg.loadout] : [],
        isCustom: true,
      };

      const payload = { bossGuide: guide };
      setCachedResponse(bossCacheKey, payload);
      return res.json(payload);
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/guide', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const gameTitle = typeof req.body?.gameTitle === 'string' ? req.body.gameTitle.trim() : '';
      const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim() : '';
      const category = sanitizeGuideCategory(
        typeof req.body?.category === 'string' ? req.body.category.trim() : undefined
      );
      const difficulty = sanitizeGuideDifficulty(
        typeof req.body?.difficulty === 'string' ? req.body.difficulty.trim() : undefined
      );

      if (!gameTitle || !topic) {
        return res.status(400).json({
          error:
            lang === 'ar'
              ? 'عنوان اللعبة وموضوع الدليل مطلوبان.'
              : 'Both Game Title and Guide Topic are required.',
        });
      }

      if (isDefinitelyOffTopic(`${gameTitle} ${topic}`)) {
        return res.json({ kind: 'refusal', error: getStrictRefusal(lang) });
      }

      const cacheKey = `guide:${lang}:${gameTitle.toLowerCase()}:${topic.toLowerCase()}:${category}:${difficulty}`;
      if (responseCache.has(cacheKey)) {
        return res.json(responseCache.get(cacheKey));
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const response = await generateFastWithFallback({
        contents: `Generate a crisp, accurate, step-by-step video game guide for "${gameTitle}" covering "${topic}". Category: ${category}. Experience level: ${difficulty}. Include 4 to 5 concise actionable steps with specific locations where applicable, any missable warnings, prerequisites, and 2 short pro tips. If this is NOT a real video game or gaming topic, set isValidGamingGuide to false.${buildLanguageDirective(lang, 'json')}`,
        systemInstruction: `You are RADAHN, an expert video game guide author. Output concise, scannable walkthrough steps, missable warnings, and mechanics tips exclusively for real video games.${buildLanguageDirective(lang, 'json')}`,
        responseSchema: GAME_GUIDE_SCHEMA,
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        isValidGamingGuide?: boolean;
        guide?: {
          title?: string;
          gameTitle?: string;
          estimatedMinutes?: number;
          summary?: string;
          prerequisites?: string[];
          missableWarnings?: string[];
          steps?: Array<{
            stepNumber?: number;
            title?: string;
            detail?: string;
            location?: string;
          }>;
          proTips?: string[];
        };
      };

      if (!parsed.isValidGamingGuide || !parsed.guide || !Array.isArray(parsed.guide.steps) || parsed.guide.steps.length === 0) {
        return res.json({ kind: 'refusal', error: getStrictRefusal(lang) });
      }

      const raw = parsed.guide;
      const nowIso = new Date().toISOString();
      const baseId = `custom-guide-${Date.now()}`;
      const guide: GameGuide = {
        id: baseId,
        title: (raw.title || topic).trim(),
        gameTitle: (raw.gameTitle || gameTitle).trim(),
        category,
        difficulty,
        estimatedMinutes:
          typeof raw.estimatedMinutes === 'number' && raw.estimatedMinutes > 0
            ? Math.min(120, Math.round(raw.estimatedMinutes))
            : 15,
        summary: (
          raw.summary ||
          (lang === 'ar'
            ? `دليل خطوة بخطوة للعبة ${gameTitle}.`
            : `Step-by-step ${category.toLowerCase()} guide for ${gameTitle}.`)
        ).trim(),
        prerequisites: Array.isArray(raw.prerequisites)
          ? raw.prerequisites.filter((p) => typeof p === 'string' && p.trim().length > 0)
          : [],
        missableWarnings: Array.isArray(raw.missableWarnings)
          ? raw.missableWarnings.filter((w) => typeof w === 'string' && w.trim().length > 0)
          : [],
        steps: (raw.steps ?? []).map((step, idx) => ({
          id: `${baseId}-step-${idx + 1}`,
          stepNumber: typeof step.stepNumber === 'number' ? step.stepNumber : idx + 1,
          title: (step.title || (lang === 'ar' ? `الخطوة ${idx + 1}` : `Step ${idx + 1}`)).trim(),
          detail: (step.detail || '').trim(),
          location: typeof step.location === 'string' && step.location.trim() ? step.location.trim() : undefined,
          completed: false,
        })),
        proTips: Array.isArray(raw.proTips)
          ? raw.proTips.filter((t) => typeof t === 'string' && t.trim().length > 0)
          : [],
        bookmarked: true,
        isCustom: true,
        updatedAt: nowIso,
      };

      const payload = { guide };
      setCachedResponse(cacheKey, payload);
      return res.json(payload);
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/guide-agent', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const gameTitle = typeof req.body?.gameTitle === 'string' ? req.body.gameTitle.trim() : '';
      const currentProgress =
        typeof req.body?.currentProgress === 'string' ? req.body.currentProgress.trim() : '';
      const hintPreference = normalizeHintPreference(
        typeof req.body?.hintPreference === 'string' ? req.body.hintPreference : undefined
      );
      const milestones = Array.isArray(req.body?.milestones)
        ? req.body.milestones
            .filter((m: unknown) => typeof m === 'string' && m.trim().length > 0)
            .slice(-8)
        : [];
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-4) : [];
      const imageBase64 =
        typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
      const imageMimeType =
        typeof req.body?.imageMimeType === 'string' && req.body.imageMimeType.startsWith('image/')
          ? req.body.imageMimeType.trim()
          : 'image/png';

      const hasImage = imageBase64.length > 0;
      if (!message && !hasImage) {
        return res.status(400).json({
          error:
            lang === 'ar'
              ? 'أدخل سؤالاً أو أرفق لقطة شاشة أولاً.'
              : 'Enter a question or attach a screenshot first.',
        });
      }

      if (message && !hasImage && isDefinitelyOffTopic(message)) {
        return res.json({
          kind: 'refusal',
          isOffTopic: true,
          replyText: getStrictRefusal(lang),
        });
      }

      if (needsInitialGameScope(message, gameTitle, hasImage)) {
        return res.json({
          kind: 'initialization',
          isOffTopic: false,
          needsProgressCheck: true,
          replyText: buildInitializationPrompt(lang),
        });
      }

      const guideAgentCacheKey = `guide-agent:${lang}:${gameTitle.toLowerCase()}:${currentProgress.toLowerCase()}:${hintPreference}:${message.toLowerCase()}`;
      if (!hasImage && history.length <= 1 && responseCache.has(guideAgentCacheKey)) {
        return res.json(responseCache.get(guideAgentCacheKey));
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const modeDirective =
        hintPreference === 'hint'
          ? 'Hint Mode (subtle directional clue first; zero late-area spoilers)'
          : hintPreference === 'walkthrough'
          ? 'Walkthrough Mode (full step-by-step instructions within current stage)'
          : 'Auto (subtle hint if player asks for a hint/nudge; full walkthrough if stuck or asking how to beat/reach)';

      const historyText = history
        .map((m: { role?: string; content?: string }) =>
          `${m.role === 'user' ? 'Player' : 'Melina'}: ${String(m.content || '').slice(0, 280)}`
        )
        .join('\n');

      const todayIso = new Date().toISOString().slice(0, 10);
      const promptText = [
        `Today's date is ${todayIso}.`,
        `Active Game Title: ${gameTitle || 'Not set yet (detect if player mentions one, otherwise ask during initialization)'}`,
        `Current Progress / Spoiler Shield Boundary: ${currentProgress || 'Unknown'}`,
        `Guidance Mode: ${modeDirective}`,
        milestones.length > 0 ? `Completed Milestones: ${milestones.join(' | ')}` : '',
        historyText ? `Recent Session History:\n${historyText}` : '',
        `Player Query: ${message || 'Analyze this screenshot and tell me what to do next without spoiling ahead.'}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const contentsPayload = hasImage
        ? {
            parts: [
              {
                inlineData: {
                  mimeType: imageMimeType,
                  data: imageBase64,
                },
              },
              { text: promptText },
            ],
          }
        : promptText;

      const { text: rawReply, sources } = await generateGroundedWithFallback({
        contents: contentsPayload,
        systemInstruction: `${GUIDE_AGENT_SYSTEM_INSTRUCTION}${buildLanguageDirective(lang, 'tagged')}`,
        allowSearch: true,
        label: 'Melina guide agent',
      });

      const { cleanText, tags } = parseGroundedTagBlock(rawReply);
      const normalized = normalizeAgentReply(cleanText, undefined, lang);

      if (normalized.isRefusal) {
        return res.json({
          kind: 'refusal',
          isOffTopic: true,
          replyText: getStrictRefusal(lang),
        });
      }

      const payload = {
        kind: 'guide_reply',
        isOffTopic: false,
        needsProgressCheck: tags.NEEDS_PROGRESS_CHECK?.toLowerCase() === 'true',
        replyText: normalized.text || buildInitializationPrompt(lang),
        detectedGame: tags.GAME || '',
        detectedProgress: tags.PROGRESS || '',
        milestoneCompleted: tags.MILESTONE || '',
        suggestedNextStep: tags.NEXT || '',
        sources,
      };
      if (!hasImage && history.length <= 1) {
        setCachedResponse(guideAgentCacheKey, payload);
      }
      return res.json(payload);
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/boss-coach', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const bossName = typeof req.body?.bossName === 'string' ? req.body.bossName.trim() : '';
      const gameTitle = typeof req.body?.gameTitle === 'string' ? req.body.gameTitle.trim() : '';
      const currentGear =
        typeof req.body?.currentGear === 'string' ? req.body.currentGear.trim() : '';
      const requestedPhase = normalizePhaseCap(
        typeof req.body?.reachedPhase === 'string' ? req.body.reachedPhase : undefined
      );
      const effectivePhase = isFullBreakdownRequest(message) ? 'full' : requestedPhase;
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-4) : [];

      if (!message) {
        return res.status(400).json({
          error:
            lang === 'ar'
              ? 'أدخل اسم الزعيم أو الهجمة أو سؤال العتاد.'
              : 'Enter a boss name, attack, or gear question.',
        });
      }

      if (isDefinitelyOffTopic(message)) {
        return res.json({
          kind: 'refusal',
          isOffTopic: true,
          replyText: getStrictRefusal(lang),
        });
      }

      const coachCacheKey = `boss-coach:${lang}:${bossName.toLowerCase()}:${gameTitle.toLowerCase()}:${effectivePhase}:${currentGear.toLowerCase()}:${message.toLowerCase()}`;
      if (history.length <= 1 && responseCache.has(coachCacheKey)) {
        return res.json(responseCache.get(coachCacheKey));
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const historyText = history
        .map((m: { role?: string; content?: string }) =>
          `${m.role === 'user' ? 'Player' : 'Mimir'}: ${String(m.content || '').slice(0, 250)}`
        )
        .join('\n');

      const todayIso = new Date().toISOString().slice(0, 10);
      const promptText = [
        `Today's date is ${todayIso}.`,
        `Target Boss: ${bossName || 'Not locked yet (detect from player query if mentioned)'}`,
        `Game Title: ${gameTitle || 'Not specified yet'}`,
        `Phase Cap (Strict Spoiler Shield): ${formatPhaseLabel(effectivePhase)}`,
        `Player Current Gear / Build: ${currentGear || 'Not specified — suggest universally early/mid accessible counters only, never late-game farming'}`,
        historyText ? `Recent Coaching Turns:\n${historyText}` : '',
        `Player Callout: ${message}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const { text: rawReply, sources } = await generateGroundedWithFallback({
        contents: promptText,
        systemInstruction: `${BOSS_COACH_SYSTEM_INSTRUCTION}${buildLanguageDirective(lang, 'tagged')}`,
        allowSearch: true,
        label: 'Mimir boss coach',
      });

      const { cleanText, tags } = parseGroundedTagBlock(rawReply);
      const normalized = normalizeAgentReply(cleanText, undefined, lang);

      if (normalized.isRefusal) {
        return res.json({
          kind: 'refusal',
          isOffTopic: true,
          replyText: getStrictRefusal(lang),
        });
      }

      const payload = {
        kind: 'coach_reply',
        isOffTopic: false,
        phaseUsed: effectivePhase,
        isDeathDiagnosis:
          tags.DEATH_DIAGNOSIS?.toLowerCase() === 'true' || isDeathReport(message),
        detectedBoss: tags.BOSS || '',
        detectedGame: tags.GAME || '',
        replyText:
          normalized.text ||
          (lang === 'ar'
            ? 'سمِّ الزعيم وأخبرني أي هجمة تصيبك حالياً.'
            : 'Name a boss and tell me which attack is hitting you.'),
        sources,
      };
      if (history.length <= 1) {
        setCachedResponse(coachCacheKey, payload);
      }
      return res.json(payload);
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/progress-agent', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const gameTitle = typeof req.body?.gameTitle === 'string' ? req.body.gameTitle.trim() : '';
      const currentChapter =
        typeof req.body?.currentChapter === 'string' ? req.body.currentChapter.trim() : '';
      const runGoal = normalizeRunGoal(
        typeof req.body?.runGoal === 'string' ? req.body.runGoal : undefined
      );
      const spoilerShieldEnabled = req.body?.spoilerShieldEnabled !== false;
      const currentCompletionPct = clampCompletionPct(
        typeof req.body?.completionEstimatePct === 'number'
          ? req.body.completionEstimatePct
          : 0
      );
      const completedMilestones = Array.isArray(req.body?.completedMilestones)
        ? req.body.completedMilestones
            .filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0)
            .slice(-12)
        : [];
      const trackedGamesSummary =
        typeof req.body?.trackedGamesSummary === 'string'
          ? req.body.trackedGamesSummary.trim().slice(0, 600)
          : '';
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-4) : [];

      if (!message) {
        return res.status(400).json({
          error: lang === 'ar' ? 'لا يمكن أن تكون الرسالة فارغة.' : 'Message cannot be empty.',
        });
      }

      if (isDefinitelyOffTopic(message)) {
        return res.json({
          kind: 'refusal',
          isOffTopic: true,
          replyText: getStrictRefusal(lang),
        });
      }

      if (needsInitialProgressScope({ gameTitle, currentChapter }, message)) {
        return res.json({
          kind: 'init_prompt',
          isOffTopic: false,
          replyText: buildProgressInitializationPrompt(lang),
        });
      }

      const progressCacheKey = `progress-agent:${lang}:${gameTitle.toLowerCase()}:${currentChapter.toLowerCase()}:${runGoal}:${spoilerShieldEnabled}:${currentCompletionPct}:${message.toLowerCase()}`;
      if (history.length <= 1 && responseCache.has(progressCacheKey)) {
        return res.json(responseCache.get(progressCacheKey));
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const historyText = history
        .map((m: { role?: string; content?: string }) =>
          `${m.role === 'user' ? 'Player' : 'Sonic'}: ${String(m.content || '').slice(0, 250)}`
        )
        .join('\n');

      const todayIso = new Date().toISOString().slice(0, 10);
      const promptText = [
        `Today's date is ${todayIso}.`,
        `Game Title: ${gameTitle || 'Detect from player message if named'}`,
        `Current Chapter / Region: ${currentChapter || 'Not specified yet — ask or infer conservatively'}`,
        `Run Goal: ${runGoal === 'casual' ? 'Casual Story Run' : '100% Platinum / Full Completion'}`,
        `Spoiler Shield: ${spoilerShieldEnabled ? 'STRICT ON (hide secret/late-game trophies unless explicitly asked)' : 'OFF (full trophy spoilers allowed)'}`,
        `Current Completion Estimate: ~${currentCompletionPct}%`,
        completedMilestones.length > 0
          ? `Already Completed Milestones/Trophies: ${completedMilestones.join(' | ')}`
          : '',
        trackedGamesSummary ? `Synced Tracker Checklists:\n${trackedGamesSummary}` : '',
        historyText ? `Recent Progress Session Turns:\n${historyText}` : '',
        `Player Update / Query: ${message}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const { text: rawReply, sources } = await generateGroundedWithFallback({
        contents: promptText,
        systemInstruction: `${PROGRESS_AGENT_SYSTEM_INSTRUCTION}${buildLanguageDirective(lang, 'sonic')}`,
        allowSearch: true,
        label: 'Sonic progress agent',
      });

      const { cleanText, tags } = parseGroundedTagBlock(rawReply);
      const normalized = normalizeAgentReply(cleanText, undefined, lang);

      if (normalized.isRefusal) {
        return res.json({
          kind: 'refusal',
          isOffTopic: true,
          replyText: getStrictRefusal(lang),
        });
      }

      const extracted = extractProgressMetadataFromReply(
        normalized.text,
        currentCompletionPct
      );

      const payload = {
        kind: 'progress_reply',
        isOffTopic: false,
        detectedGame: tags.GAME || '',
        updatedChapter: extracted.updatedChapter,
        completionEstimatePct: extracted.completionEstimatePct,
        newlyCompleted: extracted.newlyCompleted,
        missableAlert: extracted.missableAlert,
        replyText:
          normalized.text ||
          (lang === 'ar'
            ? 'شاركني عنوان اللعبة والفصل الحالي وما إذا كنت تهدف للقصة أم لإنهاء 100%.'
            : 'Share your game title, current chapter, and whether you want a casual or 100% run.'),
        sources,
      };
      if (history.length <= 1) {
        setCachedResponse(progressCacheKey, payload);
      }
      return res.json(payload);
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/voice/transcribe', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const rawBase64 =
        typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
      const rawMime =
        typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'audio/webm';
      const mimeType = rawMime.split(';')[0].trim() || 'audio/webm';

      if (!rawBase64) {
        return res.status(400).json({
          error: lang === 'ar' ? 'التسجيل الصوتي فارغ.' : 'Audio recording is empty.',
        });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const extractTranscript = (resp: {
        text?: string;
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      }) => {
        if (resp.text && resp.text.trim()) return resp.text.trim();
        const partsText = resp.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? '')
          .join(' ')
          .trim();
        return partsText || '';
      };

      const promptText =
        lang === 'ar'
          ? 'Transcribe this audio verbatim as plain text. The speaker may speak Arabic, English, or mixed Arabic gaming terms; preserve exact spoken Arabic script and English video game/boss names accurately. Output only the spoken words without quotes or commentary.'
          : 'Transcribe this audio verbatim as plain text. Preserve video game names, boss names, and gaming terminology accurately. Output only the spoken words without quotes or commentary.';

      const transcribeAttempts: Array<{ client: typeof ai; model: string }> = [
        { client: ai, model: TRANSCRIBE_MODEL },
        { client: aiSpeech, model: TRANSCRIBE_MODEL },
        { client: aiSpeech, model: FAST_MODEL },
        { client: aiSpeech, model: FALLBACK_MODEL },
      ];

      let transcript = '';
      let lastTranscribeError: unknown;
      for (const attempt of transcribeAttempts) {
        try {
          const response = await attempt.client.models.generateContent({
            model: attempt.model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType,
                    data: rawBase64,
                  },
                },
                { text: promptText },
              ],
            },
          });
          transcript = extractTranscript(response);
          if (transcript) break;
        } catch (err) {
          lastTranscribeError = err;
          console.error(`[Gemini STT] ${attempt.model} failed:`, err);
        }
      }

      if (!transcript && lastTranscribeError) {
        throw lastTranscribeError;
      }

      if (!transcript) {
        return res.status(422).json({
          error:
            lang === 'ar'
              ? 'لم يتم رصد أي كلام في التسجيل. تحدث بوضوح وأعد المحاولة.'
              : 'No speech was detected in the recording. Please speak clearly and try again.',
        });
      }

      return res.json({ transcript });
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/voice/speak', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
      const cleanText = sanitizeSpeechText(rawText, 1400);
      const voiceName = normalizeVoiceName(
        typeof req.body?.voiceName === 'string' ? req.body.voiceName : undefined
      );

      if (!cleanText) {
        return res.status(400).json({
          error:
            lang === 'ar' ? 'نص التوليد الصوتي لا يمكن أن يكون فارغاً.' : 'Text for voice synthesis cannot be empty.',
        });
      }

      const cacheKey = `tts:${lang}:${voiceName}:${cleanText}`;
      if (responseCache.has(cacheKey)) {
        return res.json(responseCache.get(cacheKey));
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const synthesizeWithModel = async (model: string, includeMetadata: boolean) =>
        aiSpeech.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                includeMetadata
                  ? {
                      text: cleanText,
                      speechMetadata: {
                        style:
                          lang === 'ar'
                            ? 'Clear, authoritative Arabic video game companion briefing'
                            : 'Clear, authoritative, tactical video game companion briefing',
                      },
                    }
                  : { text: cleanText },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });

      let response;
      let lastTtsErr: unknown;
      for (const ttsModel of [TTS_MODEL, TTS_FALLBACK_MODEL]) {
        try {
          try {
            response = await synthesizeWithModel(ttsModel, true);
          } catch (err) {
            const msg = String((err as { message?: string })?.message ?? '');
            if (msg.includes('speechMetadata')) {
              response = await synthesizeWithModel(ttsModel, false);
            } else {
              throw err;
            }
          }
          break;
        } catch (err) {
          lastTtsErr = err;
          const errObj = err as { status?: number };
          const retryable =
            errObj?.status === 429 || errObj?.status === 503 || errObj?.status === 404;
          if (!retryable) throw err;
        }
      }

      if (!response) {
        throw lastTtsErr;
      }

      const audioBase64 =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!audioBase64) {
        return res.status(502).json({
          error: 'Voice synthesis did not return audio data. Please try again.',
        });
      }

      const payload = {
        audioBase64,
        mimeType: 'audio/wav',
        voiceName,
      };
      setCachedResponse(cacheKey, payload);
      return res.json(payload);
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  const LIVE_GAMING_FEEDS: Array<{
    url: string;
    sourceName: string;
    platformHint: string;
  }> = [
    { url: 'https://www.eurogamer.net/feed', sourceName: 'Eurogamer', platformHint: 'Multiplatform' },
    { url: 'https://www.pcgamer.com/rss/', sourceName: 'PC Gamer', platformHint: 'PC' },
    { url: 'https://blog.playstation.com/feed/', sourceName: 'PlayStation.Blog', platformHint: 'PlayStation' },
    { url: 'https://news.xbox.com/en-us/feed/', sourceName: 'Xbox Wire', platformHint: 'Xbox' },
    { url: 'https://www.gematsu.com/feed', sourceName: 'Gematsu', platformHint: 'Nintendo' },
    { url: 'https://www.pocketgamer.com/rss/', sourceName: 'Pocket Gamer', platformHint: 'Mobile' },
    { url: 'https://www.gamespot.com/feeds/game-news/', sourceName: 'GameSpot', platformHint: 'Multiplatform' },
    { url: 'https://feeds.feedburner.com/ign/games-all', sourceName: 'IGN', platformHint: 'Multiplatform' },
    { url: 'https://www.polygon.com/rss/index.xml', sourceName: 'Polygon', platformHint: 'Multiplatform' },
    { url: 'https://www.nintendolife.com/feeds/latest', sourceName: 'Nintendo Life', platformHint: 'Nintendo' },
    { url: 'https://www.rockpapershotgun.com/feed', sourceName: 'Rock Paper Shotgun', platformHint: 'PC' },
  ];

  let liveFeedArticlesCache: { expiresAt: number; articles: RawFeedArticle[] } | null = null;

  async function runGenerateContentWithTimeout(params: {
    model: string;
    contents: string;
    systemInstruction: string;
    thinkingLevel: ThinkingLevel;
    useSearch: boolean;
    timeoutMs: number;
    label: string;
  }) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`${params.label} timeout after ${params.timeoutMs}ms`));
      }, params.timeoutMs);
    });

    const shouldSetThinking =
      !params.useSearch && params.model === PRIMARY_FAST_MODEL;
    const effectiveInstruction = `${params.systemInstruction}${
      params.useSearch ? SEARCH_MANDATE_SUFFIX : DIRECT_FALLBACK_SUFFIX
    }`;

    try {
      return await Promise.race([
        ai.models.generateContent({
          model: params.model,
          contents: params.contents,
          config: {
            systemInstruction: effectiveInstruction,
            ...(shouldSetThinking
              ? { thinkingConfig: { thinkingLevel: params.thinkingLevel } }
              : {}),
            abortSignal: controller.signal,
            ...(params.useSearch ? { tools: [{ googleSearch: {} }] } : {}),
          },
        }),
        timeoutPromise,
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async function fetchLiveGamingFeedArticles(): Promise<RawFeedArticle[]> {
    if (liveFeedArticlesCache && liveFeedArticlesCache.expiresAt > Date.now()) {
      return liveFeedArticlesCache.articles;
    }

    const results = await Promise.allSettled(
      LIVE_GAMING_FEEDS.map(async (feed) => {
        const resp = await fetch(feed.url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; RADAHN-GamingPulse/1.0)',
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
          },
          signal: AbortSignal.timeout(2200),
        });
        if (!resp.ok) return [];
        const xml = await resp.text();
        return parseRssFeedXml(xml, feed.sourceName, feed.platformHint);
      })
    );

    const all: RawFeedArticle[] = [];
    for (const r of results) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        all.push(...r.value);
      }
    }
    if (all.length > 0) {
      liveFeedArticlesCache = {
        expiresAt: Date.now() + 5 * 60 * 1000,
        articles: all,
      };
    }
    return all;
  }

  const newsCache = new Map<string, { expiresAt: number; payload: GamingNewsPulse }>();

  async function generateGamingNewsPulse(
    rawPlatform: string,
    forceRefresh = false,
    lang: RequestLanguage = 'en'
  ): Promise<GamingNewsPulse> {
    const platformFilter = (NEWS_PLATFORM_OPTIONS as readonly string[]).includes(rawPlatform)
      ? rawPlatform
      : 'All Platforms';

    const cacheKey = `news:${lang}:${platformFilter}`;
    const cached = newsCache.get(cacheKey);
    if (
      !forceRefresh &&
      cached &&
      cached.expiresAt > Date.now() &&
      !isNewsPulseStale(cached.payload.fetchedAt)
    ) {
      return cached.payload;
    }

    const liveArticles = await fetchLiveGamingFeedArticles();
    const candidateArticles = selectArticlesForPlatform(liveArticles, platformFilter, 12);

    const todayIso = new Date().toISOString().slice(0, 10);
    const platformFocusInstruction =
      platformFilter === 'All Platforms'
        ? 'Cover the biggest stories across PC, PlayStation, Xbox, Nintendo, and mobile gaming.'
        : `Prioritize breaking and trending gaming news specifically impacting ${platformFilter} gamers this week.`;

    let agentItems: GamingNewsPulse['items'] = [];
    let groundingSources: GamingNewsPulse['sources'] = [];

    if (process.env.GEMINI_API_KEY) {
      const liveContextBlock =
        candidateArticles.length > 0
          ? `\n\nLive verified articles fetched today (${todayIso}):\n` +
            candidateArticles
              .map(
                (a, i) =>
                  `[${i + 1}] (${a.sourceName} · ${a.platformHint}) ${a.title} — ${a.summary.slice(0, 170)}`
              )
              .join('\n')
          : '';

      const langInstruction =
        lang === 'ar'
          ? ' Write ALL 5 news headlines and ALL 1-to-2 sentence summaries strictly in crisp, natural gamer Arabic (translating English RSS titles/facts accurately into Arabic), while preserving the exact 1️⃣ through 5️⃣ structure.'
          : '';

      const prompt = `Today's date is ${todayIso}. Select, filter, and synthesize the 5 absolute hottest, highest-impact video game news stories of the week.${platformFocusInstruction ? ` ${platformFocusInstruction}` : ''} Follow the exact Output Template Structure with 1️⃣ through 5️⃣.${langInstruction}${liveContextBlock}`;

      const orderedModels = modelHealthTracker.orderCandidates([
        { model: FAST_MODEL },
        { model: FALLBACK_MODEL },
      ]);
      const attempts = buildNewsAgentAttemptPlan({
        fastModel: orderedModels[0].model,
        fallbackModel: orderedModels[1]?.model ?? FALLBACK_MODEL,
        hasLiveFeedContext: candidateArticles.length >= 5,
        searchCooldownUntil: searchGroundingCooldownUntil,
      });

      const exhaustedNewsModels = new Set<string>();
      for (const attempt of attempts) {
        if (exhaustedNewsModels.has(attempt.model)) continue;
        const thinkingLevel =
          attempt.thinkingTier === 'minimal' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
        try {
          const response = await runGenerateContentWithTimeout({
            model: attempt.model,
            contents: prompt,
            systemInstruction: `${GAMING_NEWS_AGENT_INSTRUCTION}${lang === 'ar' ? '\n\nWrite all headlines and summaries strictly in fluent gamer Arabic.' : ''}`,
            thinkingLevel,
            useSearch: attempt.useSearch,
            timeoutMs: attempt.useSearch ? NEWS_AGENT_SEARCH_TIMEOUT_MS : NEWS_AGENT_MODEL_TIMEOUT_MS,
            label: 'Gemini news agent',
          });
          const parsed = parseGamingNewsDigest(response.text ?? '');
          if (parsed.length > 0) {
            modelHealthTracker.markHealthy(attempt.model);
            agentItems = parsed;
            const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks as
              | Array<{ web?: { uri?: string; title?: string } }>
              | undefined;
            groundingSources = extractGroundingSources(chunks);
            break;
          }
        } catch (err) {
          const errObj = err as { status?: number; message?: string };
          const dailyExhausted = isDailyQuotaExhaustedError(err);
          const modelExplicitlyExhausted =
            errObj?.status === 404 ||
            (!attempt.useSearch && dailyExhausted) ||
            (dailyExhausted &&
              attempt.model === PRIMARY_FAST_MODEL &&
              String(errObj?.message ?? '').includes(PRIMARY_FAST_MODEL));
          if (modelExplicitlyExhausted) {
            exhaustedNewsModels.add(attempt.model);
          }
          if (
            attempt.useSearch &&
            isQuotaExhaustedError(err) &&
            (!dailyExhausted || attempt.model === SECONDARY_FAST_MODEL)
          ) {
            searchGroundingCooldownUntil = Date.now() + SEARCH_GROUNDING_COOLDOWN_MS;
          }
          if (!attempt.useSearch || modelExplicitlyExhausted || errObj?.status === 503) {
            modelHealthTracker.markUnhealthy(attempt.model, err);
          }
          console.info(
            `[GamingNewsAgent] ${attempt.model} (search=${attempt.useSearch}) fallback (${errObj?.status ?? 'err'})`
          );
        }
      }
    }

    let payload: GamingNewsPulse;
    if (agentItems.length > 0) {
      const feedSources = candidateArticles.slice(0, 6).map((a) => ({
        title: `${a.sourceName}: ${a.title}`,
        url: a.url,
      }));
      const mergedSources =
        groundingSources.length > 0
          ? [...groundingSources, ...feedSources].slice(0, 8)
          : feedSources;
      payload = {
        platformFilter,
        fetchedAt: new Date().toISOString(),
        language: lang,
        items: agentItems,
        digestMessage: formatPulseDigest(agentItems, platformFilter, lang),
        sources: mergedSources,
      };
    } else if (candidateArticles.length > 0) {
      const fallbackPulse = synthesizePulseFromFeedArticles(candidateArticles, platformFilter, lang);
      payload = {
        platformFilter,
        fetchedAt: new Date().toISOString(),
        language: lang,
        ...fallbackPulse,
      };
    } else {
      throw new Error(
        lang === 'ar'
          ? 'مصادر أخبار الألعاب المباشرة غير متاحة مؤقتاً. يرجى المحاولة بعد قليل.'
          : 'Live gaming news feeds are temporarily unreachable. Please retry shortly.'
      );
    }

    newsCache.set(cacheKey, {
      expiresAt: Date.now() + 10 * 60 * 1000,
      payload,
    });

    return payload;
  }

  let cachedBotProfile: {
    expiresAt: number;
    botUsername?: string;
    botName?: string;
  } | null = null;

  function getTelegramGatewayInfo(): TelegramGatewayInfo {
    const provider = process.env.TELEGRAM_BOT_TOKEN ? 'telegram_bot' : 'none';
    const defaultChatId = (process.env.TELEGRAM_DEFAULT_CHAT_ID || '').trim();
    return {
      configured: provider !== 'none',
      provider,
      ...(cachedBotProfile?.botUsername ? { botUsername: cachedBotProfile.botUsername } : {}),
      ...(cachedBotProfile?.botName ? { botName: cachedBotProfile.botName } : {}),
      hasDefaultChatId: Boolean(defaultChatId),
      ...(defaultChatId ? { defaultChatId } : {}),
    };
  }

  async function getTelegramGatewayInfoAsync(): Promise<TelegramGatewayInfo> {
    const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!botToken) {
      return getTelegramGatewayInfo();
    }
    if (!cachedBotProfile || cachedBotProfile.expiresAt <= Date.now()) {
      try {
        const resp = await fetch(
          `https://api.telegram.org/bot${encodeURIComponent(botToken)}/getMe`,
          { signal: AbortSignal.timeout(3500) }
        );
        const body = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          result?: { username?: string; first_name?: string };
        };
        if (resp.ok && body.ok && body.result) {
          cachedBotProfile = {
            expiresAt: Date.now() + 10 * 60_000,
            botUsername: body.result.username,
            botName: body.result.first_name,
          };
        }
      } catch {
        // Keep base gateway info without failing request
      }
    }
    return getTelegramGatewayInfo();
  }

  async function dispatchTelegramChannel(
    target: NormalizedTelegramTarget,
    telegramHtml: string,
    lang: RequestLanguage = 'en'
  ): Promise<{ sent: boolean; failed: boolean; detail: string }> {
    const gw = getTelegramGatewayInfo();
    const isAr = lang === 'ar';

    if (gw.provider === 'telegram_bot') {
      const botToken = process.env.TELEGRAM_BOT_TOKEN!;
      const chatId = target.apiChatId || (process.env.TELEGRAM_DEFAULT_CHAT_ID || '').trim();

      if (!chatId) {
        return {
          sent: false,
          failed: true,
          detail: isAr
            ? 'بوت تيليجرام لا يدعم أرقام الهواتف؛ استخدم معرف Chat ID الرقمي أو @channel.'
            : 'Telegram Bot cannot DM phone numbers directly; enter your numeric Chat ID or @channel.',
        };
      }

      try {
        const resp = await fetch(
          `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text: telegramHtml,
              parse_mode: 'HTML',
              disable_web_page_preview: true,
            }),
            signal: AbortSignal.timeout(8000),
          }
        );

        const body = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          description?: string;
        };

        if (!resp.ok || !body.ok) {
          return {
            sent: false,
            failed: true,
            detail: formatTelegramGatewayError(target.normalized, resp.status, body.description, lang),
          };
        }

        return {
          sent: true,
          failed: false,
          detail: isAr
            ? `تم الإرسال التلقائي إلى تيليجرام (${target.normalized})`
            : `Telegram sent to ${target.normalized}`,
        };
      } catch (err) {
        return {
          sent: false,
          failed: true,
          detail: isAr
            ? `فشل الإرسال إلى تيليجرام: ${err instanceof Error ? err.message : 'خطأ في الشبكة'}`
            : `Telegram failed: ${err instanceof Error ? err.message : 'Network error'}`,
        };
      }
    }

    return {
      sent: false,
      failed: false,
      detail: isAr
        ? `تم تجهيز الملخص لـ ${target.normalized}، لكن الإرسال التلقائي يتطلب إضافة TELEGRAM_BOT_TOKEN في الإعدادات > Secrets.`
        : `Digest prepared for ${target.normalized}, but autonomous push requires TELEGRAM_BOT_TOKEN in Settings > Secrets.`,
    };
  }

  const SCHEDULE_STORE_PATH = path.join(os.tmpdir(), 'radahn-news-schedules-telegram-v1.json');
  const DEFAULT_SCHEDULE_ID = 'default';

  const DEFAULT_NEWS_SCHEDULE: DailyNewsScheduleConfig = {
    enabled: false,
    telegramTarget: '',
    platformFilter: 'All Platforms',
    sendTimes: [DEFAULT_SCHEDULE_TIME],
    timeZone: 'UTC',
    language: 'en',
    lastDispatchedSlotKeys: [],
    lastDeliveryStatus: 'idle',
    lastDispatch: null,
  };

  function loadScheduleMap(): Map<string, DailyNewsScheduleConfig> {
    const map = new Map<string, DailyNewsScheduleConfig>();
    try {
      if (fs.existsSync(SCHEDULE_STORE_PATH)) {
        const raw = fs.readFileSync(SCHEDULE_STORE_PATH, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, DailyNewsScheduleConfig>;
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === 'object') {
            map.set(k, {
              ...DEFAULT_NEWS_SCHEDULE,
              ...v,
              sendTimes: normalizeSendTimes(v.sendTimes),
            });
          }
        }
      }
    } catch {
      // Fall back to fresh in-memory schedule store
    }
    const defaultChatId = (process.env.TELEGRAM_DEFAULT_CHAT_ID || '').trim();
    if (!map.has(DEFAULT_SCHEDULE_ID) && process.env.TELEGRAM_BOT_TOKEN && defaultChatId) {
      map.set(DEFAULT_SCHEDULE_ID, {
        ...DEFAULT_NEWS_SCHEDULE,
        enabled: true,
        telegramTarget: defaultChatId,
      });
    }
    return map;
  }

  const scheduleStore = loadScheduleMap();

  function persistScheduleMap() {
    try {
      const obj = Object.fromEntries(scheduleStore.entries());
      fs.writeFileSync(SCHEDULE_STORE_PATH, JSON.stringify(obj, null, 2), 'utf8');
    } catch {
      // Ignore write failures in read-only environments
    }
  }

  let scheduleRunInFlight = false;
  const failedSlotRetryAfter = new Map<string, number>();

  async function executeScheduledDispatch(
    scheduleKey: string,
    config: DailyNewsScheduleConfig,
    scheduledSlot = 'manual',
    slotKey?: string,
    forceRefresh = true,
    persistSchedule = true,
    lang: RequestLanguage = config.language === 'ar' ? 'ar' : 'en'
  ): Promise<{ schedule: DailyNewsScheduleConfig; pulse: GamingNewsPulse }> {
    const targetCheck = normalizeTelegramTarget(config.telegramTarget);
    if (!targetCheck.valid) {
      throw new Error(targetCheck.error || 'Enter a valid Telegram @username, phone number, or Chat ID.');
    }

    const gw = getTelegramGatewayInfo();
    const pulse = await generateGamingNewsPulse(config.platformFilter, forceRefresh, lang);
    const telegramHtml = formatTelegramHtmlPulse(pulse.items, pulse.platformFilter, lang);
    const result = await dispatchTelegramChannel(targetCheck, telegramHtml, lang);

    const status: DailyDispatchStatus = result.sent
      ? 'sent_via_api'
      : result.failed
        ? 'failed'
        : 'ready_for_dispatch';

    const detail =
      status === 'failed'
        ? lang === 'ar'
          ? `${result.detail}. الملخص جاهز — استخدم زر الإرسال عبر تيليجرام أدناه.`
          : `${result.detail}. Digest is ready — use the Send via Telegram button below to open Telegram immediately.`
        : result.detail;

    const clock = getLocalClockParts(new Date(), config.timeZone);
    const nowIso = new Date().toISOString();

    const dispatchRecord: DailyDispatchRecord = {
      dispatchedAt: nowIso,
      localDate: clock.localDate,
      scheduledSlot,
      telegramTarget: targetCheck.normalized,
      platformFilter: pulse.platformFilter,
      status,
      detail,
      digestMessage: pulse.digestMessage,
      items: pulse.items,
    };

    const markSlotDone = Boolean(slotKey) && shouldMarkSlotDispatched(status, gw.configured);
    if (slotKey) {
      const retryKey = `${scheduleKey}:${slotKey}`;
      if (status === 'failed') {
        failedSlotRetryAfter.set(retryKey, Date.now() + 5 * 60_000);
      } else {
        failedSlotRetryAfter.delete(retryKey);
      }
    }

    const nextSlotKeys =
      slotKey && markSlotDone
        ? Array.from(new Set([...(config.lastDispatchedSlotKeys ?? []), slotKey])).slice(-20)
        : config.lastDispatchedSlotKeys ?? [];

    const updated: DailyNewsScheduleConfig = {
      ...config,
      language: lang,
      telegramTarget: targetCheck.normalized,
      sendTimes: normalizeSendTimes(config.sendTimes),
      lastDispatchedSlotKeys: nextSlotKeys,
      lastDispatchedAt: nowIso,
      lastDeliveryStatus: status,
      lastDeliveryDetail: detail,
      lastDispatch: dispatchRecord,
    };

    if (persistSchedule) {
      scheduleStore.set(scheduleKey, updated);
      persistScheduleMap();
    }

    return { schedule: updated, pulse };
  }

  async function checkDueDailySchedules(): Promise<number> {
    if (scheduleRunInFlight) return 0;
    scheduleRunInFlight = true;
    let dispatchedCount = 0;
    try {
      const now = new Date();
      for (const [key, config] of scheduleStore.entries()) {
        const due = findDueScheduleSlot(config, now);
        if (due) {
          const retryKey = `${key}:${due.slotKey}`;
          const retryAfter = failedSlotRetryAfter.get(retryKey) ?? 0;
          if (retryAfter > Date.now()) {
            continue;
          }
          try {
            const lang: RequestLanguage = config.language === 'ar' ? 'ar' : 'en';
            await executeScheduledDispatch(key, config, due.slot, due.slotKey, true, true, lang);
            dispatchedCount += 1;
          } catch (err) {
            failedSlotRetryAfter.set(retryKey, Date.now() + 3 * 60_000);
            console.error('[DailyNewsScheduler] Dispatch error:', err);
          }
        }
      }
    } finally {
      scheduleRunInFlight = false;
    }
    return dispatchedCount;
  }

  const dailySchedulerTimer = setInterval(() => {
    void checkDueDailySchedules();
  }, 30_000);
  if (typeof dailySchedulerTimer.unref === 'function') {
    dailySchedulerTimer.unref();
  }

  let newsAutoRefreshInFlight = false;
  async function runTwelveHourNewsAutoRefresh() {
    if (newsAutoRefreshInFlight) return;
    newsAutoRefreshInFlight = true;
    try {
      const cachedPlatforms = Array.from(newsCache.values()).map((entry) => entry.payload.platformFilter);
      const platformsToRefresh = Array.from(new Set(['All Platforms', ...cachedPlatforms]));
      for (const platform of platformsToRefresh) {
        try {
          await generateGamingNewsPulse(platform, true);
        } catch (err) {
          console.error(`[GamingNewsAutoRefresh] Refresh failed for ${platform}:`, err);
        }
      }
    } finally {
      newsAutoRefreshInFlight = false;
    }
  }

  const newsAutoRefreshTimer = setInterval(() => {
    void runTwelveHourNewsAutoRefresh();
  }, NEWS_AUTO_REFRESH_INTERVAL_MS);
  if (typeof newsAutoRefreshTimer.unref === 'function') {
    newsAutoRefreshTimer.unref();
  }

  app.post('/api/news/pulse', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const rawPlatform =
        typeof req.body?.platformFilter === 'string'
          ? req.body.platformFilter.trim()
          : 'All Platforms';
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const payload = await generateGamingNewsPulse(rawPlatform, forceRefresh, lang);
      return res.json(payload);
    } catch (err) {
      const msg =
        err instanceof Error && (err.message.includes('unreachable') || err.message.includes('غير متاحة'))
          ? err.message
          : null;
      if (msg) {
        return res.status(503).json({ error: msg });
      }
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/news-agent', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const focusMode = normalizeNewsAgentFocus(
        typeof req.body?.focusMode === 'string' ? req.body.focusMode : undefined
      );
      const gameOrPlatformFilter =
        typeof req.body?.gameOrPlatformFilter === 'string'
          ? req.body.gameOrPlatformFilter.trim().slice(0, 120)
          : '';
      const pulseHeadlines = Array.isArray(req.body?.pulseHeadlines)
        ? req.body.pulseHeadlines
            .filter((h: unknown): h is string => typeof h === 'string' && h.trim().length > 0)
            .slice(0, 5)
        : [];
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];

      if (!message) {
        return res.status(400).json({
          error:
            lang === 'ar'
              ? 'أدخل لعبة أو تحديثاً أو عرضاً مجانياً أو سؤالاً.'
              : 'Enter a game, patch, freebie, or live-ops question.',
        });
      }

      if (isDefinitelyOffTopic(message)) {
        return res.json({
          kind: 'refusal',
          isOffTopic: true,
          replyText: getStrictRefusal(lang),
        });
      }

      const laneCheck = detectOutOfLaneRequest(message, lang);
      if (laneCheck.outOfLane && laneCheck.redirectMessage) {
        return res.json({
          kind: 'out_of_lane',
          isOffTopic: false,
          isOutOfLane: true,
          redirectTarget: laneCheck.redirectTarget,
          replyText: laneCheck.redirectMessage,
        });
      }

      const newsAgentCacheKey = `news-agent:${lang}:${focusMode}:${gameOrPlatformFilter.toLowerCase()}:${message.toLowerCase()}`;
      if (history.length <= 1 && responseCache.has(newsAgentCacheKey)) {
        return res.json(responseCache.get(newsAgentCacheKey));
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const allowsRumors = userExplicitlyAskedForRumors(message);
      const nowIso = new Date().toISOString();

      // Pull cached pulse + live verified RSS feed articles
      const liveArticles = await fetchLiveGamingFeedArticles().catch(() => []);
      const queryTokens = `${message} ${gameOrPlatformFilter}`
        .toLowerCase()
        .split(/[^a-z0-9\u0600-\u06FF]+/)
        .filter((t) => t.length >= 3);

      const scoredArticles = [...liveArticles]
        .map((art) => {
          const hay = `${art.title} ${art.summary} ${art.platformHint} ${art.sourceName}`.toLowerCase();
          const hits = queryTokens.reduce((acc, tok) => (hay.includes(tok) ? acc + 1 : acc), 0);
          return { art, hits };
        })
        .sort((a, b) => b.hits - a.hits || b.art.publishedMs - a.art.publishedMs);

      const topMatchedArticles =
        scoredArticles.length > 0
          ? scoredArticles.slice(0, 5).map((x) => x.art)
          : selectArticlesForPlatform(liveArticles, 'All Platforms', 5);

      const feedSources: GamingNewsPulse['sources'] = topMatchedArticles.slice(0, 4).map((a) => ({
        title: `${a.sourceName}: ${a.title}`,
        url: a.url,
      }));

      const liveRssBlock =
        topMatchedArticles.length > 0
          ? topMatchedArticles
              .map(
                (a, idx) =>
                  `[${idx + 1}] (${a.sourceName} · ${new Date(a.publishedMs).toISOString().slice(0, 10)}) ${a.title} — ${a.summary.slice(0, 180)}`
              )
              .join('\n')
          : '';

      let liveHeadlinesContext = pulseHeadlines.join('\n');
      if (!liveHeadlinesContext) {
        const cachedPulse =
          newsCache.get(`news:${lang}:All Platforms`)?.payload ??
          newsCache.get('news:en:All Platforms')?.payload;
        if (cachedPulse && !isNewsPulseStale(cachedPulse.fetchedAt)) {
          liveHeadlinesContext = cachedPulse.items
            .map((i) => `${i.rank}. ${i.headline} — ${i.summary.slice(0, 160)}`)
            .join('\n');
        }
      }

      const historyText = history
        .slice(-3)
        .map((m: { role?: string; content?: string }) =>
          `${m.role === 'user' ? 'Player' : 'Chloe'}: ${String(m.content || '').slice(0, 240)}`
        )
        .join('\n');

      const promptText = [
        `Current Date/Time (UTC): ${nowIso}`,
        `Focus Lane: ${formatNewsFocusLabel(focusMode, 'en')}`,
        gameOrPlatformFilter ? `Target Game / Platform Scope: ${gameOrPlatformFilter}` : '',
        allowsRumors
          ? 'Rumor Policy: User explicitly asked about leaks/rumors — clearly prefix any unconfirmed info with [UNVERIFIED RUMOR] (or [شائعة غير مؤكدة] in Arabic).'
          : 'Rumor Policy: STRICTLY VERIFIED ONLY — omit all rumors/leaks.',
        liveHeadlinesContext ? `Current Cached Top Headlines:\n${liveHeadlinesContext}` : '',
        liveRssBlock ? `Live Verified Feed Articles:\n${liveRssBlock}` : '',
        historyText ? `Recent Live Ops Thread:\n${historyText}` : '',
        `Player Intel Request: ${message}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const orderedModels = modelHealthTracker.orderCandidates([
        { model: FAST_MODEL },
        { model: FALLBACK_MODEL },
      ]);
      const attempts = buildNewsAgentAttemptPlan({
        fastModel: orderedModels[0].model,
        fallbackModel: orderedModels[1]?.model ?? FALLBACK_MODEL,
        hasLiveFeedContext: topMatchedArticles.length >= 3,
        searchCooldownUntil: searchGroundingCooldownUntil,
        preferSearch: true,
      });

      let rawReply = '';
      let groundedSources: GamingNewsPulse['sources'] = [];
      let lastError: unknown;
      const exhaustedChloeModels = new Set<string>();

      for (let idx = 0; idx < attempts.length; idx++) {
        const attempt = attempts[idx];
        if (exhaustedChloeModels.has(attempt.model)) continue;

        const thinkingLevel =
          attempt.thinkingTier === 'minimal' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
        const isLastAttempt = idx === attempts.length - 1;

        try {
          const response = await runGenerateContentWithTimeout({
            model: attempt.model,
            contents: promptText,
            systemInstruction: `${LIVE_OPS_NEWS_AGENT_INSTRUCTION}${buildLanguageDirective(lang, 'chloe')}`,
            thinkingLevel,
            useSearch: attempt.useSearch,
            timeoutMs: attempt.timeoutMs,
            label: 'News agent',
          });

          const text = (response.text ?? '').trim();
          if (text) {
            modelHealthTracker.markHealthy(attempt.model);
            rawReply = text;
            const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks as
              | Array<{ web?: { uri?: string; title?: string } }>
              | undefined;
            const searchSources = extractGroundingSources(chunks);
            groundedSources = searchSources.length > 0 ? searchSources : feedSources;
            break;
          }
        } catch (err) {
          lastError = err;
          const errObj = err as { status?: number; message?: string };
          const dailyExhausted = isDailyQuotaExhaustedError(err);
          const modelExplicitlyExhausted =
            errObj?.status === 404 ||
            (!attempt.useSearch && dailyExhausted) ||
            (dailyExhausted &&
              attempt.model === PRIMARY_FAST_MODEL &&
              String(errObj?.message ?? '').includes(PRIMARY_FAST_MODEL));
          if (modelExplicitlyExhausted) {
            exhaustedChloeModels.add(attempt.model);
          }
          if (
            attempt.useSearch &&
            isQuotaExhaustedError(err) &&
            (!dailyExhausted || attempt.model === SECONDARY_FAST_MODEL)
          ) {
            searchGroundingCooldownUntil = Date.now() + SEARCH_GROUNDING_COOLDOWN_MS;
          }
          if (!attempt.useSearch || modelExplicitlyExhausted || errObj?.status === 503) {
            modelHealthTracker.markUnhealthy(attempt.model, err);
          }
          const retryable = !isLastAttempt && isRetryableNewsAttemptError(err, attempt.useSearch);
          if (retryable) {
            console.info(
              `[NewsAgent] ${attempt.model} (search=${attempt.useSearch}) fallback -> next (${errObj?.status ?? 'err'})`
            );
          } else {
            console.info(
              `[NewsAgent] ${attempt.model} (search=${attempt.useSearch}) stopped (${errObj?.status ?? 'err'})`
            );
          }
          if (!retryable) break;
        }
      }

      if (!rawReply) {
        if (lastError) throw lastError;
        return res.status(502).json({
          error:
            lang === 'ar'
              ? 'تعذر على كلوي التحقق من التحديثات المباشرة الآن. يرجى المحاولة مجدداً.'
              : 'Chloe could not verify live-ops updates right now. Please retry.',
        });
      }

      const trimmedRawReply = rawReply.trim();
      if (trimmedRawReply === STRICT_REFUSAL || trimmedRawReply === getStrictRefusal(lang)) {
        return res.json({
          kind: 'refusal',
          isOffTopic: true,
          replyText: getStrictRefusal(lang),
        });
      }

      const sanitized = sanitizeNewsAgentReply(rawReply);

      const payload = {
        kind: 'news_reply',
        isOffTopic: false,
        isOutOfLane: false,
        focusUsed: focusMode,
        actionDeadline: sanitized.actionDeadline || '',
        sources: groundedSources,
        replyText: sanitized.content,
      };
      if (history.length <= 1) {
        setCachedResponse(newsAgentCacheKey, payload, 3 * 60 * 1000);
      }
      return res.json(payload);
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.get('/api/news/telegram/status', async (_req, res) => {
    const gateway = await getTelegramGatewayInfoAsync();
    return res.json({ gateway });
  });

  app.post('/api/news/telegram/discover-chats', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
      if (!botToken) {
        return res.status(400).json({
          error:
            lang === 'ar'
              ? 'متغير TELEGRAM_BOT_TOKEN غير مضاف في الإعدادات > Secrets.'
              : 'TELEGRAM_BOT_TOKEN is not configured in Settings > Secrets.',
        });
      }

      const resp = await fetch(
        `https://api.telegram.org/bot${encodeURIComponent(botToken)}/getUpdates?limit=30`,
        { signal: AbortSignal.timeout(6000) }
      );
      const body = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        result?: Array<{
          message?: {
            chat?: {
              id?: number | string;
              type?: string;
              title?: string;
              username?: string;
              first_name?: string;
              last_name?: string;
            };
          };
          channel_post?: {
            chat?: {
              id?: number | string;
              type?: string;
              title?: string;
              username?: string;
              first_name?: string;
              last_name?: string;
            };
          };
          my_chat_member?: {
            chat?: {
              id?: number | string;
              type?: string;
              title?: string;
              username?: string;
              first_name?: string;
              last_name?: string;
            };
          };
        }>;
      };

      if (!resp.ok || !body.ok) {
        return res.status(502).json({
          error: formatTelegramGatewayError('Telegram Bot', resp.status, body.description, lang),
        });
      }

      const seen = new Set<string>();
      const chats: TelegramDiscoveredChat[] = [];
      const updates = Array.isArray(body.result) ? [...body.result].reverse() : [];
      for (const upd of updates) {
        const chat = upd.message?.chat || upd.channel_post?.chat || upd.my_chat_member?.chat;
        if (!chat || chat.id === undefined || chat.id === null) continue;
        const chatId = String(chat.id);
        if (seen.has(chatId)) continue;
        seen.add(chatId);
        const fullName = [chat.first_name, chat.last_name].filter(Boolean).join(' ').trim();
        chats.push({
          chatId,
          title: chat.title || fullName || (chat.username ? `@${chat.username}` : chatId),
          ...(chat.username ? { username: `@${chat.username}` } : {}),
          type: chat.type || 'private',
        });
      }

      return res.json({ chats });
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.get('/api/news/schedule', async (_req, res) => {
    const schedule = scheduleStore.get(DEFAULT_SCHEDULE_ID) ?? DEFAULT_NEWS_SCHEDULE;
    return res.json({
      schedule,
      gateway: await getTelegramGatewayInfoAsync(),
    });
  });

  app.put('/api/news/schedule', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const existing = scheduleStore.get(DEFAULT_SCHEDULE_ID) ?? DEFAULT_NEWS_SCHEDULE;
      const enabled = Boolean(req.body?.enabled);
      const rawTelegram =
        typeof req.body?.telegramTarget === 'string'
          ? req.body.telegramTarget.trim()
          : existing.telegramTarget;

      const targetCheck = normalizeTelegramTarget(rawTelegram);
      if (enabled && !targetCheck.valid) {
        return res.status(400).json({
          error:
            targetCheck.error ||
            (lang === 'ar'
              ? 'أدخل اسم مستخدم تيليجرام صحيحاً أو Chat ID رقمياً.'
              : 'Enter a valid Telegram @username, phone number, or numeric Chat ID.'),
        });
      }

      const rawPlatform =
        typeof req.body?.platformFilter === 'string'
          ? req.body.platformFilter.trim()
          : existing.platformFilter;
      const platformFilter = (NEWS_PLATFORM_OPTIONS as readonly string[]).includes(rawPlatform)
        ? rawPlatform
        : 'All Platforms';

      const sendTimes = normalizeSendTimes(req.body?.sendTimes ?? existing.sendTimes);
      const timeZone = sanitizeTimeZone(
        typeof req.body?.timeZone === 'string' ? req.body.timeZone : existing.timeZone
      );

      const updated: DailyNewsScheduleConfig = {
        ...existing,
        enabled,
        telegramTarget: targetCheck.valid ? targetCheck.normalized : rawTelegram,
        platformFilter,
        sendTimes,
        timeZone,
        language: lang,
      };

      scheduleStore.set(DEFAULT_SCHEDULE_ID, updated);
      persistScheduleMap();

      return res.json({
        schedule: updated,
        gateway: await getTelegramGatewayInfoAsync(),
      });
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  async function handleScheduleTick(req: express.Request, res: express.Response) {
    try {
      const dispatchedCount = await checkDueDailySchedules();
      const schedule = scheduleStore.get(DEFAULT_SCHEDULE_ID) ?? DEFAULT_NEWS_SCHEDULE;
      return res.json({
        checked: true,
        dispatchedCount,
        schedule,
        gateway: await getTelegramGatewayInfoAsync(),
      });
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  }

  app.get('/api/news/schedule/tick', handleScheduleTick);
  app.post('/api/news/schedule/tick', handleScheduleTick);

  app.post('/api/news/schedule/run-now', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const existing = scheduleStore.get(DEFAULT_SCHEDULE_ID) ?? DEFAULT_NEWS_SCHEDULE;
      const rawTelegram =
        typeof req.body?.telegramTarget === 'string'
          ? req.body.telegramTarget.trim()
          : existing.telegramTarget;

      const targetCheck = normalizeTelegramTarget(rawTelegram);
      if (!targetCheck.valid) {
        return res.status(400).json({
          error:
            targetCheck.error ||
            (lang === 'ar'
              ? 'أدخل معرف @تيليجرام أو رقم الهاتف أو Chat ID أولاً.'
              : 'Enter a valid Telegram @username, phone number, or numeric Chat ID first.'),
        });
      }

      const rawPlatform =
        typeof req.body?.platformFilter === 'string'
          ? req.body.platformFilter.trim()
          : existing.platformFilter;
      const platformFilter = (NEWS_PLATFORM_OPTIONS as readonly string[]).includes(rawPlatform)
        ? rawPlatform
        : 'All Platforms';

      const sendTimes = normalizeSendTimes(req.body?.sendTimes ?? existing.sendTimes);
      const timeZone = sanitizeTimeZone(
        typeof req.body?.timeZone === 'string' ? req.body.timeZone : existing.timeZone
      );
      const slot =
        typeof req.body?.scheduledSlot === 'string' ? req.body.scheduledSlot.trim() : 'manual';
      const slotKey =
        typeof req.body?.slotKey === 'string' ? req.body.slotKey.trim() : undefined;

      // Preserve current enabled state on manual immediate send unless slotKey indicates scheduled run
      const keepEnabled = slotKey ? true : existing.enabled;

      const targetConfig: DailyNewsScheduleConfig = {
        ...existing,
        enabled: keepEnabled,
        telegramTarget: targetCheck.normalized,
        platformFilter,
        sendTimes,
        timeZone,
        language: lang,
      };

      const { schedule, pulse } = await executeScheduledDispatch(
        DEFAULT_SCHEDULE_ID,
        targetConfig,
        slot,
        slotKey,
        true,
        true,
        lang
      );

      return res.json({
        schedule,
        pulse,
        gateway: await getTelegramGatewayInfoAsync(),
      });
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // AUTONOMOUS VISUAL AGENTS (Chat, Boss Hub Mimir, Guides Melina, Progress Sonic)
  // =========================================================================

  const ALLOWED_VISION_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

  function parseVisionFrameInput(body: unknown): {
    frameBase64: string;
    mimeType: string;
    sourceType: VisionFeedSource;
  } | { error: string } {
    if (!body || typeof body !== 'object') {
      return { error: 'Missing request payload.' };
    }
    const obj = body as Record<string, unknown>;
    const rawBase64 = typeof obj.frameBase64 === 'string' ? obj.frameBase64.trim() : '';
    if (!rawBase64 || rawBase64.length < 32) {
      return { error: 'No captured video/image frame received.' };
    }
    if (rawBase64.length > 9_000_000) {
      return { error: 'Captured frame exceeds maximum size limit.' };
    }
    const rawMime = typeof obj.mimeType === 'string' ? obj.mimeType.trim() : 'image/jpeg';
    const mimeType = ALLOWED_VISION_MIME.has(rawMime) ? rawMime : 'image/jpeg';
    const rawSource = typeof obj.sourceType === 'string' ? obj.sourceType.trim() : 'screen';
    const sourceType: VisionFeedSource =
      rawSource === 'camera' || rawSource === 'image' ? rawSource : 'screen';

    return { frameBase64: rawBase64, mimeType, sourceType };
  }

  app.post('/api/vision/chat-diagnose', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const parsedFrame = parseVisionFrameInput(req.body);
      if ('error' in parsedFrame) {
        return res.status(400).json({ error: parsedFrame.error });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const topicFocus =
        typeof req.body?.topicFocus === 'string' ? req.body.topicFocus.trim() : 'All Topics';
      const previousObservation =
        typeof req.body?.previousObservation === 'string'
          ? req.body.previousObservation.trim().slice(0, 220)
          : '';

      const prompt = [
        `Active Chat Focus: ${topicFocus}`,
        previousObservation ? `Previous Diagnostic Already Reported: ${previousObservation}` : '',
        'Inspect this live gameplay / screen / camera frame for actionable gaming diagnostics (HUD warnings, stamina/HP drain, status ailments, equipment load, settings/frame-pacing issues, boss telegraphs, or puzzle clues).',
        'If it is clearly NOT a video game or gaming setup, set isGamingContext=false and hasNewFinding=false.',
        'If nothing meaningfully new or actionable changed compared to Previous Diagnostic, set hasNewFinding=false.',
        buildLanguageDirective(lang, 'json'),
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateFastWithFallback({
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: parsedFrame.mimeType,
                data: parsedFrame.frameBase64,
              },
            },
            { text: prompt },
          ],
        },
        systemInstruction: `You are RADAHN Autonomous Live-Vision Diagnostic Engine. Analyze captured gaming screens/cameras concisely. Never hallucinate unreadable text. Output strict JSON.${buildLanguageDirective(lang, 'json')}`,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            isGamingContext: { type: Type.BOOLEAN },
            detectedGame: { type: Type.STRING },
            diagnosticCategory: { type: Type.STRING },
            hasNewFinding: { type: Type.BOOLEAN },
            headline: { type: Type.STRING },
            feedback: { type: Type.STRING },
          },
          required: ['isGamingContext', 'hasNewFinding', 'headline', 'feedback'],
        },
      });

      const raw = JSON.parse(response.text || '{}') as Record<string, unknown>;
      return res.json(normalizeChatVisionResult(raw, parsedFrame.sourceType));
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/vision/boss-analyze', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const parsedFrame = parseVisionFrameInput(req.body);
      if ('error' in parsedFrame) {
        return res.status(400).json({ error: parsedFrame.error });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const currentGear =
        typeof req.body?.currentGear === 'string'
          ? req.body.currentGear.trim().slice(0, 300)
          : '';

      const prompt = [
        'Inspect this live gameplay frame for a video game boss encounter (boss health bar, boss arena, enemy model, or encounter UI).',
        currentGear ? `Player Current Gear / Build: ${currentGear}` : '',
        'If a boss encounter is visible or identifiable, set bossDetected=true and return verified weaknesses, resistances, immediate counter-strategy, and 2-4 key move telegraphs with dodge/parry counters.',
        'If no boss encounter is visible, set bossDetected=false cleanly.',
        buildLanguageDirective(lang, 'json'),
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateFastWithFallback({
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: parsedFrame.mimeType,
                data: parsedFrame.frameBase64,
              },
            },
            { text: prompt },
          ],
        },
        systemInstruction: `You are Mimir, Autonomous Boss Encounter Vision Analyst. Detect boss fights instantly from frames and output exact weaknesses, resistances, and counter strategies in strict JSON.${buildLanguageDirective(lang, 'json')}`,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            bossDetected: { type: Type.BOOLEAN },
            bossName: { type: Type.STRING },
            gameTitle: { type: Type.STRING },
            detectedPhase: { type: Type.STRING },
            threatLevel: { type: Type.STRING },
            weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
            resistances: { type: Type.ARRAY, items: { type: Type.STRING } },
            immediateCounterStrategy: { type: Type.STRING },
            keyMoveCounters: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  attackName: { type: Type.STRING },
                  telegraph: { type: Type.STRING },
                  counter: { type: Type.STRING },
                },
                required: ['attackName', 'counter'],
              },
            },
            recommendedPrep: { type: Type.STRING },
          },
          required: ['bossDetected', 'bossName', 'gameTitle', 'weaknesses', 'immediateCounterStrategy'],
        },
      });

      const raw = JSON.parse(response.text || '{}') as Record<string, unknown>;
      return res.json(normalizeBossVisionResult(raw));
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/vision/map-navigate', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const parsedFrame = parseVisionFrameInput(req.body);
      if ('error' in parsedFrame) {
        return res.status(400).json({ error: parsedFrame.error });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const gameTitleHint =
        typeof req.body?.gameTitle === 'string' ? req.body.gameTitle.trim().slice(0, 120) : '';
      const hintPreference = normalizeHintPreference(
        typeof req.body?.hintPreference === 'string' ? req.body.hintPreference : undefined
      );

      const prompt = [
        gameTitleHint ? `Known Game Title: ${gameTitleHint}` : '',
        `Guidance Style: ${hintPreference === 'hint' ? 'Spoiler-safe subtle directional hints' : 'Clear structural navigation & walkthrough directives'}`,
        'Analyze any visible in-game map, minimap, compass, quest markers, or recognizable area landmarks.',
        'Identify the game, region, sub-area landmark, player spatial position, 2-5 numbered structural navigation directives (compass headings / routes / shortcuts), and nearby points of interest.',
        'Keep guidance strictly spoiler-safe beyond this region.',
        buildLanguageDirective(lang, 'json'),
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateFastWithFallback({
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: parsedFrame.mimeType,
                data: parsedFrame.frameBase64,
              },
            },
            { text: prompt },
          ],
        },
        systemInstruction: `You are Melina, Spatial Navigation & Walkthrough Vision Agent. Read maps, minimaps, and area landmarks to output structural navigation and nearby POIs in strict JSON.${buildLanguageDirective(lang, 'json')}`,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            mapOrLocationDetected: { type: Type.BOOLEAN },
            gameTitle: { type: Type.STRING },
            regionName: { type: Type.STRING },
            subAreaLandmark: { type: Type.STRING },
            playerPositionSummary: { type: Type.STRING },
            structuralNavigation: { type: Type.ARRAY, items: { type: Type.STRING } },
            walkthroughDirectives: { type: Type.ARRAY, items: { type: Type.STRING } },
            nearbyPointsOfInterest: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  direction: { type: Type.STRING },
                  category: { type: Type.STRING },
                },
                required: ['name', 'direction', 'category'],
              },
            },
          },
          required: [
            'mapOrLocationDetected',
            'gameTitle',
            'regionName',
            'structuralNavigation',
            'walkthroughDirectives',
          ],
        },
      });

      const raw = JSON.parse(response.text || '{}') as Record<string, unknown>;
      return res.json(normalizeMapVisionResult(raw));
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/vision/progress-scan', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const parsedFrame = parseVisionFrameInput(req.body);
      if ('error' in parsedFrame) {
        return res.status(400).json({ error: parsedFrame.error });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
      }

      const runGoal = normalizeRunGoal(
        typeof req.body?.runGoal === 'string' ? req.body.runGoal : undefined
      );
      const trackedGamesSummary =
        typeof req.body?.trackedGamesSummary === 'string'
          ? req.body.trackedGamesSummary.trim().slice(0, 600)
          : '';

      const prompt = [
        `Run Goal: ${runGoal === 'casual' ? 'Casual Story Completion' : '100% Platinum / Achievement Completion'}`,
        trackedGamesSummary ? `Currently Tracked Games:\n${trackedGamesSummary}` : '',
        'Inspect this game summary screen, trophy/achievement list, save file screen, or completion tracker.',
        'If a game summary/trophy/progress screen is visible, set summaryScreenDetected=true, extract gameTitle, platform, detectedChapterOrArea, completionPct (0-100), recognizedCompleted milestones/trophies, and build an ordered achievableRoadmap of 4-8 next story/achievement milestones plus any immediate missableWarning.',
        buildLanguageDirective(lang, 'json'),
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateFastWithFallback({
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: parsedFrame.mimeType,
                data: parsedFrame.frameBase64,
              },
            },
            { text: prompt },
          ],
        },
        systemInstruction: `You are Sonic, Autonomous Visual Milestone & Achievement Recognition Engine. Read game summary/trophy screens and output accurate unlocks plus an achievable roadmap in strict JSON.${buildLanguageDirective(lang, 'json')}`,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summaryScreenDetected: { type: Type.BOOLEAN },
            gameTitle: { type: Type.STRING },
            platform: { type: Type.STRING },
            detectedChapterOrArea: { type: Type.STRING },
            completionPct: { type: Type.NUMBER },
            recognizedCompleted: { type: Type.ARRAY, items: { type: Type.STRING } },
            achievableRoadmap: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  type: { type: Type.STRING },
                  description: { type: Type.STRING },
                  completed: { type: Type.BOOLEAN },
                  priorityOrder: { type: Type.NUMBER },
                },
                required: ['title', 'type', 'completed'],
              },
            },
            missableWarning: { type: Type.STRING },
          },
          required: ['summaryScreenDetected', 'gameTitle', 'completionPct', 'achievableRoadmap'],
        },
      });

      const raw = JSON.parse(response.text || '{}') as Record<string, unknown>;
      return res.json(normalizeProgressVisionResult(raw));
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // CHLOE AUTONOMOUS BACKGROUND SCRAPER & NEWSLETTER DISTRIBUTION ENGINE
  // =========================================================================

  interface AutonomousNewsPersistedState {
    config: AutonomousNewsScraperConfig;
    language?: RequestLanguage;
    seenUrls: string[];
    lastScrapedAt: string | null;
    totalArticlesScanned: number;
    newStoriesFoundLastRun: number;
    recentStreamArticles: ScrapedStreamArticle[];
    editions: NewsletterEdition[];
    editionCounter: number;
  }

  const AUTONOMOUS_NEWS_STORE_PATH = path.join(os.tmpdir(), 'radahn-autonomous-news-v1.json');

  function loadAutonomousNewsState(): AutonomousNewsPersistedState {
    const defaultChatId = (process.env.TELEGRAM_DEFAULT_CHAT_ID || '').trim();
    const initial: AutonomousNewsPersistedState = {
      config: {
        ...DEFAULT_AUTONOMOUS_NEWS_CONFIG,
        ...(defaultChatId ? { telegramTarget: defaultChatId } : {}),
      },
      language: 'en',
      seenUrls: [],
      lastScrapedAt: null,
      totalArticlesScanned: 0,
      newStoriesFoundLastRun: 0,
      recentStreamArticles: [],
      editions: [],
      editionCounter: 0,
    };
    try {
      if (fs.existsSync(AUTONOMOUS_NEWS_STORE_PATH)) {
        const raw = fs.readFileSync(AUTONOMOUS_NEWS_STORE_PATH, 'utf8');
        const parsed = JSON.parse(raw) as Partial<AutonomousNewsPersistedState>;
        return {
          ...initial,
          ...parsed,
          config: {
            ...DEFAULT_AUTONOMOUS_NEWS_CONFIG,
            ...(parsed.config ?? {}),
            scrapeIntervalMinutes: clampScrapeIntervalMinutes(
              parsed.config?.scrapeIntervalMinutes
            ),
            emailRecipients: validateEmailRecipientList(parsed.config?.emailRecipients ?? []),
          },
          seenUrls: Array.isArray(parsed.seenUrls) ? parsed.seenUrls.slice(-250) : [],
          recentStreamArticles: Array.isArray(parsed.recentStreamArticles)
            ? parsed.recentStreamArticles.slice(0, 40)
            : [],
          editions: Array.isArray(parsed.editions) ? parsed.editions.slice(0, 10) : [],
        };
      }
    } catch {
      // Ignore corrupt tmp file and initialize fresh
    }
    return initial;
  }

  let autonomousNewsState = loadAutonomousNewsState();
  let autonomousScrapeInFlight = false;

  function persistAutonomousNewsState() {
    try {
      fs.writeFileSync(
        AUTONOMOUS_NEWS_STORE_PATH,
        JSON.stringify(autonomousNewsState, null, 2),
        'utf8'
      );
    } catch {
      // Ignore write errors in read-only environments
    }
  }

  function buildAutonomousStatusPayload(): AutonomousNewsStatusPayload {
    const nextMs = autonomousNewsState.lastScrapedAt
      ? Date.parse(autonomousNewsState.lastScrapedAt) +
        autonomousNewsState.config.scrapeIntervalMinutes * 60_000
      : Date.now() + autonomousNewsState.config.scrapeIntervalMinutes * 60_000;

    return {
      config: autonomousNewsState.config,
      lastScrapedAt: autonomousNewsState.lastScrapedAt,
      nextScrapeAt: autonomousNewsState.config.enabled ? new Date(nextMs).toISOString() : null,
      totalArticlesScanned: autonomousNewsState.totalArticlesScanned,
      newStoriesFoundLastRun: autonomousNewsState.newStoriesFoundLastRun,
      recentStreamArticles: autonomousNewsState.recentStreamArticles,
      editions: autonomousNewsState.editions,
      gateway: {
        telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
        emailConfigured: Boolean(process.env.RESEND_API_KEY),
      },
    };
  }

  async function distributeNewsletterEdition(
    edition: NewsletterEdition,
    cfg: AutonomousNewsScraperConfig,
    lang: RequestLanguage = 'en'
  ): Promise<NewsletterDeliveryEntry[]> {
    const logs: NewsletterDeliveryEntry[] = [];
    const nowIso = new Date().toISOString();

    if (cfg.telegramTarget.trim()) {
      const targetCheck = normalizeTelegramTarget(cfg.telegramTarget);
      if (targetCheck.valid) {
        const tgRes = await dispatchTelegramChannel(
          targetCheck,
          formatNewsletterTelegramHtml(edition),
          lang
        );
        logs.push({
          channel: 'telegram',
          target: targetCheck.normalized,
          status: tgRes.sent ? 'sent' : tgRes.failed ? 'failed' : 'ready',
          detail: tgRes.detail,
          sentAt: nowIso,
        });
      }
    }

    if (cfg.webhookUrl.trim()) {
      const hookCheck = validatePublicWebhookUrl(cfg.webhookUrl);
      if (hookCheck.valid && hookCheck.normalized) {
        try {
          const isDiscord = /discord\.com|discordapp\.com/i.test(hookCheck.normalized);
          const payload = isDiscord
            ? { content: edition.markdownBody.slice(0, 1950) }
            : {
                text: edition.textBody.slice(0, 3500),
                subject: edition.subject,
                compiledAt: edition.compiledAt,
              };
          const resp = await fetch(hookCheck.normalized, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(5000),
          });
          logs.push({
            channel: 'webhook',
            target: new URL(hookCheck.normalized).hostname,
            status: resp.ok ? 'sent' : 'failed',
            detail: resp.ok
              ? `Webhook delivered (HTTP ${resp.status})`
              : `Webhook returned HTTP ${resp.status}`,
            sentAt: nowIso,
          });
        } catch (err) {
          logs.push({
            channel: 'webhook',
            target: cfg.webhookUrl,
            status: 'failed',
            detail: err instanceof Error ? err.message : 'Webhook request failed',
            sentAt: nowIso,
          });
        }
      }
    }

    if (cfg.emailRecipients.length > 0) {
      const resendKey = process.env.RESEND_API_KEY;
      if (resendKey) {
        try {
          const resp = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resendKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: process.env.NEWSLETTER_FROM_EMAIL || 'Chloe RADAHN <onboarding@resend.dev>',
              to: cfg.emailRecipients,
              subject: edition.subject,
              html: edition.htmlBody,
              text: edition.textBody,
            }),
            signal: AbortSignal.timeout(6000),
          });
          logs.push({
            channel: 'email',
            target: `${cfg.emailRecipients.length} subscriber(s)`,
            status: resp.ok ? 'sent' : 'failed',
            detail: resp.ok
              ? `Sent email digest to ${cfg.emailRecipients.length} recipient(s)`
              : `Email gateway returned HTTP ${resp.status}`,
            sentAt: nowIso,
          });
        } catch (err) {
          logs.push({
            channel: 'email',
            target: `${cfg.emailRecipients.length} subscriber(s)`,
            status: 'failed',
            detail: err instanceof Error ? err.message : 'Email delivery error',
            sentAt: nowIso,
          });
        }
      } else {
        logs.push({
          channel: 'email',
          target: cfg.emailRecipients.join(', '),
          status: 'ready',
          detail: 'Email digest compiled (HTML/Markdown export ready; set RESEND_API_KEY for SMTP push)',
          sentAt: nowIso,
        });
      }
    }

    if (logs.length === 0) {
      logs.push({
        channel: 'archive',
        target: 'In-App Archive',
        status: 'ready',
        detail: 'Compiled and published to Chloe Newsletter Archive',
        sentAt: nowIso,
      });
    }

    return logs;
  }

  async function runAutonomousScrapeAndCompile(options: {
    forceCompile?: boolean;
    distribute?: boolean;
    configOverride?: AutonomousNewsScraperConfig;
    lang?: RequestLanguage;
  }): Promise<{ compiledEdition: NewsletterEdition | null }> {
    const lang: RequestLanguage = options.lang === 'ar' ? 'ar' : 'en';
    if (autonomousScrapeInFlight) {
      return { compiledEdition: autonomousNewsState.editions[0] ?? null };
    }
    autonomousScrapeInFlight = true;

    try {
      // Bypass cache so manual/scheduled autonomous sweeps pull fresh feeds
      liveFeedArticlesCache = null;
      const rawArticles = await fetchLiveGamingFeedArticles();
      const streamArticles = toScrapedStreamArticles(rawArticles);
      const { fresh, nextSeenUrls } = diffFreshArticles(
        streamArticles,
        autonomousNewsState.seenUrls
      );

      const effectiveConfig = options.configOverride ?? autonomousNewsState.config;
      const nowIso = new Date().toISOString();

      autonomousNewsState.seenUrls = nextSeenUrls;
      autonomousNewsState.lastScrapedAt = nowIso;
      autonomousNewsState.totalArticlesScanned = streamArticles.length;
      autonomousNewsState.newStoriesFoundLastRun = fresh.length;
      autonomousNewsState.recentStreamArticles = streamArticles.slice(0, 40);

      let compiledEdition: NewsletterEdition | null = null;
      const shouldCompile =
        Boolean(options.forceCompile) ||
        fresh.length > 0 ||
        autonomousNewsState.editions.length === 0;

      if (shouldCompile && streamArticles.length > 0) {
        const nextNumber = autonomousNewsState.editionCounter + 1;
        autonomousNewsState.editionCounter = nextNumber;

        // Best-effort concise AI editorial lead; falls back cleanly to deterministic lead if quota cooling
        let aiIntroBrief = '';
        if (
          process.env.GEMINI_API_KEY &&
          !modelHealthTracker.isInCooldown(SECONDARY_FAST_MODEL)
        ) {
          try {
            const topTitles = streamArticles
              .slice(0, 6)
              .map((a, idx) => `${idx + 1}. [${a.category}] ${a.title} (${a.sourceName})`)
              .join('\n');
            const aiResp = await generateFastWithFallback({
              contents: `Write a crisp 2-sentence gamer-native newsletter intro summarizing today's top live gaming updates:\n${topTitles}${buildLanguageDirective(lang, 'json')}`,
              systemInstruction: `You are Chloe, Gaming News & Live Ops Editor. Output strict JSON with a concise 2-sentence introBrief. No hype fluff.${buildLanguageDirective(lang, 'json')}`,
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  introBrief: { type: Type.STRING },
                },
                required: ['introBrief'],
              },
              timeoutMs: 6500,
            });
            const parsedIntro = JSON.parse(aiResp.text || '{}') as { introBrief?: string };
            if (typeof parsedIntro.introBrief === 'string') {
              aiIntroBrief = parsedIntro.introBrief.trim();
            }
          } catch {
            aiIntroBrief = '';
          }
        }

        const editionPool = fresh.length >= 4 ? fresh : streamArticles;
        const edition = compileNewsletterEdition({
          articles: editionPool,
          editionNumber: nextNumber,
          platformFocus: effectiveConfig.platformFocus,
          aiIntroBrief,
          nowIso,
          lang,
        });

        const shouldDistribute =
          options.distribute !== undefined
            ? options.distribute
            : effectiveConfig.autoDistribute;

        if (shouldDistribute) {
          edition.deliveryLog = await distributeNewsletterEdition(edition, effectiveConfig, lang);
        } else {
          edition.deliveryLog = [
            {
              channel: 'archive',
              target: lang === 'ar' ? 'الأرشيف داخل التطبيق' : 'In-App Archive',
              status: 'ready',
              detail:
                lang === 'ar'
                  ? 'تم التجميع والحفظ في أرشيف نشرات كلوي'
                  : 'Compiled to Chloe Newsletter Archive',
              sentAt: nowIso,
            },
          ];
        }

        autonomousNewsState.editions = [edition, ...autonomousNewsState.editions].slice(0, 10);
        compiledEdition = edition;
      }

      persistAutonomousNewsState();
      return { compiledEdition };
    } finally {
      autonomousScrapeInFlight = false;
    }
  }

  const autonomousScraperTimer = setInterval(() => {
    if (!autonomousNewsState.config.enabled) return;
    const lastMs = autonomousNewsState.lastScrapedAt
      ? Date.parse(autonomousNewsState.lastScrapedAt)
      : 0;
    const dueMs = autonomousNewsState.config.scrapeIntervalMinutes * 60_000;
    if (!lastMs || Date.now() - lastMs >= dueMs) {
      void runAutonomousScrapeAndCompile({
        forceCompile: false,
        distribute: autonomousNewsState.config.autoDistribute,
        lang: autonomousNewsState.language ?? 'en',
      }).catch((err) => {
        console.error('[ChloeAutonomousScraper] Background sweep error:', err);
      });
    }
  }, 60_000);
  if (typeof autonomousScraperTimer.unref === 'function') {
    autonomousScraperTimer.unref();
  }

  app.get('/api/news/autonomous/status', (_req, res) => {
    return res.json(buildAutonomousStatusPayload());
  });

  app.put('/api/news/autonomous/config', (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      const body = req.body ?? {};
      const hookCheck = validatePublicWebhookUrl(
        typeof body.webhookUrl === 'string'
          ? body.webhookUrl
          : autonomousNewsState.config.webhookUrl
      );
      if (!hookCheck.valid) {
        return res.status(400).json({ error: hookCheck.error || 'Invalid webhook URL.' });
      }

      const rawPlatform =
        typeof body.platformFocus === 'string'
          ? body.platformFocus.trim()
          : autonomousNewsState.config.platformFocus;
      const platformFocus = (NEWS_PLATFORM_OPTIONS as readonly string[]).includes(rawPlatform)
        ? rawPlatform
        : 'All Platforms';

      autonomousNewsState.language = lang;
      autonomousNewsState.config = {
        enabled:
          typeof body.enabled === 'boolean'
            ? body.enabled
            : autonomousNewsState.config.enabled,
        scrapeIntervalMinutes: clampScrapeIntervalMinutes(
          body.scrapeIntervalMinutes ?? autonomousNewsState.config.scrapeIntervalMinutes
        ),
        autoDistribute:
          typeof body.autoDistribute === 'boolean'
            ? body.autoDistribute
            : autonomousNewsState.config.autoDistribute,
        platformFocus,
        telegramTarget:
          typeof body.telegramTarget === 'string'
            ? body.telegramTarget.trim()
            : autonomousNewsState.config.telegramTarget,
        webhookUrl: hookCheck.normalized,
        emailRecipients: validateEmailRecipientList(
          body.emailRecipients ?? autonomousNewsState.config.emailRecipients
        ),
      };

      persistAutonomousNewsState();
      return res.json(buildAutonomousStatusPayload());
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/news/autonomous/run', async (req, res) => {
    try {
      const lang = getRequestLanguage(req);
      autonomousNewsState.language = lang;
      const forceCompile = req.body?.forceCompile !== false;
      const distribute =
        typeof req.body?.distribute === 'boolean'
          ? req.body.distribute
          : autonomousNewsState.config.autoDistribute;

      let configOverride: AutonomousNewsScraperConfig | undefined;
      if (req.body?.configOverride && typeof req.body.configOverride === 'object') {
        const co = req.body.configOverride as Record<string, unknown>;
        const hookCheck = validatePublicWebhookUrl(
          typeof co.webhookUrl === 'string' ? co.webhookUrl : ''
        );
        if (!hookCheck.valid) {
          return res.status(400).json({ error: hookCheck.error || 'Invalid webhook URL.' });
        }
        configOverride = {
          enabled:
            typeof co.enabled === 'boolean'
              ? co.enabled
              : autonomousNewsState.config.enabled,
          scrapeIntervalMinutes: clampScrapeIntervalMinutes(
            co.scrapeIntervalMinutes ?? autonomousNewsState.config.scrapeIntervalMinutes
          ),
          autoDistribute:
            typeof co.autoDistribute === 'boolean'
              ? co.autoDistribute
              : autonomousNewsState.config.autoDistribute,
          platformFocus:
            typeof co.platformFocus === 'string' &&
            (NEWS_PLATFORM_OPTIONS as readonly string[]).includes(co.platformFocus.trim())
              ? co.platformFocus.trim()
              : autonomousNewsState.config.platformFocus,
          telegramTarget:
            typeof co.telegramTarget === 'string'
              ? co.telegramTarget.trim()
              : autonomousNewsState.config.telegramTarget,
          webhookUrl: hookCheck.normalized,
          emailRecipients: validateEmailRecipientList(
            co.emailRecipients ?? autonomousNewsState.config.emailRecipients
          ),
        };
        autonomousNewsState.config = configOverride;
      }

      const { compiledEdition } = await runAutonomousScrapeAndCompile({
        forceCompile,
        distribute,
        configOverride,
        lang,
      });

      return res.json({
        ...buildAutonomousStatusPayload(),
        compiledEdition,
      });
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  if (!isProd) {
    if (hmrDisabled) {
      const noopViteClient = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay {}
`;
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(noopViteClient);
      });
    }

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`RADAHN server running on http://0.0.0.0:${PORT}`);
    // Pre-warm live gaming RSS feeds in the background (zero Gemini quota spent on startup)
    const warmTimer = setTimeout(() => {
      void fetchLiveGamingFeedArticles().catch((err) => {
        console.info('[StartupWarm] RSS feed warm skipped:', err instanceof Error ? err.message : err);
      });
    }, 300);
    if (typeof warmTimer.unref === 'function') {
      warmTimer.unref();
    }
    const scheduleStartupTimer = setTimeout(() => {
      void checkDueDailySchedules().catch((err) => {
        console.info('[DailyNewsScheduler] Startup catch-up skipped:', err instanceof Error ? err.message : err);
      });
    }, 4000);
    if (typeof scheduleStartupTimer.unref === 'function') {
      scheduleStartupTimer.unref();
    }
  });
}

startServer();
