import { parseMarkdownBlocks, reconcileBlockIds, type BlockSourceRange, type MarkdownBlock } from "./document.ts";

type Source = {
  markdown: string;
  blocks: MarkdownBlock[];
  ranges: BlockSourceRange[];
};

// Reuse complete blocks either side of an edit. A blank line isolates all
// supported block syntax except code fences. A changed fence can consume
// the rest of the document, so that case uses the full parser.
function changedWindow(markdown: string, previous: Source) {
  const { markdown: old, ranges } = previous;
  const length = Math.min(markdown.length, old.length);
  let prefix = 0,
    tail = 0;
  while (prefix < length && old.charCodeAt(prefix) === markdown.charCodeAt(prefix)) prefix++;
  while (
    tail < length - prefix &&
    old.charCodeAt(old.length - tail - 1) === markdown.charCodeAt(markdown.length - tail - 1)
  )
    tail++;

  const gap = (i: number) => /\n[ \t\r]*\n/.test(old.slice(ranges[i - 1].end, ranges[i].start));
  let first = 0,
    after = ranges.length;
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].start > prefix) break;
    if (gap(i)) first = i;
  }
  for (let i = ranges.length - 1; i > first; i--) {
    if (ranges[i - 1].end < old.length - tail) break;
    if (gap(i)) after = i;
  }
  const start = first ? ranges[first].start : 0;
  const end = after === ranges.length ? old.length : ranges[after - 1].end;
  const delta = markdown.length - old.length;
  const chunk = markdown.slice(start, end + delta);
  if (chunk.includes("```") || old.slice(start, end).includes("```")) return null;
  return { first, after, start, delta, chunk };
}

export function parseEditorSource(markdown: string, previous: Source | null, mintId: () => string): Source {
  if (previous?.markdown === markdown) return previous;
  const window = previous && previous.blocks.length > 8 && changedWindow(markdown, previous);
  const ranges: BlockSourceRange[] = [];
  if (!previous || !window) {
    const parsed = parseMarkdownBlocks(markdown, ranges);
    return { markdown, ranges, blocks: reconcileBlockIds(previous?.blocks ?? [], parsed, mintId) };
  }
  const { first, after, start, delta, chunk } = window;
  const changed = parseMarkdownBlocks(chunk, ranges);
  const middle = reconcileBlockIds(previous.blocks.slice(first, after), changed, mintId);
  return {
    markdown,
    blocks: previous.blocks.slice(0, first).concat(middle, previous.blocks.slice(after)),
    ranges: previous.ranges.slice(0, first).concat(
      ranges.map((range) => ({ start: range.start + start, end: range.end + start })),
      previous.ranges.slice(after).map((range) => ({ start: range.start + delta, end: range.end + delta }))
    )
  };
}
