import { parseDiffFromFile } from "@pierre/diffs";
import type { FileDiffMetadata } from "@pierre/diffs";
import type { MarkdownBlock } from "./document.ts";
import { getMarkdownIndex } from "./markdownRanges.ts";
import type { DocumentProposal, ProposalChangeDecision } from "./types.ts";

export interface ProposalChangeBlock {
  key: string;
  hunkIndex: number;
  changeIndex: number;
  ordinal: number;
  deletionLineStart: number;
  additionLineStart: number;
  deletions: string[];
  additions: string[];
}

export interface InlineProposalChange extends ProposalChangeBlock {
  proposalId: string;
  decision?: ProposalChangeDecision;
  anchorBlockId: string | null;
}

export interface InlineProposalReview {
  proposal: DocumentProposal;
  changes: InlineProposalChange[];
  decidedCount: number;
}

export function buildProposalDiff(proposal: DocumentProposal): FileDiffMetadata | null {
  if (proposal.originalMarkdown === proposal.replacementMarkdown) return null;

  try {
    return parseDiffFromFile(
      {
        name: "draft.md",
        contents: proposal.originalMarkdown,
        lang: "markdown",
        cacheKey: `${proposal.id}:original`
      },
      {
        name: "draft.md",
        contents: proposal.replacementMarkdown,
        lang: "markdown",
        cacheKey: `${proposal.id}:replacement`
      }
    );
  } catch (error) {
    console.error("Unable to build proposal diff", error);
    return null;
  }
}

export function getProposalChangeBlocks(fileDiff: FileDiffMetadata | null): ProposalChangeBlock[] {
  if (!fileDiff) return [];

  let ordinal = 1;
  return fileDiff.hunks.flatMap((hunk, hunkIndex) =>
    hunk.hunkContent.flatMap((content, changeIndex) => {
      if (content.type !== "change") return [];
      const block: ProposalChangeBlock = {
        key: `${hunkIndex}:${changeIndex}`,
        hunkIndex,
        changeIndex,
        ordinal,
        deletionLineStart: content.deletionLineIndex + 1,
        additionLineStart: content.additionLineIndex + 1,
        deletions: fileDiff.deletionLines.slice(content.deletionLineIndex, content.deletionLineIndex + content.deletions),
        additions: fileDiff.additionLines.slice(content.additionLineIndex, content.additionLineIndex + content.additions)
      };
      ordinal += 1;
      return [block];
    })
  );
}

function sortChangesForReverseApply(changes: ProposalChangeBlock[]) {
  return changes.toSorted(
    (a, b) => b.deletionLineStart - a.deletionLineStart || b.hunkIndex - a.hunkIndex || b.changeIndex - a.changeIndex
  );
}

export function buildMarkdownFromProposalDecisions(
  proposal: DocumentProposal,
  decisions: Record<string, ProposalChangeDecision>
) {
  const fileDiff = buildProposalDiff(proposal);
  if (!fileDiff) return proposal.originalMarkdown;

  const lines = [...fileDiff.deletionLines];

  for (const change of sortChangesForReverseApply(getProposalChangeBlocks(fileDiff))) {
    if (decisions[change.key] !== "accepted") continue;
    lines.splice(change.deletionLineStart - 1, change.deletions.length, ...change.additions);
  }

  return lines.join("");
}

function parseMarkdownDiff(oldMarkdown: string, newMarkdown: string) {
  if (oldMarkdown === newMarkdown) return null;

  try {
    return parseDiffFromFile(
      {
        name: "draft.md",
        contents: oldMarkdown,
        lang: "markdown"
      },
      {
        name: "draft.md",
        contents: newMarkdown,
        lang: "markdown"
      }
    );
  } catch {
    return null;
  }
}

// Map the proposal delta through the writer's intervening edits in base-line
// coordinates. Overlapping edits have no safe automatic ordering.
export function applyProposalDecisionTransitions(
  markdown: string,
  proposal: DocumentProposal,
  nextDecisions: Record<string, ProposalChangeDecision>
): string | null {
  const previous = buildMarkdownFromProposalDecisions(proposal, proposal.changeDecisions ?? {});
  const next = buildMarkdownFromProposalDecisions(proposal, nextDecisions);
  if (previous === next) return markdown;
  if (markdown === previous || markdown === next) return next;
  const manual = parseMarkdownDiff(previous, markdown);
  const proposed = parseMarkdownDiff(previous, next);
  if (!manual || !proposed) return null;

  const lines = [...manual.additionLines];
  if (lines.join("") !== markdown) return null;
  const edits = getProposalChangeBlocks(manual);
  for (const change of sortChangesForReverseApply(getProposalChangeBlocks(proposed))) {
    const start = change.deletionLineStart - 1;
    const end = start + change.deletions.length;
    let offset = start;
    for (const edit of edits) {
      const from = edit.deletionLineStart - 1;
      const to = from + edit.deletions.length;
      if (from === start && (from === to || start === end)) return null;
      if (to <= start) offset += edit.additions.length - edit.deletions.length;
      else if (from < end) return null;
    }
    if (change.deletions.some((line, i) => lines[offset + i] !== line)) return null;
    lines.splice(offset, change.deletions.length, ...change.additions);
  }
  return lines.join("");
}

export function resolveProposalStatus(
  changes: ProposalChangeBlock[],
  decisions: Record<string, ProposalChangeDecision>
): DocumentProposal["status"] {
  if (changes.length === 0) return "accepted";
  if (!changes.every((change) => decisions[change.key])) return "open";
  if (changes.every((change) => decisions[change.key] === "accepted")) return "accepted";
  if (changes.every((change) => decisions[change.key] === "rejected")) return "rejected";
  return "reviewed";
}

export function lineRangeLabel(start: number, count: number) {
  if (count === 0) return "insert";
  if (count === 1) return String(start);
  return `${start}-${start + count - 1}`;
}

export function trimBlockText(lines: string[]) {
  return lines.join("").trim() || "(empty)";
}

function lowerBound(length: number, before: (index: number) => boolean) {
  let first = 0;
  while (first < length) {
    const middle = (first + length) >>> 1;
    if (before(middle)) first = middle + 1;
    else length = middle;
  }
  return first;
}

function blockKey(block: MarkdownBlock) {
  return block.type + ":" + block.text.replace(/\s+/g, " ").trim();
}

export function buildInlineProposalReview(proposal: DocumentProposal, currentMarkdown: string): InlineProposalReview {
  const changes = getProposalChangeBlocks(buildProposalDiff(proposal));
  const decisions = proposal.changeDecisions ?? {};
  const original = getMarkdownIndex(proposal.originalMarkdown);
  const replacement = getMarkdownIndex(proposal.replacementMarkdown);
  const current = currentMarkdown === original.markdown ? original
    : currentMarkdown === replacement.markdown ? replacement : getMarkdownIndex(currentMarkdown);
  const positions = new Map<string, number[]>();
  current.blocks.forEach((block, index) => {
    if (!block.text.trim()) return;
    const key = blockKey(block);
    const matches = positions.get(key);
    if (matches) matches.push(index);
    else positions.set(key, [index]);
  });

  return {
    proposal,
    decidedCount: changes.filter((change) => decisions[change.key]).length,
    changes: changes.map((change) => {
      const source = change.deletions.length ? original : replacement;
      const line = change.deletions.length ? change.deletionLineStart : change.additionLineStart;
      const sourceIndex = Math.min(source.spans.length - 1,
        lowerBound(source.spans.length, i => source.spans[i].endLine < line));
      // When several blocks have the same text, retain the closest match,
      // preferring the earlier position on a tie. Fall back to line order.
      const block = source.blocks[sourceIndex];
      const matches = block && positions.get(blockKey(block));
      let index = Math.max(0, Math.min(sourceIndex, current.blocks.length - 1));
      if (matches) {
        const right = lowerBound(matches.length, i => matches[i] < sourceIndex);
        const before = matches[right - 1];
        const after = matches[right];
        index = after === undefined || (before !== undefined && sourceIndex - before <= after - sourceIndex)
          ? before : after;
      }
      const anchorBlockId = current.blocks[index]?.id ?? null;

      return {
        ...change,
        proposalId: proposal.id,
        decision: decisions[change.key],
        anchorBlockId
      };
    })
  };
}
