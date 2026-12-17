import assert from "node:assert/strict";
import test from "node:test";

import { markdownRangeFromPlainRange, renderedMarkdownSnippet, tableCellLinkRange } from "../src/markdownRanges.ts";
import {
  buildSelectionFromMarkdownRange,
  deleteSelectionDraftFromMarkdown,
  resolveSelectionDraftRange
} from "../src/selection.ts";

test("plain text ranges over rendered links expand to the whole markdown link", () => {
  const markdown = "[Keycard.ai](https://www.keycard.ai/) is worth watching.";
  const range = markdownRangeFromPlainRange(markdown, 0, "Keycard.ai".length);

  assert.deepEqual(range, {
    start: 0,
    end: "[Keycard.ai](https://www.keycard.ai/)".length
  });
});

test("rendered markdown snippets remove formatting while preserving visible text", () => {
  assert.equal(
    renderedMarkdownSnippet("## Heading\n\n- **Keycard.ai** uses `OAuth` flows."),
    "Heading Keycard.ai uses OAuth flows."
  );
});

test("selection drafts resolve after whitespace changes around the selected text", () => {
  const markdown = "Before.\n\nTarget text with spacing.\n\nAfter.\n";
  const start = markdown.indexOf("Target");
  const draft = buildSelectionFromMarkdownRange(markdown, start, start + "Target text with spacing.".length);
  assert.ok(draft);

  const changedMarkdown = "Before.\n\nTarget text   with   spacing.\n\nAfter.\n";
  const range = resolveSelectionDraftRange(changedMarkdown, draft);

  assert.deepEqual(range, {
    start: changedMarkdown.indexOf("Target"),
    end: changedMarkdown.indexOf("Target text   with   spacing.") + "Target text   with   spacing.".length
  });
});

test("deleting a selection across blocks removes only the selected text", () => {
  const markdown = "First block start middle of first.\n\nSecond block start end of second.\n\nThird untouched.\n";
  const start = markdown.indexOf("middle of first");
  const end = markdown.indexOf("end of second.") + "end of second.".length;
  const draft = buildSelectionFromMarkdownRange(markdown, start, end);
  assert.ok(draft);

  const nextMarkdown = deleteSelectionDraftFromMarkdown(markdown, draft);

  assert.equal(nextMarkdown, "First block start\n\nThird untouched.\n");
});

test("deleting an entire selected block removes the block without leaving an empty placeholder", () => {
  const markdown = "Keep before.\n\nDelete this block.\n\nKeep after.\n";
  const start = markdown.indexOf("Delete this block.");
  const end = start + "Delete this block.".length;
  const draft = buildSelectionFromMarkdownRange(markdown, start, end);
  assert.ok(draft);

  const nextMarkdown = deleteSelectionDraftFromMarkdown(markdown, draft);

  assert.equal(nextMarkdown, "Keep before.\n\nKeep after.\n");
});

test("repeated anchors use surrounding words after shifts and reject ambiguous replacements", () => {
  const original = "Paris: Open daily.\n\nOxford: Open daily.\n";
  const start = original.lastIndexOf("Open daily.");
  const draft = buildSelectionFromMarkdownRange(original, start, start + 11);
  const edited = "Schedule for this winter season. " + original;
  assert.equal(resolveSelectionDraftRange(edited, draft).start, edited.lastIndexOf("Open daily."));
  assert.equal(resolveSelectionDraftRange("Open daily.\n\nOpen daily.", { ...draft, prefix: "", suffix: "" }), null);
  assert.equal(deleteSelectionDraftFromMarkdown(edited, draft), edited.replace("Oxford: Open daily.", "Oxford:"));
});

test("deletion keeps partially selected heading markers and adjacent code fences intact", () => {
  function remove(markdown, selected) {
    const start = markdown.indexOf(selected);
    const draft = buildSelectionFromMarkdownRange(markdown, start, start + selected.length);
    return deleteSelectionDraftFromMarkdown(markdown, draft);
  }
  assert.equal(remove("## Old heading\n", "Old "), "## heading\n");
  const code = "```js\r\nalert(1);\r\n```";
  assert.equal(remove(code + "\r\n\r\nDelete me\r\n", "Delete me"), code + "\r\n");
  assert.equal(remove(code + "\r\n\r\nKeep me\r\n", "alert(1);"), "Keep me\r\n");
});

test("table link offsets stay within the selected cell even when a label repeats", () => {
  const markdown = "| A | B |\n| --- | --- |\n| N/A | N/A |\n| N/A | N/A N/A |";
  const start = markdown.lastIndexOf("N/A");
  assert.deepEqual(tableCellLinkRange(markdown, 2, 1, 4, "N/A"), { start, end: start + 3 });
  assert.equal(tableCellLinkRange(markdown, 2, 1, 20, "N/A"), null);
  assert.equal(tableCellLinkRange(markdown, 2, 0, 0, "B"), null);
  assert.equal(tableCellLinkRange(markdown, 3, 0, 0, "N/A"), null);
});

test("table links recover a unique shifted label and replace an existing link as a whole", () => {
  const markdown = "A | B\n--- | ---\nOne | 📝 A \\| B [Link](https://old.test) here";
  const start = markdown.indexOf("[Link]");
  const end = markdown.indexOf(" here");
  assert.deepEqual(tableCellLinkRange(markdown, 1, 1, 80, "Link"), { start, end });
  assert.equal(tableCellLinkRange(markdown, 1, 1, 80, "ink"), null);
  assert.equal(tableCellLinkRange("A | B\n--- | ---\nX | a![icon](pic.png)b", 1, 1, 0, "ab"), null);
});

test("table offsets count literal markers exactly as rendered before repeated text", () => {
  for (const [source, visible] of [
    ["`a__`", "a__"],
    ["`*x* ~~y~~`", "*x* ~~y~~"],
    ["**a__**", "a__"],
    ["_a**_", "a**"],
    ["a**", "a**"],
    ["[a__](https://example.com)", "a__"],
    ["[a](other:scheme)", "[a](other:scheme)"],
    ["![a](icon.png)", ""]
  ]) {
    const markdown = "A | B\n--- | ---\n" + source + " b b | next";
    const start = markdown.indexOf("b b");
    for (const i of [0, 2]) {
      assert.deepEqual(tableCellLinkRange(markdown, 1, 0, visible.length + 1 + i, "b"),
        { start: start + i, end: start + i + 1 }, source);
    }
  }
  assert.equal(tableCellLinkRange("A | B\n--- | ---\n`b` b | next", 1, 0, 0, "b"), null);
});
