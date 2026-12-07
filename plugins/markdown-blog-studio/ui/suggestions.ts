import type { Node as PMNode } from '@tiptap/pm/model';
import type { SuggestionItem } from './bridge';

export interface SuggestionRange {
  id: string;
  from: number;
  to: number;
  type: 'suggestion' | 'comment';
}

/**
 * Strip lightweight inline markdown delimiters (`**`, `*`, `_`, `` ` ``, `[text](url)`, `<u>`, etc.)
 * so a markdown target string can also be located inside rendered ProseMirror textblocks.
 */
export function stripInlineMarkdown(md: string): string {
  return String(md || '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/<\/?u>/gi, '')
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^-\s+/, '')
    .trim();
}

/**
 * Locate each open suggestion's `target` inside a ProseMirror document,
 * handling inline marks (bold/italic/links) seamlessly by scanning per-textblock.
 */
export function findSuggestionRangesInDoc(doc: PMNode, items: SuggestionItem[]): SuggestionRange[] {
  const openItems = items.filter((item) => item.status === 'open' && item.target.trim().length > 0);
  if (openItems.length === 0) return [];

  // Build flat textblock index: { text, posMap: number[] }
  const blocks: Array<{ text: string; posMap: number[] }> = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = '';
    const posMap: number[] = [];
    node.descendants((child, relPos) => {
      if (child.isText && child.text) {
        const startPos = pos + 1 + relPos;
        for (let i = 0; i < child.text.length; i += 1) {
          text += child.text[i];
          posMap.push(startPos + i);
        }
      }
      return true;
    });
    if (text.length > 0) {
      blocks.push({ text, posMap });
    }
    return false;
  });

  const ranges: SuggestionRange[] = [];

  for (const item of openItems) {
    const candidates = [item.target.trim(), stripInlineMarkdown(item.target)].filter(Boolean);
    let matched = false;
    for (const needle of candidates) {
      if (matched) break;
      // Try exact match first, then smart-quote-normalized match
      const normNeedle = normalizeQuotes(needle);
      for (const blk of blocks) {
        let idx = blk.text.indexOf(needle);
        if (idx === -1) {
          idx = normalizeQuotes(blk.text).indexOf(normNeedle);
        }
        if (idx !== -1 && idx + needle.length <= blk.posMap.length) {
          const from = blk.posMap[idx];
          const to = blk.posMap[idx + needle.length - 1] + 1;
          if (from < to) {
            ranges.push({ id: item.id, from, to, type: item.type });
            matched = true;
            break;
          }
        }
      }
    }
  }

  return ranges;
}

function normalizeQuotes(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2013|\u2014/g, '-');
}

/**
 * Apply a single suggestion replacement to raw Markdown.
 * Returns `{ applied: true, markdown }` on match, or `{ applied: false, markdown }` if not found.
 */
export function applySuggestionToMarkdown(
  rawMarkdown: string,
  item: SuggestionItem
): { applied: boolean; markdown: string } {
  if (item.type !== 'suggestion' || !item.target) {
    return { applied: false, markdown: rawMarkdown };
  }

  const exactIdx = rawMarkdown.indexOf(item.target);
  if (exactIdx !== -1) {
    const isInsertAfter = item.mode === 'insert_after';
    const next = isInsertAfter
      ? rawMarkdown.slice(0, exactIdx + item.target.length) +
        '\n\n' +
        item.replacement +
        rawMarkdown.slice(exactIdx + item.target.length)
      : rawMarkdown.slice(0, exactIdx) + item.replacement + rawMarkdown.slice(exactIdx + item.target.length);
    return { applied: true, markdown: next };
  }

  // Fallback: match with normalized curly/straight quotes & dashes (same length)
  const normRaw = normalizeQuotes(rawMarkdown);
  const normTarget = normalizeQuotes(item.target);
  const fuzzyIdx = normRaw.indexOf(normTarget);
  if (fuzzyIdx !== -1) {
    const isInsertAfter = item.mode === 'insert_after';
    const next = isInsertAfter
      ? rawMarkdown.slice(0, fuzzyIdx + normTarget.length) +
        '\n\n' +
        item.replacement +
        rawMarkdown.slice(fuzzyIdx + normTarget.length)
      : rawMarkdown.slice(0, fuzzyIdx) + item.replacement + rawMarkdown.slice(fuzzyIdx + normTarget.length);
    return { applied: true, markdown: next };
  }

  return { applied: false, markdown: rawMarkdown };
}
