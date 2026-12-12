import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseChatMarkdownBlocks,
  parseInlineMarkdown,
  stripMarkdownToPlainText,
} from './chatMarkdown';

test('parseChatMarkdownBlocks extracts headings, hrs, nested bullets, ordered lists, and paragraphs', () => {
  const sample = [
    '### Boss Overview',
    'Margit uses delayed swings.',
    '',
    '---',
    '',
    '### Phase Breakdown',
    '*   **Phase 1:** Watch his staff.',
    '    *   **Dagger Flurry:** Roll sideways.',
    '1. First step',
    '2. Second step',
  ].join('\n');

  const blocks = parseChatMarkdownBlocks(sample);
  assert.equal(blocks[0].type, 'heading');
  if (blocks[0].type === 'heading') {
    assert.equal(blocks[0].level, 3);
    assert.equal(blocks[0].text, 'Boss Overview');
  }
  assert.equal(blocks[1].type, 'paragraph');
  assert.equal(blocks[2].type, 'hr');
  assert.equal(blocks[3].type, 'heading');
  assert.equal(blocks[4].type, 'ul');
  if (blocks[4].type === 'ul') {
    assert.equal(blocks[4].items.length, 2);
    assert.equal(blocks[4].items[0].indent, 0);
    assert.equal(blocks[4].items[1].indent, 1);
  }
  assert.equal(blocks[5].type, 'ol');
  if (blocks[5].type === 'ol') {
    assert.equal(blocks[5].items.length, 2);
    assert.equal(blocks[5].items[1].index, 2);
  }
});

test('parseInlineMarkdown handles bold, italic, inline code, and safe links', () => {
  const tokens = parseInlineMarkdown(
    'Use **Rivers of Blood** with *timing* and `Dodge` via [Wiki](https://eldenring.wiki.fextralife.com).'
  );
  assert.equal(tokens.some((t) => t.type === 'bold' && t.text === 'Rivers of Blood'), true);
  assert.equal(tokens.some((t) => t.type === 'italic' && t.text === 'timing'), true);
  assert.equal(tokens.some((t) => t.type === 'code' && t.text === 'Dodge'), true);
  assert.equal(
    tokens.some((t) => t.type === 'link' && t.href === 'https://eldenring.wiki.fextralife.com'),
    true
  );

  // Reject unsafe javascript: links
  const unsafe = parseInlineMarkdown('Click [here](javascript:alert(1))');
  assert.equal(unsafe.some((t) => t.type === 'link'), false);
});

test('stripMarkdownToPlainText removes markdown syntax cleanly', () => {
  const plain = stripMarkdownToPlainText(
    '### **Boss Overview**\n---\n* **Waterfowl Dance:** Sprint *away* with `Light Load`.'
  );
  assert.equal(plain.includes('###'), false);
  assert.equal(plain.includes('**'), false);
  assert.equal(plain.includes('---'), false);
  assert.equal(plain.includes('`'), false);
  assert.ok(plain.includes('Boss Overview'));
  assert.ok(plain.includes('Waterfowl Dance:'));
});
