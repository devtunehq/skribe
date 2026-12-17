import {
  clamp,
  comparableText,
  getMarkdownBlockLineSpans,
  renderedMarkdownSnippet
} from "./markdownRanges.ts";
import type { SelectionDraft } from "./types.ts";

export function buildSelectionFromMarkdownRange(markdown: string, startIndex: number, endIndex: number): SelectionDraft | null {
  const start = clamp(Math.min(startIndex, endIndex), 0, markdown.length);
  const end = clamp(Math.max(startIndex, endIndex), 0, markdown.length);
  if (end <= start) return null;

  const exact = renderedMarkdownSnippet(markdown.slice(start, end));
  if (exact.length < 3) return null;

  return {
    kind: "markdown-range",
    exact,
    prefix: markdown.slice(Math.max(0, start - 120), start).replace(/\s+/g, " ").trim(),
    suffix: markdown.slice(end, end + 120).replace(/\s+/g, " ").trim(),
    start,
    end
  };
}

function contextScore(markdown: string, draft: SelectionDraft, start: number, end: number) {
  const before = comparableText(markdown.slice(Math.max(0, start - 160), start));
  const after = comparableText(markdown.slice(end, end + 160));
  const { prefix = "", suffix = "" } = draft;
  let left = 0, right = 0;
  while (left < prefix.length && before.at(-left - 1) === prefix.at(-left - 1)) left++;
  while (right < suffix.length && after[right] === suffix[right]) right++;
  return left + right;
}

export function resolveSelectionDraftRange(markdown: string, draft: SelectionDraft) {
  const exact = comparableText(draft.exact);
  if (!exact) return null;
  const start = clamp(draft.start, 0, markdown.length);
  const end = clamp(draft.end, start, markdown.length);
  const selected = markdown.slice(start, end);
  const atOriginal = draft.kind === "markdown-range" && comparableText(renderedMarkdownSnippet(selected)) === exact;
  if (atOriginal && (start === 0 && end === markdown.length ||
      (draft.prefix || draft.suffix) && contextScore(markdown, draft, start, end) === (draft.prefix ?? "").length + (draft.suffix ?? "").length)) {
    return { start, end };
  }
  const pattern = exact.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  let best = null;
  let score = -1;
  let tied = false;
  for (const match of markdown.matchAll(new RegExp(pattern, "g"))) {
    const from = match.index;
    const to = from + match[0].length;
    const points = contextScore(markdown, draft, from, to);
    if (points > score) {
      best = { start: from, end: to };
      score = points;
      tied = false;
    } else if (points === score) tied = true;
  }
  if (tied) return null;
  if (atOriginal && (!best || (best.start >= start && best.end <= end))) return { start, end };
  return best;
}

export function deleteSelectionDraftFromMarkdown(markdown: string, draft: SelectionDraft) {
  if (draft.kind !== "markdown-range") return null;
  const range = resolveSelectionDraftRange(markdown, draft);
  if (!range || range.end <= range.start) return null;
  const spans = getMarkdownBlockLineSpans(markdown);
  let { start, end } = range;
  const first = spans.findIndex(span => span.textEnd > start);
  if (first < 0) return null;
  let last = first;
  while (last + 1 < spans.length && spans[last + 1].textStart < end) last++;
  // Expand only completely selected blocks to include their Markdown
  // delimiters. A neighbouring code fence can end well after its last word.
  const wholeFirst = start <= spans[first].textStart && end >= spans[first].textEnd;
  const wholeLast = start <= spans[last].textStart && end >= spans[last].textEnd;
  if (wholeFirst) start = spans[first].sourceStart;
  if (wholeLast) end = spans[last].sourceEnd;
  if (wholeFirst && wholeLast) {
    if (last + 1 < spans.length) end = spans[last + 1].sourceStart;
    else if (first > 0) start = spans[first - 1].sourceEnd;
  } else if (end >= spans[last].textEnd) {
    while (start > spans[first].textStart && /[ \t]/.test(markdown[start - 1])) start--;
  }
  return markdown.slice(0, start) + markdown.slice(end);
}
