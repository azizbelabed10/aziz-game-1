export interface InlineMarkdownToken {
  type: 'text' | 'bold' | 'italic' | 'code' | 'link';
  text: string;
  href?: string;
}

export type ChatMarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'hr' }
  | { type: 'callout'; text: string }
  | { type: 'blockquote'; text: string }
  | { type: 'code'; language: string; code: string }
  | { type: 'ul'; items: Array<{ text: string; indent: number }> }
  | { type: 'ol'; items: Array<{ text: string; index: number }> }
  | { type: 'paragraph'; text: string };

const SAFE_URL_RE = /^https?:\/\/[^\s<>"']+$/i;

export function parseInlineMarkdown(input: string): InlineMarkdownToken[] {
  if (!input) return [];
  const tokens: InlineMarkdownToken[] = [];
  const tokenRe =
    /(\*\*[^*\n]+?\*\*|\*[^*\n]+?\*|`[^`\n]+?`|\[[^\]\n]+?\]\(https?:\/\/[^)\s]+?\))/g;
  let lastIndex = 0;

  for (const match of input.matchAll(tokenRe)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      tokens.push({ type: 'text', text: input.slice(lastIndex, idx) });
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ type: 'bold', text: raw.slice(2, -2) });
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push({ type: 'italic', text: raw.slice(1, -1) });
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', text: raw.slice(1, -1) });
    } else if (raw.startsWith('[')) {
      const closeBracket = raw.indexOf('](');
      if (closeBracket !== -1) {
        const label = raw.slice(1, closeBracket);
        const href = raw.slice(closeBracket + 2, -1);
        if (SAFE_URL_RE.test(href)) {
          tokens.push({ type: 'link', text: label, href });
        } else {
          tokens.push({ type: 'text', text: label });
        }
      } else {
        tokens.push({ type: 'text', text: raw });
      }
    }
    lastIndex = idx + raw.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'text', text: input.slice(lastIndex) });
  }

  return tokens.length > 0 ? tokens : [{ type: 'text', text: input }];
}

export function parseChatMarkdownBlocks(rawText: string): ChatMarkdownBlock[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const blocks: ChatMarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      blocks.push({ type: 'code', language: lang, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Bracketed autonomous diagnostic callout header: [Autonomous ...] or [التشخيص ...]
    if (/^\[(?:Autonomous|التشخيص|فحص)[^\]]+\]$/.test(trimmed)) {
      blocks.push({ type: 'callout', text: trimmed.slice(1, -1).trim() });
      i += 1;
      continue;
    }

    // ATX Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length) as 1 | 2 | 3 | 4;
      const headingText = headingMatch[2].replace(/\s+#+\s*$/, '').trim();
      blocks.push({ type: 'heading', level, text: headingText });
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', text: quoteLines.join(' ').trim() });
      continue;
    }

    // Unordered list
    const ulMatch = rawLine.match(/^(\s*)(?:[-*•])\s+(.+)$/);
    if (ulMatch) {
      const items: Array<{ text: string; indent: number }> = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)(?:[-*•])\s+(.+)$/);
        if (!m) break;
        const indent = m[1].length >= 2 ? 1 : 0;
        items.push({ text: m[2].trim(), indent });
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    const olMatch = rawLine.match(/^\s*(\d+)[.)]\s+(.+)$/);
    if (olMatch) {
      const items: Array<{ text: string; index: number }> = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*(\d+)[.)]\s+(.+)$/);
        if (!m) break;
        items.push({ index: Number(m[1]), text: m[2].trim() });
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph (coalesce contiguous plain lines until blank/structural line)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const curRaw = lines[i];
      const curTrim = curRaw.trim();
      if (
        !curTrim ||
        curTrim.startsWith('```') ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
        /^#{1,4}\s+/.test(curTrim) ||
        curTrim.startsWith('>') ||
        /^(\s*)(?:[-*•])\s+/.test(curRaw) ||
        /^\s*\d+[.)]\s+/.test(curRaw) ||
        /^\[(?:Autonomous|التشخيص|فحص)[^\]]+\]$/.test(curTrim)
      ) {
        break;
      }
      paraLines.push(curTrim);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
    }
  }

  return blocks;
}

export function stripMarkdownToPlainText(markdown: string): string {
  return markdown
    .replace(/\r\n/g, '\n')
    .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
