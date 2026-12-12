import type {
  BossVisionAnalysis,
  ChatVisionDiagnostic,
  MapVisionNavigation,
  MilestoneItem,
  ProgressVisionScan,
  RoadmapMilestoneCandidate,
  TrackedGame,
  VisionFeedSource,
} from '../types/gaming';

export const DEFAULT_VISION_INTERVAL_MS = 6_000;
export const DEFAULT_FRAME_DIFF_THRESHOLD = 0.045;

export function computeFrameLumaSignature(
  rgbaBytes: Uint8ClampedArray | number[],
  width: number,
  height: number,
  gridSize = 8
): number[] {
  if (!rgbaBytes.length || width <= 0 || height <= 0 || gridSize <= 0) {
    return [];
  }
  const bins = new Array<number>(gridSize * gridSize).fill(0);
  const counts = new Array<number>(gridSize * gridSize).fill(0);

  const stepX = Math.max(1, Math.floor(width / (gridSize * 4)));
  const stepY = Math.max(1, Math.floor(height / (gridSize * 4)));

  for (let y = 0; y < height; y += stepY) {
    const gy = Math.min(gridSize - 1, Math.floor((y / height) * gridSize));
    for (let x = 0; x < width; x += stepX) {
      const gx = Math.min(gridSize - 1, Math.floor((x / width) * gridSize));
      const idx = (y * width + x) * 4;
      if (idx + 2 >= rgbaBytes.length) continue;
      const r = rgbaBytes[idx];
      const g = rgbaBytes[idx + 1];
      const b = rgbaBytes[idx + 2];
      const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const cell = gy * gridSize + gx;
      bins[cell] += luma;
      counts[cell] += 1;
    }
  }

  return bins.map((sum, idx) => (counts[idx] > 0 ? sum / counts[idx] : 0));
}

export function computeFrameDelta(
  prevSig: readonly number[],
  nextSig: readonly number[]
): number {
  if (!prevSig.length || prevSig.length !== nextSig.length) {
    return 1;
  }
  let totalDiff = 0;
  for (let i = 0; i < prevSig.length; i += 1) {
    totalDiff += Math.abs(prevSig[i] - nextSig[i]);
  }
  return totalDiff / prevSig.length;
}

export function shouldTriggerAutonomousScan(params: {
  nowMs: number;
  lastScanMs: number;
  minIntervalMs: number;
  frameDelta: number;
  diffThreshold?: number;
  force?: boolean;
}): boolean {
  if (params.force) return true;
  if (params.lastScanMs <= 0) return true;
  if (params.nowMs - params.lastScanMs < params.minIntervalMs) return false;
  const threshold = params.diffThreshold ?? DEFAULT_FRAME_DIFF_THRESHOLD;
  return params.frameDelta >= threshold;
}

export function buildBossTelemetryKey(
  bossName: string,
  gameTitle: string,
  detectedPhase: string
): string {
  return `${bossName.trim().toLowerCase()}|${gameTitle.trim().toLowerCase()}|${detectedPhase
    .trim()
    .toLowerCase()}`;
}

export function buildLocationTelemetryKey(regionName: string, subAreaLandmark: string): string {
  return `${regionName.trim().toLowerCase()}|${subAreaLandmark.trim().toLowerCase()}`;
}

function cleanStringList(input: unknown, maxItems = 8): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeChatVisionResult(
  raw: Record<string, unknown>,
  sourceType: VisionFeedSource,
  nowIso = new Date().toISOString()
): ChatVisionDiagnostic {
  return {
    isGamingContext: Boolean(raw.isGamingContext),
    detectedGame: typeof raw.detectedGame === 'string' ? raw.detectedGame.trim() : '',
    diagnosticCategory:
      typeof raw.diagnosticCategory === 'string' && raw.diagnosticCategory.trim()
        ? raw.diagnosticCategory.trim()
        : 'Combat & HUD',
    hasNewFinding: Boolean(raw.hasNewFinding),
    headline: typeof raw.headline === 'string' ? raw.headline.trim() : '',
    feedback: typeof raw.feedback === 'string' ? raw.feedback.trim() : '',
    sourceType,
    scannedAt: nowIso,
  };
}

export function normalizeBossVisionResult(
  raw: Record<string, unknown>,
  nowIso = new Date().toISOString()
): BossVisionAnalysis {
  const threatRaw = typeof raw.threatLevel === 'string' ? raw.threatLevel.trim() : '';
  const threatLevel: BossVisionAnalysis['threatLevel'] =
    threatRaw === 'Standard' ||
    threatRaw === 'Hard' ||
    threatRaw === 'Extreme' ||
    threatRaw === 'Nightmare'
      ? threatRaw
      : 'Hard';

  const rawCounters = Array.isArray(raw.keyMoveCounters) ? raw.keyMoveCounters : [];
  const keyMoveCounters = rawCounters
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const obj = entry as Record<string, unknown>;
      const attackName = typeof obj.attackName === 'string' ? obj.attackName.trim() : '';
      const telegraph = typeof obj.telegraph === 'string' ? obj.telegraph.trim() : '';
      const counter = typeof obj.counter === 'string' ? obj.counter.trim() : '';
      if (!attackName || !counter) return null;
      return { attackName, telegraph, counter };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null)
    .slice(0, 5);

  return {
    bossDetected: Boolean(raw.bossDetected),
    bossName: typeof raw.bossName === 'string' ? raw.bossName.trim() : '',
    gameTitle: typeof raw.gameTitle === 'string' ? raw.gameTitle.trim() : '',
    detectedPhase:
      typeof raw.detectedPhase === 'string' && raw.detectedPhase.trim()
        ? raw.detectedPhase.trim()
        : 'Phase 1',
    threatLevel,
    weaknesses: cleanStringList(raw.weaknesses, 6),
    resistances: cleanStringList(raw.resistances, 5),
    immediateCounterStrategy:
      typeof raw.immediateCounterStrategy === 'string'
        ? raw.immediateCounterStrategy.trim()
        : '',
    keyMoveCounters,
    recommendedPrep:
      typeof raw.recommendedPrep === 'string' ? raw.recommendedPrep.trim() : '',
    scannedAt: nowIso,
  };
}

export function normalizeMapVisionResult(
  raw: Record<string, unknown>,
  nowIso = new Date().toISOString()
): MapVisionNavigation {
  const rawPois = Array.isArray(raw.nearbyPointsOfInterest) ? raw.nearbyPointsOfInterest : [];
  const validCategories = new Set(['Objective', 'Secret', 'Shortcut', 'Hazard', 'Rest Point']);
  const nearbyPointsOfInterest = rawPois
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const obj = entry as Record<string, unknown>;
      const name = typeof obj.name === 'string' ? obj.name.trim() : '';
      const direction = typeof obj.direction === 'string' ? obj.direction.trim() : '';
      const rawCat = typeof obj.category === 'string' ? obj.category.trim() : 'Objective';
      const category = (validCategories.has(rawCat)
        ? rawCat
        : 'Objective') as MapVisionNavigation['nearbyPointsOfInterest'][number]['category'];
      if (!name) return null;
      return { name, direction, category };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null)
    .slice(0, 6);

  return {
    mapOrLocationDetected: Boolean(raw.mapOrLocationDetected),
    gameTitle: typeof raw.gameTitle === 'string' ? raw.gameTitle.trim() : '',
    regionName: typeof raw.regionName === 'string' ? raw.regionName.trim() : '',
    subAreaLandmark:
      typeof raw.subAreaLandmark === 'string' ? raw.subAreaLandmark.trim() : '',
    playerPositionSummary:
      typeof raw.playerPositionSummary === 'string'
        ? raw.playerPositionSummary.trim()
        : '',
    structuralNavigation: cleanStringList(raw.structuralNavigation, 6),
    walkthroughDirectives: cleanStringList(raw.walkthroughDirectives, 6),
    nearbyPointsOfInterest,
    scannedAt: nowIso,
  };
}

export function normalizeProgressVisionResult(
  raw: Record<string, unknown>,
  nowIso = new Date().toISOString()
): ProgressVisionScan {
  const pctRaw = typeof raw.completionPct === 'number' ? raw.completionPct : 0;
  const completionPct = Math.max(0, Math.min(100, Math.round(pctRaw)));

  const rawRoadmap = Array.isArray(raw.achievableRoadmap) ? raw.achievableRoadmap : [];
  const seenTitles = new Set<string>();
  const achievableRoadmap: RoadmapMilestoneCandidate[] = [];

  rawRoadmap.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    if (!title) return;
    const key = title.toLowerCase();
    if (seenTitles.has(key)) return;
    seenTitles.add(key);

    achievableRoadmap.push({
      title,
      type: obj.type === 'story' ? 'story' : 'achievement',
      description: typeof obj.description === 'string' ? obj.description.trim() : '',
      completed: Boolean(obj.completed),
      priorityOrder:
        typeof obj.priorityOrder === 'number' && Number.isFinite(obj.priorityOrder)
          ? obj.priorityOrder
          : idx + 1,
    });
  });

  achievableRoadmap.sort((a, b) => a.priorityOrder - b.priorityOrder);

  return {
    summaryScreenDetected: Boolean(raw.summaryScreenDetected),
    gameTitle: typeof raw.gameTitle === 'string' ? raw.gameTitle.trim() : '',
    platform:
      typeof raw.platform === 'string' && raw.platform.trim() ? raw.platform.trim() : 'Multiplatform',
    detectedChapterOrArea:
      typeof raw.detectedChapterOrArea === 'string' ? raw.detectedChapterOrArea.trim() : '',
    completionPct,
    recognizedCompleted: cleanStringList(raw.recognizedCompleted, 12),
    achievableRoadmap: achievableRoadmap.slice(0, 12),
    missableWarning:
      typeof raw.missableWarning === 'string' && raw.missableWarning.trim()
        ? raw.missableWarning.trim()
        : undefined,
    scannedAt: nowIso,
  };
}

export function mergeVisualRoadmapIntoTrackedGames(
  games: TrackedGame[],
  scan: ProgressVisionScan,
  nowIso = new Date().toISOString()
): {
  nextGames: TrackedGame[];
  targetGameId: string | null;
  addedCount: number;
  completedCount: number;
} {
  if (!scan.summaryScreenDetected || !scan.gameTitle.trim()) {
    return { nextGames: games, targetGameId: null, addedCount: 0, completedCount: 0 };
  }

  const normalizedGameKey = scan.gameTitle.trim().toLowerCase();
  const completedTitleSet = new Set(
    [
      ...scan.recognizedCompleted,
      ...scan.achievableRoadmap.filter((r) => r.completed).map((r) => r.title),
    ].map((t) => t.trim().toLowerCase())
  );

  const existingIdx = games.findIndex(
    (g) => g.title.trim().toLowerCase() === normalizedGameKey
  );

  if (existingIdx === -1) {
    const newId = `vision-game-${Date.now()}`;
    const newItems: MilestoneItem[] = [];
    const seen = new Set<string>();

    for (const candidate of scan.achievableRoadmap) {
      const key = candidate.title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      newItems.push({
        id: `${newId}-item-${newItems.length + 1}`,
        title: candidate.title,
        type: candidate.type,
        completed: candidate.completed || completedTitleSet.has(key),
        description: candidate.description || undefined,
      });
    }

    for (const completedTitle of scan.recognizedCompleted) {
      const key = completedTitle.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      newItems.push({
        id: `${newId}-item-${newItems.length + 1}`,
        title: completedTitle,
        type: 'achievement',
        completed: true,
        description: 'Detected as unlocked on summary screen',
      });
    }

    const createdGame: TrackedGame = {
      id: newId,
      title: scan.gameTitle.trim(),
      platform: scan.platform || 'Multiplatform',
      genre: 'Tracked via Visual Scan',
      hoursPlayed: 0,
      items: newItems,
      lastUpdated: nowIso,
    };

    return {
      nextGames: [createdGame, ...games],
      targetGameId: newId,
      addedCount: newItems.length,
      completedCount: newItems.filter((i) => i.completed).length,
    };
  }

  const target = games[existingIdx];
  let addedCount = 0;
  let completedCount = 0;

  const updatedItems: MilestoneItem[] = target.items.map((item) => {
    const key = item.title.trim().toLowerCase();
    if (!item.completed && completedTitleSet.has(key)) {
      completedCount += 1;
      return { ...item, completed: true };
    }
    return item;
  });

  const existingTitles = new Set(updatedItems.map((it) => it.title.trim().toLowerCase()));

  for (const candidate of scan.achievableRoadmap) {
    const key = candidate.title.trim().toLowerCase();
    if (existingTitles.has(key)) continue;
    existingTitles.add(key);
    const isDone = candidate.completed || completedTitleSet.has(key);
    if (isDone) completedCount += 1;
    addedCount += 1;
    updatedItems.push({
      id: `${target.id}-scan-${updatedItems.length + 1}-${Date.now()}`,
      title: candidate.title,
      type: candidate.type,
      completed: isDone,
      description: candidate.description || undefined,
    });
  }

  for (const completedTitle of scan.recognizedCompleted) {
    const key = completedTitle.trim().toLowerCase();
    if (existingTitles.has(key)) continue;
    existingTitles.add(key);
    addedCount += 1;
    completedCount += 1;
    updatedItems.push({
      id: `${target.id}-scan-${updatedItems.length + 1}-${Date.now()}`,
      title: completedTitle,
      type: 'achievement',
      completed: true,
      description: 'Detected as unlocked on summary screen',
    });
  }

  const nextGames = games.map((g, i) =>
    i === existingIdx
      ? {
          ...g,
          items: updatedItems,
          lastUpdated: nowIso,
        }
      : g
  );

  return {
    nextGames,
    targetGameId: target.id,
    addedCount,
    completedCount,
  };
}

export function formatBossAnalysisMarkdown(analysis: BossVisionAnalysis): string {
  const lines: string[] = [];
  lines.push(
    `**Auto-Detected Encounter:** ${analysis.bossName}${
      analysis.gameTitle ? ` (${analysis.gameTitle})` : ''
    } · ${analysis.detectedPhase} · Threat: ${analysis.threatLevel}`
  );
  if (analysis.weaknesses.length > 0) {
    lines.push(`**Exploitable Weaknesses:** ${analysis.weaknesses.join(', ')}`);
  }
  if (analysis.resistances.length > 0) {
    lines.push(`**Avoid / Resistances:** ${analysis.resistances.join(', ')}`);
  }
  if (analysis.immediateCounterStrategy) {
    lines.push(`**Instant Counter Strategy:** ${analysis.immediateCounterStrategy}`);
  }
  if (analysis.keyMoveCounters.length > 0) {
    lines.push('**Key Moves & Counters:**');
    for (const move of analysis.keyMoveCounters) {
      lines.push(
        `- **${move.attackName}:** *${move.telegraph || 'Visual cue'}* -> ${move.counter}`
      );
    }
  }
  if (analysis.recommendedPrep) {
    lines.push(`**#1 Rule to Survive:** ${analysis.recommendedPrep}`);
  }
  return lines.join('\n');
}

export function formatMapNavigationMarkdown(nav: MapVisionNavigation): string {
  const lines: string[] = [];
  lines.push(
    `**Location Locked:** ${nav.regionName}${
      nav.subAreaLandmark ? ` — ${nav.subAreaLandmark}` : ''
    }${nav.gameTitle ? ` (${nav.gameTitle})` : ''}`
  );
  if (nav.playerPositionSummary) {
    lines.push(`**Spatial Read:** ${nav.playerPositionSummary}`);
  }
  if (nav.structuralNavigation.length > 0) {
    lines.push('**Structural Navigation Directives:**');
    nav.structuralNavigation.forEach((step, idx) => {
      lines.push(`${idx + 1}. ${step}`);
    });
  }
  if (nav.walkthroughDirectives.length > 0) {
    lines.push('**Next Walkthrough Actions:**');
    nav.walkthroughDirectives.forEach((step) => {
      lines.push(`- ${step}`);
    });
  }
  return lines.join('\n');
}
