import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBossTelemetryKey,
  buildLocationTelemetryKey,
  computeFrameDelta,
  computeFrameLumaSignature,
  formatBossAnalysisMarkdown,
  formatMapNavigationMarkdown,
  mergeVisualRoadmapIntoTrackedGames,
  normalizeBossVisionResult,
  normalizeChatVisionResult,
  normalizeMapVisionResult,
  normalizeProgressVisionResult,
  shouldTriggerAutonomousScan,
} from './visionAgents';
import type { ProgressVisionScan, TrackedGame } from '../types/gaming';

function makeSolidFrame(r: number, g: number, b: number, width = 32, height = 32): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

test('frame luma signature and delta gating detect identical vs changed frames', () => {
  const dark = computeFrameLumaSignature(makeSolidFrame(20, 20, 20), 32, 32);
  const darkCopy = computeFrameLumaSignature(makeSolidFrame(21, 20, 20), 32, 32);
  const bright = computeFrameLumaSignature(makeSolidFrame(220, 220, 220), 32, 32);

  assert.equal(dark.length, 64);
  assert.ok(computeFrameDelta(dark, darkCopy) < 0.01);
  assert.ok(computeFrameDelta(dark, bright) > 0.7);

  assert.equal(
    shouldTriggerAutonomousScan({
      nowMs: 10_000,
      lastScanMs: 0,
      minIntervalMs: 6_000,
      frameDelta: 0,
    }),
    true
  );
  assert.equal(
    shouldTriggerAutonomousScan({
      nowMs: 12_000,
      lastScanMs: 10_000,
      minIntervalMs: 6_000,
      frameDelta: 0.9,
    }),
    false
  );
  assert.equal(
    shouldTriggerAutonomousScan({
      nowMs: 20_000,
      lastScanMs: 10_000,
      minIntervalMs: 6_000,
      frameDelta: 0.01,
    }),
    false
  );
  assert.equal(
    shouldTriggerAutonomousScan({
      nowMs: 20_000,
      lastScanMs: 10_000,
      minIntervalMs: 6_000,
      frameDelta: 0.12,
    }),
    true
  );
});

test('telemetry keys normalize whitespace and case', () => {
  assert.equal(
    buildBossTelemetryKey('  Malenia ', 'Elden Ring', ' Phase 2 '),
    'malenia|elden ring|phase 2'
  );
  assert.equal(
    buildLocationTelemetryKey('Stormveil Castle', 'Rampart Tower'),
    'stormveil castle|rampart tower'
  );
});

test('normalizers sanitize untrusted model JSON safely', () => {
  const chat = normalizeChatVisionResult(
    {
      isGamingContext: true,
      detectedGame: ' Elden Ring ',
      diagnosticCategory: '',
      hasNewFinding: true,
      headline: 'Heavy Load Equipped',
      feedback: 'Equip lighter armor to restore Medium Roll.',
    },
    'screen',
    '2026-11-22T00:00:00.000Z'
  );
  assert.equal(chat.detectedGame, 'Elden Ring');
  assert.equal(chat.diagnosticCategory, 'Combat & HUD');
  assert.equal(chat.sourceType, 'screen');

  const boss = normalizeBossVisionResult({
    bossDetected: true,
    bossName: 'Malenia',
    gameTitle: 'Elden Ring',
    detectedPhase: 'Phase 2',
    threatLevel: 'InvalidTier',
    weaknesses: ['Frostbite', 'Bleed', 'frostbite'],
    resistances: ['Scarlet Rot'],
    immediateCounterStrategy: 'Unlock camera and sprint back on Waterfowl jump.',
    keyMoveCounters: [
      { attackName: 'Waterfowl Dance', telegraph: 'Hovers mid-air', counter: 'Sprint back then roll in' },
      { attackName: '', telegraph: 'bad', counter: 'ignore' },
    ],
  });
  assert.equal(boss.threatLevel, 'Hard');
  assert.deepEqual(boss.weaknesses, ['Frostbite', 'Bleed']);
  assert.equal(boss.keyMoveCounters.length, 1);

  const md = formatBossAnalysisMarkdown(boss);
  assert.match(md, /Waterfowl Dance/);
  assert.match(md, /Frostbite, Bleed/);

  const mapNav = normalizeMapVisionResult({
    mapOrLocationDetected: true,
    gameTitle: 'Elden Ring',
    regionName: 'Liurnia',
    subAreaLandmark: 'Raya Lucaria Gate',
    playerPositionSummary: 'Facing sealed academy gate',
    structuralNavigation: ['Follow northern submerged road', 'Loot Glintstone Key behind dragon'],
    walkthroughDirectives: ['Avoid dragon breath while grabbing key'],
    nearbyPointsOfInterest: [
      { name: 'Meeting Place', direction: 'West', category: 'Secret' },
      { name: 'Grace', direction: 'South', category: 'UnknownCat' },
    ],
  });
  assert.equal(mapNav.nearbyPointsOfInterest[1].category, 'Objective');
  assert.match(formatMapNavigationMarkdown(mapNav), /Liurnia/);
});

test('mergeVisualRoadmapIntoTrackedGames creates new game and merges into existing without losing checks', () => {
  const existingGames: TrackedGame[] = [
    {
      id: 'g-1',
      title: 'Hollow Knight',
      platform: 'PC',
      genre: 'Metroidvania',
      hoursPlayed: 14,
      items: [
        { id: 'i-1', title: 'False Knight', type: 'story', completed: true },
        { id: 'i-2', title: 'Hornet Protector', type: 'achievement', completed: false },
      ],
      lastUpdated: '2026-11-20T00:00:00.000Z',
    },
  ];

  const scanUpdate: ProgressVisionScan = normalizeProgressVisionResult({
    summaryScreenDetected: true,
    gameTitle: 'Hollow Knight',
    platform: 'PC',
    detectedChapterOrArea: 'City of Tears',
    completionPct: 48,
    recognizedCompleted: ['Hornet Protector', 'Mantis Lords'],
    achievableRoadmap: [
      { title: 'Soul Master', type: 'story', description: 'Clear Soul Sanctum', completed: false, priorityOrder: 1 },
      { title: 'False Knight', type: 'story', description: 'Duplicate check', completed: false, priorityOrder: 2 },
    ],
  });

  const merged = mergeVisualRoadmapIntoTrackedGames(existingGames, scanUpdate, '2026-11-22T01:00:00.000Z');
  assert.equal(merged.nextGames.length, 1);
  assert.equal(merged.targetGameId, 'g-1');
  const updatedGame = merged.nextGames[0];
  assert.equal(updatedGame.items.find((i) => i.title === 'False Knight')?.completed, true);
  assert.equal(updatedGame.items.find((i) => i.title === 'Hornet Protector')?.completed, true);
  assert.equal(updatedGame.items.some((i) => i.title === 'Soul Master'), true);
  assert.equal(updatedGame.items.some((i) => i.title === 'Mantis Lords'), true);

  const brandNewScan: ProgressVisionScan = normalizeProgressVisionResult({
    summaryScreenDetected: true,
    gameTitle: 'Astro Bot',
    platform: 'PS5',
    completionPct: 22,
    recognizedCompleted: ['Gorilla Nebula Clear'],
    achievableRoadmap: [
      { title: 'Tentacle System', type: 'story', description: 'Rescue 30 bots', completed: false, priorityOrder: 1 },
    ],
  });

  const withNew = mergeVisualRoadmapIntoTrackedGames(merged.nextGames, brandNewScan);
  assert.equal(withNew.nextGames.length, 2);
  assert.equal(withNew.nextGames[0].title, 'Astro Bot');
  assert.equal(withNew.addedCount, 2);
  assert.equal(withNew.completedCount, 1);
});
