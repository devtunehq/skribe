import type { ReviewThread, SelectionDraft } from "./types";

export type MarkdownBlockType =
  | "heading"
  | "paragraph"
  | "ordered-list"
  | "unordered-list"
  | "quote"
  | "code"
  | "table"
  | "image"
  | "thematic-break";

export interface MarkdownBlock {
  id: string;
  type: MarkdownBlockType;
  text: string;
  level?: number;
  marker?: string;
  language?: string;
  // Set only on task-list items (an unordered item written as `- [ ]` / `- [x]`);
  // undefined on every other unordered item, which keeps plain bullets bullets.
  checked?: boolean;
}

export interface MarkdownImage {
  alt: string;
  src: string;
  title?: string;
}

export type MarkdownBlockIdentity = Omit<MarkdownBlock, "id">;

function markdownBlockSignature(block: MarkdownBlockIdentity) {
  return [
    block.type,
    block.level ?? "",
    block.marker ?? "",
    block.language ?? "",
    block.checked === undefined ? "" : block.checked ? "checked" : "unchecked",
    block.text.replace(/\s+/g, " ").trim()
  ].join("\u001f");
}

export function markdownBlockIdFromIndex(index: number) {
  return `block-${index}`;
}

// Carry stable block ids forward across re-parses. Markdown has no place to
// persist ids, so `parseMarkdownBlocks` assigns positional ones; this reconciles
// a freshly parsed list against the previously reconciled list so a block that
// was merely edited, moved, or shifted by an insert/delete above keeps its id,
// and only genuinely new blocks receive fresh ids. This lets React keys, refs,
// the active block, and review/proposal anchors track content instead of array
// position. With no previous list (first load) the positional ids are kept.
export function reconcileBlockIds(
  previous: MarkdownBlock[],
  parsed: MarkdownBlock[],
  mintId: () => string
): MarkdownBlock[] {
  if (previous.length === 0) return parsed;

  const used = new Set<number>();
  const assigned: Array<string | undefined> = new Array(parsed.length);

  // Both inputs are visited in order. For each key, keep a cursor on the
  // next candidate to the right and a stack of unused ones to the left.
  // Each position crosses the cursor once, even for thousands of identical
  // paragraphs. As before, an equal-distance tie goes to the earlier block.
  function matchBy(key: (block: MarkdownBlock) => string) {
    const buckets = new Map<string, { positions: number[]; cursor: number; left: number[] }>();
    previous.forEach((block, index) => {
      if (used.has(index)) return;
      const value = key(block);
      const bucket = buckets.get(value);
      if (bucket) bucket.positions.push(index);
      else buckets.set(value, { positions: [index], cursor: 0, left: [] });
    });
    parsed.forEach((block, index) => {
      if (assigned[index] !== undefined) return;
      const bucket = buckets.get(key(block));
      if (!bucket) return;
      const { positions, left } = bucket;
      while (positions[bucket.cursor] < index) left.push(positions[bucket.cursor++]);
      const before = left.at(-1);
      const after = positions[bucket.cursor];
      if (before === undefined && after === undefined) return;
      const match = before !== undefined && (after === undefined || index - before <= after - index)
        ? left.pop()!
        : positions[bucket.cursor++];
      used.add(match);
      assigned[index] = previous[match].id;
    });
  }

  matchBy(markdownBlockSignature);
  if (used.size < Math.min(previous.length, parsed.length)) matchBy((block) => block.type);
  if (used.size < Math.min(previous.length, parsed.length)) matchBy(() => "");

  // Pass 4: genuinely new blocks get a fresh stable id.
  return parsed.map((block, index) => ({ ...block, id: assigned[index] ?? mintId() }));
}

export function nowIso() {
  return new Date().toISOString();
}

export function makeId(prefix: string) {
  const entropy = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${entropy}`;
}

export function titleFromMarkdown(markdown: string) {
  const heading = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim();
  return heading || "Untitled Draft";
}

export function buildSelection(markdown: string, selectedText: string): SelectionDraft {
  const exact = selectedText.replace(/\s+/g, " ").trim();
  const compactMarkdown = markdown.replace(/\s+/g, " ");
  const start = compactMarkdown.indexOf(exact);
  const safeStart = start >= 0 ? start : 0;
  const end = start >= 0 ? start + exact.length : exact.length;

  return {
    exact,
    prefix: compactMarkdown.slice(Math.max(0, safeStart - 80), safeStart),
    suffix: compactMarkdown.slice(end, end + 80),
    start: safeStart,
    end
  };
}

export function extractOutline(markdown: string, blocks = parseMarkdownBlocks(markdown)) {
  const outline: Array<{ id: string; level: number; title: string }> = [];
  for (const block of blocks) {
    if (block.type !== "heading" || (block.level ?? 1) > 3) continue;
    outline.push({
      id: block.id,
      level: block.level ?? 2,
      title: block.text.trim()
    });
  }
  return outline;
}

export function openThreads(threads: ReviewThread[]) {
  return threads.filter((thread) => thread.status === "open");
}

export function wordCount(markdown: string) {
  return markdown.trim() ? markdown.trim().split(/\s+/).length : 0;
}

export function splitTableRow(line: string, ranges?: BlockSourceRange[]) {
  const trimmed = line.trim();
  const offset = line.length - line.trimStart().length;
  let start = offset + (trimmed.startsWith("|") ? 1 : 0);
  const end = offset + trimmed.length - (trimmed.endsWith("|") ? 1 : 0);
  const cells: string[] = [];
  let cell = "";
  let escaped = false;

  for (let i = start; i < end; i++) {
    const character = line[i];
    if (escaped) {
      // Unescape: keep the escaped character, drop the backslash. Returning clean
      // (unescaped) cell values keeps parse -> serialize idempotent — serialization
      // is the single place that re-escapes, so pipes can't accrue backslashes on
      // repeated edits.
      cell += character;
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (character === "|") {
      cells.push(cell.trim());
      ranges?.push({ start, end: i });
      start = i + 1;
      cell = "";
      continue;
    }
    cell += character;
  }

  cells.push(cell.trim());
  ranges?.push({ start, end });
  return cells;
}

function isTableRow(line: string) {
  const trimmed = line.trim();
  return trimmed.includes("|") && splitTableRow(trimmed).length >= 2;
}

function isTableSeparator(line: string) {
  const cells = splitTableRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function isTableStart(lines: string[], index: number) {
  return isTableRow(lines[index] ?? "") && isTableSeparator(lines[index + 1] ?? "");
}

export function isThematicBreak(line: string) {
  return /^(?:-{3,}|\*{3,}|_{3,})$/.test(line.trim());
}

export function parseMarkdownImage(markdown: string): MarkdownImage | null {
  const match = markdown.trim().match(/^!\[([^\]\n]*)\]\((.*?)\)$/);
  if (!match) return null;

  const alt = match[1].replace(/\\\]/g, "]");
  let target = match[2].trim();
  if (!target) return null;

  let title: string | undefined;
  const titleMatch = target.match(/^(<[^>]+>|[^\s]+)\s+(?:"([^"]*)"|'([^']*)')$/);
  if (titleMatch) {
    target = titleMatch[1];
    title = titleMatch[2] ?? titleMatch[3];
  }

  const src = target.startsWith("<") && target.endsWith(">") ? target.slice(1, -1).trim() : target;
  if (!src) return null;
  return { alt, src, title };
}

function serializeMarkdownImage(image: MarkdownImage) {
  const alt = image.alt.replace(/\]/g, "\\]");
  const src = /[\s)]/.test(image.src) ? `<${image.src}>` : image.src.replace(/\)/g, "%29");
  const title = image.title ? ` "${image.title.replace(/"/g, '\\"')}"` : "";
  return `![${alt}](${src}${title})`;
}

export interface BlockSourceRange {
  start: number;
  end: number;
}

// Record original character ranges in the same pass that recognizes blocks.
// Adjacent blank lines and CRLF belong to the source, outside the edited range.
export function parseMarkdownBlocks(markdown: string, ranges?: BlockSourceRange[]): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];

  const starts = [0];
  if (ranges) {
    for (let i = 0; i < markdown.length; i++) {
      if (markdown[i] === "\n") starts.push(i + 1);
    }
  }
  let index = 0;
  const pushBlock = (block: MarkdownBlockIdentity, first = index, last = first) => {
    if (ranges) ranges.push({ start: starts[first], end: starts[last] + lines[last].length });
    blocks.push({
      id: markdownBlockIdFromIndex(blocks.length),
      ...block
    });
  };

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    // A lone zero-width space marks a deliberately empty paragraph block (created
    // by pressing Enter at the end of a block). Keep it: it renders invisibly but
    // gives the empty contentEditable a focusable position, and the editor strips
    // it from the DOM when serializing real typed content.
    pushBlock({
      type: "paragraph",
      text: paragraph.join("\n").trim()
    }, index - paragraph.length, index - 1);
    paragraph = [];
  };

  for (; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    const codeFence = trimmed.match(/^(`{3,})(\w+)?/);
    if (codeFence) {
      flushParagraph();
      const start = index;
      const fenceLength = codeFence[1].length;
      const language = codeFence[2] ?? "";
      const codeLines: string[] = [];
      index += 1;
      // Close only on a line of at least as many backticks as the opener, so code
      // that itself contains a ``` line (fenced with 4+ backticks) round-trips.
      const isClosingFence = (line: string) => {
        const fence = line.trim();
        return /^`+$/.test(fence) && fence.length >= fenceLength;
      };
      while (index < lines.length && !isClosingFence(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      pushBlock({
        type: "code",
        text: codeLines.join("\n"),
        language
      }, start, Math.min(index, lines.length - 1));
      continue;
    }

    if (isTableStart(lines, index)) {
      flushParagraph();
      const tableLines = [line, lines[index + 1]];
      index += 2;
      while (index < lines.length && lines[index].trim() && isTableRow(lines[index])) {
        tableLines.push(lines[index]);
        index += 1;
      }
      index -= 1;
      pushBlock({
        type: "table",
        text: tableLines.join("\n")
      }, index - tableLines.length + 1, index);
      continue;
    }

    if (parseMarkdownImage(trimmed)) {
      flushParagraph();
      pushBlock({
        type: "image",
        text: trimmed
      });
      continue;
    }

    // A line of 3+ matching -, * or _ is a horizontal rule. It sits after the
    // table check (a table separator only parses with a preceding header row) and
    // before the list checks (their markers need a trailing space, so "---" etc.
    // never reach them anyway).
    if (isThematicBreak(trimmed)) {
      flushParagraph();
      pushBlock({ type: "thematic-break", text: "" });
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      pushBlock({
        type: "heading",
        level: heading[1].length,
        text: heading[2]
      });
      continue;
    }

    // Allow empty list items (`1.`, `-`) so a freshly-created item survives a
    // round-trip while the writer is about to type into it.
    const ordered = trimmed.match(/^(\d+)\.(?:\s+(.*))?$/);
    if (ordered) {
      flushParagraph();
      pushBlock({
        type: "ordered-list",
        marker: ordered[1],
        text: ordered[2] ?? ""
      });
      continue;
    }

    const unordered = trimmed.match(/^[-*](?:\s+(.*))?$/);
    if (unordered) {
      flushParagraph();
      const itemText = unordered[1] ?? "";
      // A `[ ]` / `[x]` prefix (a space or letter needs to follow, per GFM) makes
      // this a task-list item: strip the box from the text and record its state.
      const task = itemText.match(/^\[([ xX])\](?:\s+(.*))?$/);
      pushBlock({
        type: "unordered-list",
        text: task ? task[2] ?? "" : itemText,
        checked: task ? task[1].toLowerCase() === "x" : undefined
      });
      continue;
    }

    const quote = trimmed.match(/^>\s?(.+)$/);
    if (quote) {
      flushParagraph();
      pushBlock({
        type: "quote",
        text: quote[1]
      });
      continue;
    }

    paragraph.push(line);
  }

  flushParagraph();
  return blocks;
}

function listItemLines(text: string) {
  const lines = text.split("\n").flatMap((line) => {
    const trimmed = line.trim();
    return trimmed ? [trimmed] : [];
  });
  return lines.length > 0 ? lines : [""];
}

function isListBlockType(type: MarkdownBlockType) {
  return type === "ordered-list" || type === "unordered-list";
}

export function serializeMarkdownBlock(block: MarkdownBlock) {
  const text = block.text.trimEnd();
  if (block.type === "heading") return `${"#".repeat(block.level ?? 2)} ${text}`;
  // A list block can hold several lines once the user presses Enter inside it
  // (each line break becomes a new sibling item). Emit one marker per line so it
  // re-parses as a list, not a list followed by a paragraph.
  if (block.type === "ordered-list") {
    return listItemLines(text).map((line) => `${block.marker ?? "1"}. ${line}`).join("\n");
  }
  if (block.type === "unordered-list") {
    const box = block.checked === undefined ? "" : block.checked ? "[x] " : "[ ] ";
    return listItemLines(text).map((line) => `- ${box}${line}`).join("\n");
  }
  if (block.type === "quote") return text.split("\n").map((line) => `> ${line}`).join("\n");
  if (block.type === "thematic-break") return "---";
  if (block.type === "code") {
    // Use a fence longer than any backtick run in the code so content containing
    // ``` doesn't terminate the block early.
    const longestRun = (block.text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0);
    const fence = "`".repeat(Math.max(3, longestRun + 1));
    return `${fence}${block.language ?? ""}\n${block.text}\n${fence}`;
  }
  return text;
}

export function serializeMarkdownBlocks(blocks: MarkdownBlock[]) {
  let output = "";
  blocks.forEach((block, index) => {
    if (index > 0) {
      // Keep consecutive list items of the SAME kind tight (single newline) so a
      // run reads as one list; switching ordered<->unordered (or any non-list
      // boundary) gets a blank line so the two lists don't merge into one.
      const previous = blocks[index - 1];
      output += isListBlockType(block.type) && block.type === previous.type ? "\n" : "\n\n";
    }
    output += serializeMarkdownBlock(block);
  });
  return output.trimEnd().concat("\n");
}

function clampMarkdownIndex(index: number, min: number, max: number) {
  return Math.min(Math.max(index, min), max);
}

export function looksLikeMarkdownPaste(value: string) {
  const text = value.trim();
  if (!text) return false;

  return (
    /^#{1,6}\s+\S/m.test(text) ||
    /^```/m.test(text) ||
    /^!\[[^\]\n]*\]\([^)]+\)$/m.test(text) ||
    /^\s*(?:[-*+]\s+|\d+\.\s+)/m.test(text) ||
    /^\s*>\s+\S/m.test(text) ||
    /\|.+\|\s*\n\s*\|?\s*:?-{3,}:?\s*(?:\||$)/m.test(text) ||
    /\[[^\]\n]+\]\([^)]+\)/.test(text) ||
    /<(?:https?|mailto):[^>\s]+>/.test(text) ||
    /(?:\*\*|__)[^*_]+(?:\*\*|__)/.test(text) ||
    /`[^`\n]+`/.test(text) ||
    /\n\s*\n/.test(text)
  );
}

export function normalizeMarkdownPaste(value: string) {
  const normalized = value.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";

  const blocks = parseMarkdownBlocks(normalized);
  return blocks.length > 0 ? serializeMarkdownBlocks(blocks).trimEnd() : normalized;
}

export function shouldPasteAsMarkdownBlocks(value: string) {
  const normalized = value.replace(/\r\n/g, "\n").trim();
  if (!normalized) return false;

  const blocks = parseMarkdownBlocks(normalized);
  return blocks.length > 1 || blocks.some((block) => block.type !== "paragraph") || /\n\s*\n/.test(normalized);
}

export function spliceMarkdownPaste(markdown: string, start: number, end: number, insertion: string, blockMode: boolean) {
  const safeStart = clampMarkdownIndex(Math.min(start, end), 0, markdown.length);
  const safeEnd = clampMarkdownIndex(Math.max(start, end), safeStart, markdown.length);
  const newline = markdown.includes("\r\n") ? "\r\n" : "\n";
  const text = (blockMode ? normalizeMarkdownPaste(insertion) : insertion).replace(/\r?\n/g, newline);
  if (!text) return markdown;

  if (!blockMode) {
    return `${markdown.slice(0, safeStart)}${text}${markdown.slice(safeEnd)}`;
  }

  const before = markdown.slice(0, safeStart).trimEnd();
  const after = markdown.slice(safeEnd).trimStart();
  const joined = [before, text.trim(), after].filter(Boolean).join(newline + newline);
  return after ? joined : joined + newline;
}

// Replace only the selected source interval. Retain existing gaps except
// where a list boundary changes (two paragraphs need a blank line).
export function replaceBlockRange(
  markdown: string, blocks: MarkdownBlock[], ranges: BlockSourceRange[],
  first: number, last: number, replacement: MarkdownBlock[]
) {
  if (!ranges[first] || !ranges[last]) return markdown;
  const newline = markdown.includes("\r\n") ? "\r\n" : "\n";
  const left = blocks[first - 1];
  const right = blocks[last + 1];
  const tight = (a: MarkdownBlock, b: MarkdownBlock) => isListBlockType(a.type) && a.type === b.type;
  let prefix = markdown.slice(0, ranges[first].start);
  let suffix = markdown.slice(ranges[last].end);
  if (!replacement.length) {
    if (!left && !right) return newline;
    if (right) suffix = markdown.slice(ranges[last + 1].start);
    else prefix = markdown.slice(0, ranges[first - 1].end);
    if (left && right && !tight(left, right)) {
      prefix = markdown.slice(0, ranges[first - 1].end) + newline + newline;
    }
  } else {
    const end = replacement[replacement.length - 1];
    const needsGap = (a: MarkdownBlock, b: MarkdownBlock, gap: string) =>
      a.type === "paragraph" && b.type === "paragraph" && gap === newline;
    if (left && (tight(left, blocks[first]) !== tight(left, replacement[0]) ||
        needsGap(left, replacement[0], prefix.slice(ranges[first - 1].end)))) {
      prefix = markdown.slice(0, ranges[first - 1].end) + newline.repeat(tight(left, replacement[0]) ? 1 : 2);
    }
    if (right && (tight(blocks[last], right) !== tight(end, right) ||
        needsGap(end, right, markdown.slice(ranges[last].end, ranges[last + 1].start)))) {
      suffix = newline.repeat(tight(end, right) ? 1 : 2) + markdown.slice(ranges[last + 1].start);
    }
  }
  const body = serializeMarkdownBlocks(replacement).slice(0, -1).replace(/\n/g, newline);
  return prefix + body + suffix;
}

export function updateMarkdownBlock(markdown: string, blockId: string, text: string) {
  const ranges: BlockSourceRange[] = [];
  const blocks = parseMarkdownBlocks(markdown, ranges);
  if (blocks.length === 0 && blockId === markdownBlockIdFromIndex(0)) {
    return serializeMarkdownBlocks(text.trim() ? [{ id: blockId, type: "paragraph", text }] : []);
  }
  const index = blocks.findIndex(block => block.id === blockId);
  return replaceBlockRange(markdown, blocks, ranges, index, index, text.trim() ? [{ ...blocks[index], text }] : []);
}

export function updateMarkdownBlockShape(
  markdown: string,
  blockId: string,
  patch: Partial<Pick<MarkdownBlock, "type" | "level" | "marker" | "language" | "checked">>
) {
  const ranges: BlockSourceRange[] = [];
  const blocks = parseMarkdownBlocks(markdown, ranges);
  const index = blocks.findIndex(block => block.id === blockId);
  return replaceBlockRange(markdown, blocks, ranges, index, index, [{ ...blocks[index], ...patch }]);
}

export function deleteMarkdownBlock(markdown: string, blockId: string) {
  return updateMarkdownBlock(markdown, blockId, "");
}

// Structural commands preserve original source for surviving nodes.
// Gaps belong to their neighbours, including mixed line endings and hard breaks.
export function patchBlockSequence(markdown: string, blocks: MarkdownBlock[], next: MarkdownBlock[]) {
  const ranges: BlockSourceRange[] = [];
  parseMarkdownBlocks(markdown, ranges);
  if (!ranges.length) return serializeMarkdownBlocks(next);
  if (ranges.length !== blocks.length) throw new Error("Block positions changed");
  const positions = new Map(blocks.map((block, index) => [block.id, index]));
  const newline = markdown.includes("\r\n") ? "\r\n" : "\n";
  let result = markdown.slice(0, ranges[0].start);
  const tight = (a: MarkdownBlock, b: MarkdownBlock) => isListBlockType(a.type) && a.type === b.type;
  next.forEach((block, i) => {
    const index = positions.get(block.id);
    if (i > 0) {
      const previous = next[i - 1];
      const left = positions.get(previous.id);
      const gapIndex = next.length === blocks.length ? i : index !== undefined && index > 0 ? index :
        left !== undefined && left + 1 < ranges.length ? left + 1 : 0;
      const gap = gapIndex ? markdown.slice(ranges[gapIndex - 1].end, ranges[gapIndex].start) : "";
      const sameBoundary = gapIndex && tight(blocks[gapIndex - 1], blocks[gapIndex]) === tight(previous, block);
      const needsBreak = previous.type === "paragraph" && block.type === "paragraph" && !/\n\s*\n/.test(gap);
      result += sameBoundary && !needsBreak ? gap : newline.repeat(tight(previous, block) ? 1 : 2);
    }
    result += index !== undefined && block === blocks[index]
      ? markdown.slice(ranges[index].start, ranges[index].end)
      : serializeMarkdownBlock(block).replace(/\n/g, newline);
  });
  return result + markdown.slice(ranges[ranges.length - 1].end);
}

export function moveMarkdownBlock(
  markdown: string,
  blockId: string,
  targetBlockId: string,
  placement: "before" | "after"
) {
  if (blockId === targetBlockId) return markdown;

  const blocks = parseMarkdownBlocks(markdown);
  const sourceIndex = blocks.findIndex((block) => block.id === blockId);
  const targetIndex = blocks.findIndex((block) => block.id === targetBlockId);
  if (sourceIndex === -1 || targetIndex === -1) return markdown;

  const original = [...blocks];
  const [sourceBlock] = blocks.splice(sourceIndex, 1);
  const adjustedTargetIndex = blocks.findIndex((block) => block.id === targetBlockId);
  if (adjustedTargetIndex === -1) return markdown;

  const insertionIndex = placement === "before" ? adjustedTargetIndex : adjustedTargetIndex + 1;
  blocks.splice(insertionIndex, 0, sourceBlock);
  return patchBlockSequence(markdown, original, blocks);
}

function escapeTableCell(value: string) {
  return value.replace(/\|/g, "\\|").replace(/\n+/g, " ").trim();
}

// Pad every row to a common width (minimum two columns). Cell values are left as
// they are — escaping happens once, at serialize time (serializeMarkdownTable), so
// values pass through here unchanged whether they came from a parse or an edit.
function normalizeTableRows(rows: string[][]) {
  const width = Math.max(2, ...rows.map((row) => row.length));
  return rows.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? ""));
}

export function parseMarkdownTable(markdown: string) {
  const lines: string[] = [];
  for (const rawLine of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (line) lines.push(line);
  }
  if (lines.length < 2 || !isTableRow(lines[0]) || !isTableSeparator(lines[1])) return null;

  const parsedRows = [splitTableRow(lines[0])];
  for (const line of lines.slice(2)) {
    if (isTableRow(line)) parsedRows.push(splitTableRow(line));
  }
  const rows = normalizeTableRows(parsedRows);
  if (rows.length === 0) return null;

  const alignments = splitTableRow(lines[1]).map((cell) => {
    const trimmed = cell.trim();
    if (trimmed.startsWith(":") && trimmed.endsWith(":")) return "center";
    if (trimmed.endsWith(":")) return "right";
    if (trimmed.startsWith(":")) return "left";
    return "";
  });

  return {
    headers: rows[0],
    rows: rows.slice(1),
    alignments
  };
}

// Structure edits on a table's Markdown text. Each parses, transforms the
// headers/body, and re-serializes; an unparseable string (or an edit that would
// break the 2-column / header-row minimums Markdown tables require) is returned
// unchanged. Keep the surviving columns’ alignment markers.
export function withTableColumnAdded(markdown: string) {
  const table = parseMarkdownTable(markdown);
  if (!table) return markdown;
  return serializeMarkdownTable([...table.headers, ""], table.rows.map((row) => [...row, ""]), table.alignments);
}

export function withTableColumnRemoved(markdown: string, columnIndex: number) {
  const table = parseMarkdownTable(markdown);
  // A Markdown table needs at least two columns, so refuse to drop below that.
  if (!table || table.headers.length <= 2) return markdown;
  const dropColumn = (row: string[]) => row.filter((_, index) => index !== columnIndex);
  return serializeMarkdownTable(dropColumn(table.headers), table.rows.map(dropColumn), dropColumn(table.alignments));
}

export function withTableRowAdded(markdown: string) {
  const table = parseMarkdownTable(markdown);
  if (!table) return markdown;
  const emptyRow = Array.from({ length: table.headers.length }, () => "");
  return serializeMarkdownTable(table.headers, [...table.rows, emptyRow], table.alignments);
}

export function withTableRowRemoved(markdown: string, rowIndex: number) {
  const table = parseMarkdownTable(markdown);
  // rowIndex is the body-row index; the header row is structural and can't go. Keep
  // at least one body row: a header-only table renders a synthetic placeholder row
  // that the live-save would serialize back, silently undoing the delete.
  if (!table || table.rows.length <= 1) return markdown;
  return serializeMarkdownTable(table.headers, table.rows.filter((_, index) => index !== rowIndex), table.alignments);
}

export function serializeMarkdownTable(headers: string[], rows: string[][], alignments: string[] = []) {
  const normalizedRows = normalizeTableRows([headers, ...rows]);
  const width = normalizedRows[0]?.length ?? 2;
  const header = normalizedRows[0] ?? Array.from({ length: width }, () => "");
  const bodyRows = normalizedRows.slice(1);
  const separator = Array.from({ length: width }, (_, i) =>
    alignments[i] === "center" ? ":---:" : alignments[i] === "left" ? ":---" : alignments[i] === "right" ? "---:" : "---");
  const serializeRow = (row: string[]) => `| ${row.map(escapeTableCell).join(" | ")} |`;

  return [serializeRow(header), serializeRow(separator), ...bodyRows.map(serializeRow)].join("\n");
}

export function htmlToInlineMarkdown(html: string) {
  const container = document.createElement("div");
  container.innerHTML = html;
  return elementToInlineMarkdown(container);
}

export function elementToInlineMarkdown(container: HTMLElement) {
  const tableToMarkdown = (table: HTMLTableElement) => {
    const headerCells = Array.from(table.querySelectorAll("thead tr:first-child th, thead tr:first-child td"));
    const fallbackHeaderCells = Array.from(table.querySelectorAll("tr:first-child th, tr:first-child td"));
    const headers = (headerCells.length > 0 ? headerCells : fallbackHeaderCells).map((cell) =>
      Array.from(cell.childNodes).map(walk).join("").trim()
    );
    const bodyRows = Array.from(table.querySelectorAll("tbody tr"));
    const fallbackRows = Array.from(table.querySelectorAll("tr")).slice(headerCells.length > 0 ? 0 : 1);
    const rows = (bodyRows.length > 0 ? bodyRows : fallbackRows).map((row) =>
      Array.from(row.querySelectorAll("th, td")).map((cell) => Array.from(cell.childNodes).map(walk).join("").trim())
    );

    const columns = headerCells.length ? headerCells : fallbackHeaderCells;
    return serializeMarkdownTable(headers, rows, columns.map(cell => (cell as HTMLElement).style.textAlign));
  };

  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/\u200B/g, "");
    if (!(node instanceof HTMLElement)) return "";

    const tag = node.tagName.toLowerCase();
    if (["style", "script", "meta", "title", "noscript", "button"].includes(tag)) return "";
    if (tag === "br") return "\n";
    if (tag === "img") {
      // Prefer the original markdown src stashed on inline images; fall back to the
      // live src for pasted/foreign <img> elements — including when data-md-src is
      // present but blank.
      const markdownSrc = node.getAttribute("data-md-src")?.trim();
      const src = markdownSrc || node.getAttribute("src")?.trim();
      if (!src) return "";
      return serializeMarkdownImage({ alt: node.getAttribute("alt") ?? "", src });
    }
    if (tag === "table") return tableToMarkdown(node as HTMLTableElement);

    const body = Array.from(node.childNodes).map(walk).join("");
    if (node.classList.contains("anchor-highlight")) return body;
    if (tag === "a") {
      const href = node.getAttribute("href")?.trim();
      if (!href || !body) return body;
      return `[${body.replace(/\]/g, "\\]")}](${href.replace(/\)/g, "%29")})`;
    }
    if (tag === "span" && body.trim()) {
      // Office clipboards often express emphasis as inline CSS. Ignore
      // inherited editor styles and keep whitespace outside the markers.
      const { fontWeight, fontStyle } = node.style;
      const bold = fontWeight === "bold" || Number(fontWeight) >= 600;
      const italic = fontStyle === "italic";
      const marker = (bold ? "**" : "") + (italic ? "*" : "");
      if (marker) return body.replace(body.trim(), value => marker + value + marker);
    }
    if (tag === "strong" || tag === "b") return body ? `**${body}**` : "";
    if (tag === "em" || tag === "i") return body ? `*${body}*` : "";
    if (tag === "code") return body ? `\`${body.replace(/`/g, "'")}\`` : "";
    if (tag === "s" || tag === "del" || tag === "strike") return body ? `~~${body}~~` : "";
    if (tag === "div" || tag === "p") return body ? `${body}\n` : "";
    return body;
  };

  if (container instanceof HTMLTableElement) return tableToMarkdown(container);
  return Array.from(container.childNodes)
    .map(walk)
    .join("")
    .replace(/\u00a0/g, " ")
    .replace(/\u200B/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}
