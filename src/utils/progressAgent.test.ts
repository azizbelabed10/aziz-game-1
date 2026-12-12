import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendProgressAgentTurn,
  clampCompletionPct,
  createDefaultProgressAgentState,
  extractProgressMetadataFromReply,
  formatProgressLines,
  needsInitialProgressScope,
  normalizeRunGoal,
  parseProgressInlineSegments,
} from './progressAgent.ts';

test('normalizeRunGoal, clampCompletionPct, and needsInitialProgressScope behave accurately', () => {
  assert.equal(normalizeRunGoal('casual'), 'casual');
  assert.equal(normalizeRunGoal('100%'), '100%');
  assert.equal(normalizeRunGoal('unknown'), '100%');

  assert.equal(clampCompletionPct(142), 100);
  assert.equal(clampCompletionPct(-8), 0);
  assert.equal(clampCompletionPct(42.6), 43);

  const fresh = createDefaultProgressAgentState();
  assert.equal(needsInitialProgressScope(fresh, 'help'), true);
  assert.equal(needsInitialProgressScope(fresh, 'I beat Margit in Elden Ring'), false);
  assert.equal(
    needsInitialProgressScope(createDefaultProgressAgentState({ gameTitle: 'Elden Ring' }), 'help'),
    false
  );
});

test('appendProgressAgentTurn updates chapter, completion pct, deduplicates milestones and missable alerts', () => {
  const initial = createDefaultProgressAgentState({
    completedMilestones: ['Chapter 2 Clear'],
  });

  const userMsg = {
    id: 'u1',
    role: 'user' as const,
    content: 'I finished Chapter 3 and beat the arena boss',
    timestamp: '2026-11-18T06:10:00.000Z',
  };
  const agentMsg = {
    id: 'a1',
    role: 'agent' as const,
    content: '**Current Status:** Chapter 4 — ~38% Complete',
    missableAlert: 'Talk to the merchant 3 times before entering Grand Hall to unlock [Generous Soul].',
    completionEstimate: 38,
    newlyCompleted: ['Chapter 3 Clear', 'Arena Boss Defeated'],
    timestamp: '2026-11-18T06:10:02.000Z',
  };

  const next = appendProgressAgentTurn(initial, userMsg, agentMsg, {
    detectedGame: 'Stellar Blade',
    updatedChapter: 'Chapter 4: Wasteland',
    completionEstimatePct: 38,
    newlyCompleted: ['chapter 2 clear', 'Chapter 3 Clear', 'Arena Boss Defeated'],
    missableAlert: 'Talk to the merchant 3 times before entering Grand Hall to unlock [Generous Soul].',
  });

  assert.equal(next.gameTitle, 'Stellar Blade');
  assert.equal(next.currentChapter, 'Chapter 4: Wasteland');
  assert.equal(next.completionEstimatePct, 38);
  assert.deepEqual(next.completedMilestones, [
    'Chapter 2 Clear',
    'Chapter 3 Clear',
    'Arena Boss Defeated',
  ]);
  assert.equal(next.activeMissableAlerts.length, 1);
  assert.equal(next.messages.length, 3);
});

test('extractProgressMetadataFromReply parses chapter, pct, milestones, and missable alerts cleanly', () => {
  const reply = `**Current Status:** Asphodel Chamber 24 — ~55% Complete
**Newly Completed:**
- Tartarus Cleared
- Meg Boss Defeated
**Missable Alert (Current Area):** Gift Nectar to Eurydice before leaving Asphodel.
**Next Optimal Route:**
1. Defeat Bone Hydra`;

  const extracted = extractProgressMetadataFromReply(reply, 20);
  assert.equal(extracted.updatedChapter, 'Asphodel Chamber 24');
  assert.equal(extracted.completionEstimatePct, 55);
  assert.deepEqual(extracted.newlyCompleted, ['Tartarus Cleared', 'Meg Boss Defeated']);
  assert.equal(extracted.missableAlert, 'Gift Nectar to Eurydice before leaving Asphodel.');

  const multiLineReply = `**Current Status:** Stormveil Castle — ~15% Complete
**Newly Completed:**
*   **[Great Enemy]** (Margit Defeated)
**Missable Alert (Current Area):**
*   Find Rogier in the chapel before defeating Godrick.
**Next Optimal Route:**
1. Enter the castle courtyard`;

  const multiExtracted = extractProgressMetadataFromReply(multiLineReply, 10);
  assert.equal(multiExtracted.updatedChapter, 'Stormveil Castle');
  assert.equal(multiExtracted.completionEstimatePct, 15);
  assert.deepEqual(multiExtracted.newlyCompleted, ['[Great Enemy] (Margit Defeated)']);
  assert.equal(
    multiExtracted.missableAlert,
    'Find Rogier in the chapel before defeating Godrick.'
  );
});

test('formatProgressLines and parseProgressInlineSegments format sections and inline emphasis cleanly', () => {
  const raw =
    '**Current Status:** Act 1 — ~25% Complete **Missable Alert (Current Area):** Grab the Owl Charm **Next Optimal Route:** 1. Clear Camp';
  const lines = formatProgressLines(raw);
  assert.equal(lines.length, 3);
  assert.equal(lines[1].startsWith('**Missable Alert'), true);

  const segments = parseProgressInlineSegments('**[Generous Soul]** *(Missable)*');
  assert.deepEqual(segments, [
    { text: '[Generous Soul]', bold: true, italic: false },
    { text: ' ', bold: false, italic: false },
    { text: '(Missable)', bold: false, italic: true },
  ]);
});
