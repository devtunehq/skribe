import assert from "node:assert/strict";
import test from "node:test";

import {
  extractOutline,
  looksLikeMarkdownPaste,
  markdownBlockIdFromIndex,
  normalizeMarkdownPaste,
  parseMarkdownImage,
  parseMarkdownBlocks,
  parseMarkdownTable,
  reconcileBlockIds,
  serializeMarkdownBlocks,
  withTableColumnAdded,
  withTableColumnRemoved,
  withTableRowAdded,
  withTableRowRemoved,
  shouldPasteAsMarkdownBlocks,
  spliceMarkdownPaste,
  updateMarkdownBlock,
  updateMarkdownBlockShape
} from "../src/document.ts";
import { getMarkdownBlockLineSpans, renderedMarkdownSnippet, visibleMarkdownCharacters } from "../src/markdownRanges.ts";

test("an empty document can become editable Markdown through the virtual first block", () => {
  const emptyBlockId = markdownBlockIdFromIndex(0);

  assert.deepEqual(parseMarkdownBlocks(""), []);
  assert.equal(updateMarkdownBlock("", emptyBlockId, "First line"), "First line\n");
  assert.equal(updateMarkdownBlock("\n", emptyBlockId, "First line"), "First line\n");
});

test("empty list items round-trip so a freshly split item survives", () => {
  const unordered = parseMarkdownBlocks("- First\n- \n- Third");
  assert.deepEqual(
    unordered.map((block) => [block.type, block.text]),
    [
      ["unordered-list", "First"],
      ["unordered-list", ""],
      ["unordered-list", "Third"]
    ]
  );

  const ordered = parseMarkdownBlocks("1. First\n2.\n3. Third");
  assert.deepEqual(
    ordered.map((block) => [block.type, block.text]),
    [
      ["ordered-list", "First"],
      ["ordered-list", ""],
      ["ordered-list", "Third"]
    ]
  );

  // A line that is just a marker stays a list item, but text without the space
  // separator is still a paragraph.
  assert.equal(parseMarkdownBlocks("-")[0].type, "unordered-list");
  assert.equal(parseMarkdownBlocks("-nope")[0].type, "paragraph");
  assert.equal(parseMarkdownBlocks("*emphasis*")[0].type, "paragraph");
});

test("table structure helpers add and remove rows and columns", () => {
  const base = "| A | B |\n| --- | --- |\n| 1 | 2 |";

  // Add a body row (empty cells) and a column (empty header + cell).
  assert.deepEqual(parseMarkdownTable(withTableRowAdded(base)).rows, [["1", "2"], ["", ""]]);
  const widened = parseMarkdownTable(withTableColumnAdded(base));
  assert.deepEqual(widened.headers, ["A", "B", ""]);
  assert.deepEqual(widened.rows, [["1", "2", ""]]);

  // Remove a body row from a two-row table; the last remaining body row can't be
  // deleted (that would leave a header-only table the live-save would refill).
  const twoRow = "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |";
  assert.deepEqual(parseMarkdownTable(withTableRowRemoved(twoRow, 1)).rows, [["1", "2"]]);
  assert.equal(withTableRowRemoved(base, 0), base);

  // Remove a middle column from a 3-column table.
  const threeCol = "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |";
  const narrowed = parseMarkdownTable(withTableColumnRemoved(threeCol, 1));
  assert.deepEqual(narrowed.headers, ["A", "C"]);
  assert.deepEqual(narrowed.rows, [["1", "3"]]);

  // Guards: can't drop below two columns, and a non-table string is unchanged.
  assert.equal(withTableColumnRemoved(base, 0), base);
  assert.equal(withTableRowAdded("not a table"), "not a table");
});

test("table cells with pipes stay clean and don't accumulate backslashes on edits", () => {
  // parse returns unescaped cell values, and serialization re-escapes exactly once,
  // so repeated structural edits never grow extra backslashes.
  const piped = "| a \\| b | c |\n| --- | --- |\n| x | y |";
  assert.deepEqual(parseMarkdownTable(piped).headers, ["a | b", "c"]);

  let md = piped;
  for (let i = 0; i < 3; i += 1) md = withTableRowAdded(md);
  assert.doesNotMatch(md, /\\\\/); // no doubled backslashes
  assert.match(md, /a \\\| b/); // header pipe still singly escaped
  assert.deepEqual(parseMarkdownTable(md).headers, ["a | b", "c"]);
});

test("review fixes: image scanner parity, task anchor offset, snippet image stripping", () => {
  // Devin: a standalone image line adjacent to a paragraph (no blank line) must keep
  // the two scanners in lockstep — one span per parsed block.
  const adjacent = "text\n![i](a.png)";
  assert.equal(getMarkdownBlockLineSpans(adjacent).length, parseMarkdownBlocks(adjacent).length);

  // CodeRabbit: `- [x] x` — the span must anchor the visible "x" (index 6), not the
  // "x" inside the checkbox at index 3.
  const taskSpan = getMarkdownBlockLineSpans("- [x] x")[0];
  assert.equal(taskSpan.textStart, 6);
  assert.equal(taskSpan.textEnd, 7);

  // CodeRabbit: inline images render with no text, so snippets drop them entirely
  // rather than leaking "!alt".
  assert.equal(renderedMarkdownSnippet("a ![pic](x.png) b"), "a b");
});

test("inline images contribute no visible characters and stay inside a paragraph", () => {
  // An image within text keeps the block a paragraph (only a whole-line image is a
  // block image), and the inline image syntax maps to zero visible characters so
  // the <img> (no text content) and the char map agree.
  assert.equal(parseMarkdownBlocks("look ![pic](a.png) here")[0].type, "paragraph");

  const source = "a ![x](y.png) b";
  const chars = visibleMarkdownCharacters(source);
  assert.equal(chars.map((c) => source[c.sourceIndex]).join(""), "a  b");
});

test("autolinks map to visible URL characters with the angle brackets hidden", () => {
  // The rendered text of `<https://x.co>` is the URL itself; the < and > are hidden,
  // so the visible-character map must skip them or caret/anchor offsets drift.
  const chars = visibleMarkdownCharacters("go <https://x.co> now");
  const visible = chars.map((c) => "go <https://x.co> now"[c.sourceIndex]).join("");
  assert.equal(visible, "go https://x.co now");
  // The URL characters carry link metadata (so selecting them maps to the whole
  // <…> source range), and the brackets contribute no visible characters.
  const urlChar = chars.find((c) => c.sourceIndex === 4); // 'h' of https
  assert.equal(urlChar.linkStart, 3); // the '<'
  assert.equal(urlChar.linkEnd, 17); // just past the '>'

  assert.ok(looksLikeMarkdownPaste("Docs at <https://example.com>"));
});

test("task list items parse, serialize and stay lockstep with plain bullets", () => {
  const blocks = parseMarkdownBlocks("- [ ] todo\n- [x] done\n- plain");
  assert.deepEqual(
    blocks.map((block) => [block.type, block.checked, block.text]),
    [
      ["unordered-list", false, "todo"],
      ["unordered-list", true, "done"],
      ["unordered-list", undefined, "plain"]
    ]
  );
  // Round-trips: the box is re-emitted for task items, omitted for plain bullets.
  assert.equal(serializeMarkdownBlocks(blocks), "- [ ] todo\n- [x] done\n- plain\n");

  // A box needs a following space to count; "[x]done" stays a plain bullet.
  assert.equal(parseMarkdownBlocks("- [x]done")[0].checked, undefined);

  // The two scanners still emit one span per parsed block.
  const md = "- [ ] a\n- [x] b\n- c";
  assert.equal(getMarkdownBlockLineSpans(md).length, parseMarkdownBlocks(md).length);

  // Toggling only the checked state keeps the block's stable id (signature-aware).
  const previous = parseMarkdownBlocks("- [ ] task");
  const toggled = parseMarkdownBlocks("- [x] task");
  const reconciled = reconcileBlockIds(previous, toggled, () => "fresh");
  assert.equal(reconciled[0].id, previous[0].id);
  assert.equal(reconciled[0].checked, true);
});

test("horizontal rules parse, serialize and keep the two block scanners in lockstep", () => {
  // ---, *** and ___ are thematic breaks; all serialize back to a canonical ---.
  for (const rule of ["---", "***", "___", "-----"]) {
    const blocks = parseMarkdownBlocks(`before\n\n${rule}\n\nafter`);
    assert.deepEqual(
      blocks.map((block) => block.type),
      ["paragraph", "thematic-break", "paragraph"]
    );
    assert.equal(serializeMarkdownBlocks(blocks), "before\n\n---\n\nafter\n");
  }

  // A --- directly under text still splits into a paragraph + rule (we do not
  // support setext headings), and consecutive rules stay distinct blocks.
  assert.deepEqual(
    parseMarkdownBlocks("text\n---\n---").map((block) => block.type),
    ["paragraph", "thematic-break", "thematic-break"]
  );

  // Invariant: getMarkdownBlockLineSpans must emit one span per parsed block.
  for (const markdown of ["a\n\n---\n\nb", "text\n---\n---", "---\n---\n---"]) {
    assert.equal(getMarkdownBlockLineSpans(markdown).length, parseMarkdownBlocks(markdown).length);
  }
});

test("splitting a list item serializes into two sibling items", () => {
  // Mirrors splitListBlockAtCaret: one list block becomes two at the caret.
  const [item] = parseMarkdownBlocks("- Groceries: milk and eggs");
  const cut = "Groceries: milk".length;
  const next = serializeMarkdownBlocks([
    { ...item, text: item.text.slice(0, cut) },
    { ...item, text: item.text.slice(cut) }
  ]);
  // Each item is trimmed and re-parses as its own list item; consecutive list
  // items stay tight (single newline).
  assert.equal(next, "- Groceries: milk\n- and eggs\n");
  assert.deepEqual(
    parseMarkdownBlocks(next).map((block) => [block.type, block.text]),
    [
      ["unordered-list", "Groceries: milk"],
      ["unordered-list", "and eggs"]
    ]
  );
});

test("reconcileBlockIds carries stable ids through edits, inserts, deletes, and moves", () => {
  let counter = 0;
  const mint = () => `mint-${(counter += 1)}`;
  const withIds = (entries) => entries.map(([id, type, text]) => ({ id, type, text }));
  const reconcile = (previous, parsed) => reconcileBlockIds(previous, parsed, mint);

  // First load keeps positional ids.
  const first = parseMarkdownBlocks("# Title\n\nAlpha\n\nBeta");
  assert.deepEqual(reconcile([], first), first);

  const base = withIds([
    ["id-h", "heading", "Title"],
    ["id-a", "paragraph", "Alpha"],
    ["id-b", "paragraph", "Beta"]
  ]);

  // Editing a block's text keeps its id (matched by type + position).
  const edited = reconcile(base, withIds([
    ["block-0", "heading", "Title"],
    ["block-1", "paragraph", "Alpha edited"],
    ["block-2", "paragraph", "Beta"]
  ]));
  assert.deepEqual(edited.map((b) => b.id), ["id-h", "id-a", "id-b"]);

  // Inserting a block shifts the others but they keep their ids; the new one is minted.
  const inserted = reconcile(base, withIds([
    ["block-0", "heading", "Title"],
    ["block-1", "paragraph", "Inserted"],
    ["block-2", "paragraph", "Alpha"],
    ["block-3", "paragraph", "Beta"]
  ]));
  assert.deepEqual(inserted.map((b) => b.text), ["Title", "Inserted", "Alpha", "Beta"]);
  assert.deepEqual(inserted.map((b) => b.id), ["id-h", "mint-1", "id-a", "id-b"]);

  // Deleting the middle block leaves the survivors' ids intact.
  const deleted = reconcile(base, withIds([
    ["block-0", "heading", "Title"],
    ["block-1", "paragraph", "Beta"]
  ]));
  assert.deepEqual(deleted.map((b) => b.id), ["id-h", "id-b"]);

  // Moving a block (reorder) preserves ids by signature match.
  const moved = reconcile(base, withIds([
    ["block-0", "heading", "Title"],
    ["block-1", "paragraph", "Beta"],
    ["block-2", "paragraph", "Alpha"]
  ]));
  assert.deepEqual(moved.map((b) => b.id), ["id-h", "id-b", "id-a"]);

  // Reformatting a block in place (paragraph -> heading) keeps its id via the
  // position-match pass, even though type and text both changed.
  const reformatted = reconcile(base, withIds([
    ["block-0", "heading", "Title"],
    ["block-1", "heading", "Alpha"],
    ["block-2", "paragraph", "Beta"]
  ]));
  assert.deepEqual(reformatted.map((b) => b.id), ["id-h", "id-a", "id-b"]);
});

test("code blocks containing a fence round-trip with a longer outer fence", () => {
  const block = { id: "block-0", type: "code", text: "```\nnested fence\n```", language: "md" };
  const markdown = serializeMarkdownBlocks([block]);
  assert.match(markdown, /^````md\n/, "should open with a 4-backtick fence");

  const parsed = parseMarkdownBlocks(markdown);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].type, "code");
  assert.equal(parsed[0].text, "```\nnested fence\n```");
});

test("markdown paste helpers detect and normalize Markdown blocks", () => {
  const markdown = "# Heading\r\n\r\n| A | B |\r\n| --- | --- |\r\n| one | two |";

  assert.equal(looksLikeMarkdownPaste(markdown), true);
  assert.equal(shouldPasteAsMarkdownBlocks(markdown), true);
  assert.equal(normalizeMarkdownPaste(markdown), "# Heading\n\n| A | B |\n| --- | --- |\n| one | two |");
});

test("standalone Markdown images become editable image blocks", () => {
  const markdown = "# Draft\n\n![Architecture diagram](assets/diagram.png)\n\nBody.";
  const blocks = parseMarkdownBlocks(markdown);

  assert.equal(blocks[1].type, "image");
  assert.deepEqual(parseMarkdownImage(blocks[1].text), {
    alt: "Architecture diagram",
    src: "assets/diagram.png",
    title: undefined
  });
  assert.equal(shouldPasteAsMarkdownBlocks("![Screenshot](draft.assets/screenshot.png)"), true);
  assert.equal(serializeMarkdownBlocks(blocks), "# Draft\n\n![Architecture diagram](assets/diagram.png)\n\nBody.\n");
});

test("outline extraction keeps heading order and ignores deep headings", () => {
  const markdown = [
    "# Product strategy",
    "",
    "Opening.",
    "",
    "## Activation",
    "",
    "### Retention loops",
    "",
    "#### Implementation detail",
    "",
    "## Pricing"
  ].join("\n");

  assert.deepEqual(extractOutline(markdown), [
    { id: "block-0", level: 1, title: "Product strategy" },
    { id: "block-2", level: 2, title: "Activation" },
    { id: "block-3", level: 3, title: "Retention loops" },
    { id: "block-5", level: 2, title: "Pricing" }
  ]);
});

test("markdown tables preserve alignment and escaped pipe markers", () => {
  const table = parseMarkdownTable([
    "| Metric | Result | Notes |",
    "| :--- | ---: | :---: |",
    "| Activation | 42% | handles escaped \\| pipes |",
    "| Retention | 31% | trims cells |"
  ].join("\n"));

  // The escaped pipe parses to a literal "|" (unescaped); serialization re-escapes
  // it, so the round-trip stays idempotent instead of accreting backslashes.
  assert.deepEqual(table, {
    headers: ["Metric", "Result", "Notes"],
    rows: [
      ["Activation", "42%", "handles escaped | pipes"],
      ["Retention", "31%", "trims cells"]
    ],
    alignments: ["left", "right", "center"]
  });
});

test("markdown paste helpers splice block Markdown into the document", () => {
  assert.equal(spliceMarkdownPaste("", 0, 0, "# Heading\n\nBody", true), "# Heading\n\nBody\n");
  assert.equal(
    spliceMarkdownPaste("Before\n\nAfter\n", 7, 7, "- One\n- Two", true),
    "Before\n\n- One\n- Two\n\nAfter\n"
  );
  assert.equal(spliceMarkdownPaste("Before after\n", 7, 7, "**middle** ", false), "Before **middle** after\n");
});

test("block line spans stay in sync with parseMarkdownBlocks for long code fences", () => {
  // A 4+-backtick block containing a lone ``` line is one code block; the span
  // parser must close on the same fence length or its block count diverges and
  // selection/proposal anchoring drifts.
  const md = "Before.\n\n````\nline1\n```\nline2\n````\n\nAfter.\n";
  assert.equal(getMarkdownBlockLineSpans(md).length, parseMarkdownBlocks(md).length);
});

test("block line spans treat an empty list item as an empty-text block, not a paragraph", () => {
  const md = "Intro.\n\n- \n\nOutro.\n";
  const spans = getMarkdownBlockLineSpans(md);
  assert.equal(spans.length, parseMarkdownBlocks(md).length);
  // The middle block is an empty list item: its text span is empty, aligned with
  // the parsed empty block — not the whole "- " line.
  assert.equal(md.slice(spans[1].textStart, spans[1].textEnd), "");
});

test("mixed list types are separated by a blank line and round-trip as distinct lists", () => {
  const md = serializeMarkdownBlocks([
    { id: "block-0", type: "ordered-list", marker: "1", text: "one" },
    { id: "block-1", type: "unordered-list", text: "two" }
  ]);
  assert.match(md, /1\. one\n\n- two/);
  const reparsed = parseMarkdownBlocks(md);
  assert.equal(reparsed.length, 2);
  assert.equal(reparsed[0].type, "ordered-list");
  assert.equal(reparsed[1].type, "unordered-list");
});

test("same-type list items stay tight (single newline)", () => {
  const md = serializeMarkdownBlocks([
    { id: "block-0", type: "unordered-list", text: "one" },
    { id: "block-1", type: "unordered-list", text: "two" }
  ]);
  assert.equal(md, "- one\n- two\n");
});

test("block source ranges retain line endings, whitespace and full fences", () => {
  const raw = ["# Draft", "An opening\r\nline.", "* [x] Done", "> Note", "-----",
    "| left | right |\r\n| :--- | ---: |\r\n| A | B |", "````ts\r\n```\r\n````", "```\r\nunclosed"];
  const ranges = [];
  const markdown = "\r\n" + raw.join("\r\n\r\n");
  const blocks = parseMarkdownBlocks(markdown, ranges);
  assert.equal(ranges.length, blocks.length);
  assert.deepEqual(ranges.map(({ start, end }) => markdown.slice(start, end)), raw);
});

test("reconciliation of duplicate blocks takes the closest unused match, preferring the earlier tie", () => {
  const previous = parseMarkdownBlocks("Echo\n\nOther\n\nEcho\n\n# Heading\n\nEcho");
  const next = parseMarkdownBlocks("Other\n\nEcho\n\n# Heading\n\nEcho\n\nEdited\n\nNew");
  const result = reconcileBlockIds(previous, next, () => "fresh");
  assert.deepEqual(result.map(block => block.id), ["block-1", "block-0", "block-3", "block-2", "block-4", "fresh"]);
});

test("removing a heading marker between adjacent lines keeps three separate paragraphs", () => {
  const next = updateMarkdownBlockShape("Before\n## Title\nAfter\n", "block-1", { type: "paragraph" });
  assert.equal(next, "Before\n\nTitle\n\nAfter\n");
});

test("moving blocks and editing tables preserve untouched source syntax", async () => {
  const { moveMarkdownBlock, withTableRowAdded, withTableColumnRemoved } = await import("../src/document.ts");
  const tail = "\r\n\r\n\r\n* one\r\n* two\r\n\r\nTitle  \r\nnext line\r\n";
  assert.equal(
    moveMarkdownBlock("First\r\n\r\nSecond" + tail, "block-0", "block-1", "after"),
    "Second\r\n\r\nFirst" + tail
  );
  const table = "| A | B | C |\n| :--- | ---: | :---: |\n| a | b | c |";
  assert.match(withTableRowAdded(table), /:--- \| ---: \| :---:/);
  assert.match(withTableColumnRemoved(table, 1), /:--- \| :---:/);
});

test("incremental parsing agrees with a fresh parse through mixed structural edits", async () => {
  const { parseEditorSource } = await import("../src/editorSource.ts");
  let serial = 0;
  const mint = () => "new-" + serial++;
  let text = Array.from({ length: 60 }, (_, i) => "Paragraph " + i).join("\r\n\r\n");
  let source = parseEditorSource(text, null, mint);
  const edits = [
    "A\n\nnew",
    "* list\n- next",
    "## Heading",
    "> a\r\n\r\nb",
    "📝",
    "| A | B |\n| --- | --- |",
    "",
    "same\n\nsame",
    "\n",
    "\r\n",
    "---",
    "[a](b)",
    "\n\n",
    "\u200b",
    "\n\n```js\ncode\n```\n"
  ];
  for (let i = 0; i < 90; i++) {
    const at = (i * 97 + 20) % text.length;
    text = text.slice(0, at) + edits[i % edits.length] + text.slice(at + (i % 8));
    source = parseEditorSource(text, source, mint);
    const ranges = [];
    const blocks = parseMarkdownBlocks(text, ranges);
    assert.deepEqual(source.ranges, ranges);
    assert.deepEqual(
      source.blocks.map((block, index) => ({ ...block, id: blocks[index]?.id })),
      blocks
    );
    assert.equal(new Set(source.blocks.map((b) => b.id)).size, blocks.length);
  }
});

test("editing a paragraph reuses the rest of a long document", async () => {
  const { parseEditorSource } = await import("../src/editorSource.ts");
  const markdown = Array.from({ length: 2000 }, (_, i) => "Paragraph " + i).join("\n\n");
  const original = parseEditorSource(markdown, null, () => "new");
  const edited = parseEditorSource(markdown.replace("Paragraph 1000", "Changed"), original, () => "new");
  assert.equal(edited.blocks[1000].text, "Changed");
  assert.equal(edited.blocks[1000].id, original.blocks[1000].id);
  assert.equal(edited.blocks.filter((block, i) => block === original.blocks[i]).length, 1999);
  assert.equal(edited.markdown.slice(edited.ranges[1999].start), "Paragraph 1999");
});
