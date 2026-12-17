import { parseMarkdownBlocks, splitTableRow, type BlockSourceRange, type MarkdownBlock } from "./document.ts";

export interface MarkdownBlockLineSpan {
  id: string;
  startLine: number;
  endLine: number;
  sourceStart: number;
  sourceEnd: number;
  textStart: number;
  textEnd: number;
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

export function comparableText(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

export function characterIndexForLine(markdown: string, lineNumber: number) {
  if (lineNumber <= 1) return 0;

  let currentLine = 1;
  for (let index = 0; index < markdown.length; index += 1) {
    if (markdown[index] !== "\n") continue;
    currentLine += 1;
    if (currentLine === lineNumber) return index + 1;
  }

  return markdown.length;
}

// A block's displayed text uses LF. The source can use LF, CRLF or both.
// Parse once with the real Markdown parser so the two block lists cannot drift.
let cached: { markdown: string; blocks: MarkdownBlock[]; spans: MarkdownBlockLineSpan[] } | undefined;

export function getMarkdownBlockLineSpans(markdown: string): MarkdownBlockLineSpan[] {
  return getMarkdownIndex(markdown).spans;
}

export function getMarkdownIndex(markdown: string) {
  if (cached?.markdown === markdown) return cached;
  const ranges: BlockSourceRange[] = [];
  const blocks = parseMarkdownBlocks(markdown, ranges);
  let cursor = 0;
  let line = 1;
  function lineAt(position: number) {
    while (cursor < position) if (markdown[cursor++] === "\n") line++;
    return line;
  }
  const spans = blocks.map((block, i) => {
    const { start, end } = ranges[i];
    const source = markdown.slice(start, end);
    let textStart = start;
    let textEnd = end;
    if (block.type === "image" || block.type === "thematic-break") {
      textEnd = start;
    } else if (block.type === "code") {
      const firstBreak = source.indexOf("\n");
      textStart = firstBreak < 0 ? end : start + firstBreak + 1;
      textEnd = sourceOffset(markdown, textStart, block.text.length);
    } else if (block.type !== "table") {
      textEnd = start + source.trimEnd().length;
      textStart = block.type === "paragraph"
        ? start + source.length - source.trimStart().length
        : block.text ? textEnd - block.text.length : end;
      if (!block.text) textEnd = textStart;
    }
    return { id: block.id, startLine: lineAt(start), endLine: lineAt(end), sourceStart: start, sourceEnd: end, textStart, textEnd };
  });
  cached = { markdown, blocks, spans };
  return cached;
}

export function sourceOffset(markdown: string, start: number, offset: number) {
  let index = start;
  for (let n = 0; n < offset && index < markdown.length; n++, index++) {
    if (markdown[index] === "\r" && markdown[index + 1] === "\n") index++;
  }
  return index;
}

export function blockOffset(markdown: string, start: number, end: number) {
  return markdown.slice(start, Math.max(start, end)).replace(/\r\n/g, "\n").length;
}

export function renderedMarkdownSnippet(markdown: string) {
  return markdown
    .replace(/!\[[^\]\n]*\]\([^)\s]+\)/g, "")
    .replace(/\[([^\]\n]+)\]\([^)]+\)/g, "$1")
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, "$1")
    .replace(/(^|\n)\s{0,3}#{1,6}\s+/g, " ")
    .replace(/(^|\n)\s*(?:[-*]|\d+\.)\s+/g, " ")
    .replace(/(^|\n)\s*>\s?/g, " ")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function visibleMarkdownCharacters(markdown: string) {
  const characters: Array<{
    sourceIndex: number;
    linkStart?: number;
    linkEnd?: number;
    linkLabelStart?: number;
    linkLabelEnd?: number;
  }> = [];

  for (let index = 0; index < markdown.length; index += 1) {
    // An inline image renders as an image element with no text content, so it
    // contributes no visible characters — skip its whole syntax (checked before the
    // link rule, whose bracket pattern would otherwise match the "[alt](src)" tail).
    const imageMatch = markdown.slice(index).match(/^!\[[^\]\n]*\]\([^)\s]+\)/);
    if (imageMatch) {
      index += imageMatch[0].length - 1;
      continue;
    }

    const linkMatch = markdown.slice(index).match(/^\[([^\]\n]+)\]\(([^)\s]+)\)/);
    if (linkMatch) {
      const label = linkMatch[1];
      const labelStart = index + 1;
      const labelEnd = labelStart + label.length;
      const linkEnd = index + linkMatch[0].length;
      for (let offset = 0; offset < label.length; offset += 1) {
        characters.push({
          sourceIndex: labelStart + offset,
          linkStart: index,
          linkEnd,
          linkLabelStart: labelStart,
          linkLabelEnd: labelEnd
        });
      }
      index = linkEnd - 1;
      continue;
    }

    // An autolink <https://…> shows the URL as its own visible text, so map the URL
    // characters like a link label and hide the surrounding angle brackets.
    const autolinkMatch = markdown.slice(index).match(/^<((?:https?|mailto):[^>\s]+)>/);
    if (autolinkMatch) {
      const url = autolinkMatch[1];
      const labelStart = index + 1;
      const labelEnd = labelStart + url.length;
      const linkEnd = index + autolinkMatch[0].length;
      for (let offset = 0; offset < url.length; offset += 1) {
        characters.push({
          sourceIndex: labelStart + offset,
          linkStart: index,
          linkEnd,
          linkLabelStart: labelStart,
          linkLabelEnd: labelEnd
        });
      }
      index = linkEnd - 1;
      continue;
    }

    const twoCharMarker = markdown.slice(index, index + 2);
    if (twoCharMarker === "**" || twoCharMarker === "__" || twoCharMarker === "~~") {
      index += 1;
      continue;
    }

    const char = markdown[index];
    if (char === "*" || char === "_" || char === "`") continue;
    characters.push({ sourceIndex: index });
  }

  return characters;
}

export function markdownRangeFromPlainRange(markdown: string, plainStart: number, plainEnd: number) {
  const characters = visibleMarkdownCharacters(markdown);
  if (plainStart < 0 || plainEnd <= plainStart || plainStart >= characters.length || plainEnd > characters.length) return null;

  const selectedCharacters = characters.slice(plainStart, plainEnd);
  let start = selectedCharacters[0].sourceIndex;
  let end = (selectedCharacters.at(-1)?.sourceIndex ?? start) + 1;
  const linkStart = selectedCharacters[0].linkStart;
  const linkEnd = selectedCharacters[0].linkEnd;

  if (
    linkStart !== undefined &&
    linkEnd !== undefined &&
    selectedCharacters.every((character) => character.linkStart === linkStart && character.linkEnd === linkEnd)
  ) {
    const linkCharacters = characters.filter((character) => character.linkStart === linkStart && character.linkEnd === linkEnd);
    if (
      selectedCharacters.length === linkCharacters.length &&
      selectedCharacters[0].sourceIndex === selectedCharacters[0].linkLabelStart &&
      selectedCharacters.at(-1)?.sourceIndex === (selectedCharacters[0].linkLabelEnd ?? 0) - 1
    ) {
      start = linkStart;
      end = linkEnd;
    }
  }

  return { start, end };
}

export function markdownOffsetFromPlainOffset(markdown: string, plainOffset: number, edge: "start" | "end") {
  const characters = visibleMarkdownCharacters(markdown);
  if (characters.length === 0) return 0;

  if (edge === "start") {
    if (plainOffset <= 0) return 0;
    if (plainOffset >= characters.length) return markdown.length;
    const character = characters[plainOffset];
    return character.linkStart !== undefined && character.sourceIndex === character.linkLabelStart
      ? character.linkStart
      : character.sourceIndex;
  }

  if (plainOffset <= 0) return 0;
  if (plainOffset >= characters.length) return markdown.length;
  const character = characters[plainOffset - 1];
  return character.linkEnd !== undefined && character.sourceIndex === (character.linkLabelEnd ?? 0) - 1
    ? character.linkEnd
    : character.sourceIndex + 1;
}

// DOM row zero is the header. Body rows follow the Markdown separator.
// Map only inside the selected cell so a repeated label in another row
// can never receive the link. Leave other cells and their spacing intact.
export function tableCellLinkRange(
  markdown: string,
  rowIndex: number,
  columnIndex: number,
  plainStart: number,
  selectedText: string
): BlockSourceRange | null {
  if (rowIndex < 0 || columnIndex < 0 || !selectedText.trim()) return null;
  const lineStart = characterIndexForLine(markdown, rowIndex === 0 ? 1 : rowIndex + 2);
  const lineEnd = markdown.indexOf("\n", lineStart);
  const line = markdown.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
  const ranges: BlockSourceRange[] = [];
  const cell = splitTableRow(line, ranges)[columnIndex];
  if (!cell) return null;

  const characters = visibleMarkdownCharacters(cell);
  const visible = characters.map(char => cell[char.sourceIndex]).join("");
  if (visible.slice(plainStart, plainStart + selectedText.length) !== selectedText) {
    // Offsets can drift after formatting. Only relocate a unique match.
    plainStart = visible.indexOf(selectedText);
    if (plainStart < 0 || plainStart !== visible.lastIndexOf(selectedText)) return null;
  }
  const first = characters[plainStart];
  const last = characters[plainStart + selectedText.length - 1];
  if (!first || !last) return null;
  // Replace an existing link only as a whole. Never swallow hidden syntax
  // (for example an image between two words) or nest a link inside a link.
  const range = { start: first.sourceIndex, end: last.sourceIndex + 1 };
  if (first.linkStart !== undefined || last.linkEnd !== undefined) {
    if (first.linkStart === undefined || last.linkEnd === undefined || first.linkStart !== last.linkStart ||
        range.start !== first.linkLabelStart || range.end !== last.linkLabelEnd) return null;
    range.start = first.linkStart;
    range.end = last.linkEnd;
  } else if (cell.slice(range.start, range.end) !== selectedText) return null;

  // The parser trims surrounding space and unescapes pipes. Walk the
  // original source to preserve those escapes outside the selection.
  const { start, end } = ranges[columnIndex];
  const raw = line.slice(start, end);
  let cursor = start + raw.length - raw.trimStart().length;
  let from = cursor;
  for (let i = 0; i < range.end; i++) {
    if (i === range.start) from = cursor;
    if (line[cursor] === "\\") cursor++;
    if (line[cursor] !== cell[i]) return null;
    cursor++;
  }
  return { start: lineStart + from, end: lineStart + cursor };
}
