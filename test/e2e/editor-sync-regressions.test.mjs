import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import test from "node:test";

import {
  browserTest,
  disableToneSetup,
  evaluate,
  jsonRequest,
  insertText,
  makeMarkdownDoc,
  navigate,
  press,
  removeTempDir,
  startSkribeServer,
  waitFor,
  waitForFileText
} from "./helpers.mjs";

// These exercise the "edit doesn't show until you click elsewhere" class of
// bugs: structural commits (paste, delete, shape change) must force the live
// contentEditable blocks to repaint instead of leaving stale DOM behind.
async function withApp(t, markdown, callback) {
  const browser = await browserTest(t);
  if (!browser) return;

  const { rootDir, markdownPath } = await makeMarkdownDoc("draft.md", markdown);
  const server = await startSkribeServer(markdownPath);

  try {
    await disableToneSetup(server.baseUrl);
    await navigate(browser.cdp, server.baseUrl);
    await callback({ browser, server, markdownPath });
  } finally {
    await browser.stop();
    await server.stop();
    await removeTempDir(rootDir);
  }
}

function placeCaretAtEnd(cdp, blockId) {
  return evaluate(
    cdp,
    `(() => {
      const block = document.querySelector('[data-block-id="${blockId}"]');
      if (!block) return false;
      block.focus();
      const range = document.createRange();
      range.selectNodeContents(block);
      range.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    })()`
  );
}

// Real browsers replace/split the text nodes inside a contentEditable as you
// type, detaching the exact DOM node React holds a reference to in its fiber.
// After that, React's text updates write to the now-detached node and never
// reach the screen — which is why structural edits (paste/delete) looked stale
// until a click forced a full remount. Reproduce that divergence deterministically
// by swapping a block's text node for an equivalent fresh one, out of React's
// knowledge. CDP's insertText keeps a single clean text node, so without this the
// scripted scenario never exercises the bug.
function divergeBlockTextNode(cdp, blockId) {
  return evaluate(
    cdp,
    `(() => {
      const block = document.querySelector('[data-block-id="${blockId}"]');
      if (!block) return false;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const node = walker.nextNode();
      if (!node) return false;
      node.parentNode.replaceChild(document.createTextNode(node.textContent), node);
      return true;
    })()`
  );
}

function dispatchMarkdownPaste(cdp, text) {
  return evaluate(
    cdp,
    `(() => {
      const data = new DataTransfer();
      data.setData('text/plain', ${JSON.stringify(text)});
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: data });
      document.querySelector('.markdown-canvas').dispatchEvent(event);
      return event.defaultPrevented;
    })()`
  );
}

function editableDocumentText(cdp) {
  return evaluate(cdp, "document.querySelector('.editable-document')?.innerText || ''");
}

function countOccurrences(haystack, needle) {
  return haystack.split(needle).length - 1;
}

test("pasting into a populated paragraph renders the new blocks without clicking away", async (t) => {
  await withApp(
    t,
    "# Draft\n\nFirst paragraph.\n\nLast paragraph.\n",
    async ({ browser, markdownPath }) => {
      assert.equal(await placeCaretAtEnd(browser.cdp, "block-1"), true);
      // Detach the trailing block's text node so it will be reused, post-paste,
      // for different content while React's fiber points at a stale node.
      assert.equal(await divergeBlockTextNode(browser.cdp, "block-2"), true);
      assert.equal(await dispatchMarkdownPaste(browser.cdp, "Inserted one.\n\nInserted two."), true);

      // The saved markdown confirms the model updated...
      await waitForFileText(markdownPath, /Inserted two\./);

      // ...and the live editor must show the pasted blocks immediately, with no
      // intervening click. On the stale-DOM bug the reused blocks keep their old
      // text, so "Inserted one." never appears and "Last paragraph." duplicates.
      await waitFor(
        browser.cdp,
        "(document.querySelector('.editable-document')?.innerText || '').includes('Inserted one.')"
      );

      const text = await editableDocumentText(browser.cdp);
      assert.equal(countOccurrences(text, "Inserted one."), 1, `pasted block missing/duplicated: ${JSON.stringify(text)}`);
      assert.equal(countOccurrences(text, "Inserted two."), 1, `pasted block missing/duplicated: ${JSON.stringify(text)}`);
      assert.equal(countOccurrences(text, "First paragraph."), 1, `original block lost/duplicated: ${JSON.stringify(text)}`);
      assert.equal(countOccurrences(text, "Last paragraph."), 1, `trailing block lost/duplicated: ${JSON.stringify(text)}`);
    }
  );
});

test("deleting a middle block removes its content immediately, not just its slot", async (t) => {
  await withApp(
    t,
    "# Draft\n\nAlpha block.\n\nBeta block.\n\nGamma block.\n",
    async ({ browser }) => {
      // Detach text nodes on the blocks that will be reused (shifted up) after the
      // delete, so React's fibers point at stale nodes — the real-world condition.
      assert.equal(await divergeBlockTextNode(browser.cdp, "block-2"), true);
      assert.equal(await divergeBlockTextNode(browser.cdp, "block-3"), true);

      // Delete the first paragraph (block-1 = "Alpha block.") via its control, so
      // every later block shifts up into a reused (diverged) node.
      const clicked = await evaluate(
        browser.cdp,
        `(() => {
          const shell = document.querySelector('[data-block-shell="block-1"]');
          const button = shell?.querySelector('.block-delete-button');
          if (!button) return false;
          button.click();
          return true;
        })()`
      );
      assert.equal(clicked, true);

      await waitFor(
        browser.cdp,
        "fetch('/api/document').then((response) => response.json()).then((doc) => !doc.markdown.includes('Alpha block.') && doc.markdown.includes('Gamma block.'))"
      );

      // The live editor must drop "Alpha block." right away and repaint the
      // shifted-up siblings; the bug left the deleted text rendered in a reused
      // node, and the diverged siblings stale, until the next click.
      await waitFor(
        browser.cdp,
        "!(document.querySelector('.editable-document')?.innerText || '').includes('Alpha block.')"
      );

      const text = await editableDocumentText(browser.cdp);
      assert.equal(countOccurrences(text, "Alpha block."), 0, `deleted block still rendered: ${JSON.stringify(text)}`);
      assert.equal(countOccurrences(text, "Beta block."), 1, `sibling lost/duplicated: ${JSON.stringify(text)}`);
      assert.equal(countOccurrences(text, "Gamma block."), 1, `sibling lost/duplicated: ${JSON.stringify(text)}`);
    }
  );
});

test("a heading converted to a paragraph stays a paragraph after the live-edit debounce", async (t) => {
  await withApp(
    t,
    "# Draft\n\n## Heading line\n\nBody paragraph.\n",
    async ({ browser, markdownPath }) => {
      // Type into the heading to arm the 1200ms live-edit debounce, then convert
      // the block to a plain paragraph with Ctrl+Alt+0.
      await placeCaretAtEnd(browser.cdp, "block-1");
      await evaluate(
        browser.cdp,
        `(() => {
          const block = document.querySelector('[data-block-id="block-1"]');
          block.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '!' }));
          return true;
        })()`
      );
      await press(browser.cdp, "0", { ctrlKey: true, altKey: true, code: "Digit0", keyCode: 48 });

      // Immediately it should be a paragraph.
      await waitFor(
        browser.cdp,
        "document.querySelector('[data-block-id=\"block-1\"]')?.tagName === 'P'"
      );

      // Wait past the debounce window: the stale timer must NOT resurrect the
      // heading by re-serializing the old block type.
      await new Promise((resolve) => setTimeout(resolve, 1600));

      const stillParagraph = await evaluate(
        browser.cdp,
        "document.querySelector('[data-block-id=\"block-1\"]')?.tagName === 'P'"
      );
      assert.equal(stillParagraph, true, "block reverted to a heading in the DOM");

      const saved = await readFile(markdownPath, "utf8");
      assert.doesNotMatch(saved, /^##\s/m, `heading prefix reappeared in saved markdown: ${JSON.stringify(saved)}`);
    }
  );
});

test("a remote document edit repaints the live editor without a click", async (t) => {
  await withApp(t, "# Draft\n\nOriginal body.\n", async ({ browser, server }) => {
    await waitFor(
      browser.cdp,
      "(document.querySelector('.editable-document')?.innerText || '').includes('Original body.')"
    );

    // Wait for the app's EventSource to actually open (the app flags it on the
    // <html> element) before broadcasting, so the remote edit below can't be
    // missed by a not-yet-open stream — and we don't race a fixed delay.
    await waitFor(browser.cdp, "document.documentElement.dataset.eventsConnected === 'true'");

    // Focus the block and detach its text node (as real editing does), so a
    // remote edit lands on a reused node whose React fiber is stale.
    await placeCaretAtEnd(browser.cdp, "block-1");
    assert.equal(await divergeBlockTextNode(browser.cdp, "block-1"), true);

    // Another client (the API) replaces the document; the open editor receives it
    // over SSE and must repaint, not keep showing the old body until a click.
    const current = await jsonRequest(server.baseUrl, "/api/document");
    const put = await jsonRequest(server.baseUrl, "/api/document", {
      method: "PUT",
      body: JSON.stringify({
        markdown: "# Draft\n\nRemote replaced body.\n",
        baseUpdatedAt: current.payload.review.updatedAt,
        review: { ...current.payload.review, updatedAt: new Date().toISOString() }
      })
    });
    assert.equal(put.response.ok, true);

    await waitFor(
      browser.cdp,
      "(document.querySelector('.editable-document')?.innerText || '').includes('Remote replaced body.')"
    );
    const text = await editableDocumentText(browser.cdp);
    assert.equal(countOccurrences(text, "Original body."), 0, `stale body still rendered: ${JSON.stringify(text)}`);
  });
});

test("typing and saving leave untouched source and unrelated DOM nodes intact", async (t) => {
  const tail = "\r\n\r\n\r\n* one\r\n* two\r\n\r\n<https://example.org>\r\n\r\n| A | B |\r\n| :--- | ---: |\r\n| 1 | 2 |\r\n";
  await withApp(t, "Text" + tail, async ({ browser: { cdp }, markdownPath }) => {
    await evaluate(cdp, "window.original = document.querySelector('table'); true");
    await placeCaretAtEnd(cdp, "block-0");
    await insertText(cdp, " edited");
    await press(cdp, "s", { ctrlKey: true, code: "KeyS", keyCode: 83 });
    await waitFor(cdp, "Boolean(document.querySelector('.save-pill.is-saved'))");
    assert.equal(await readFile(markdownPath, "utf8"), "Text edited" + tail);
    await press(cdp, "Enter", { keyCode: 13 });
    assert.equal(await evaluate(cdp, "window.original.isConnected"), true);
    await insertText(cdp, "New paragraph");
    await waitForFileText(markdownPath, /New paragraph/);
    assert.equal(await readFile(markdownPath, "utf8"), "Text edited\r\n\r\nNew paragraph" + tail);
  });
});

test("a failed save keeps the live draft and retries when the browser comes online", async (t) => {
  await withApp(t, "Start\n", async ({ browser: { cdp }, markdownPath }) => {
    await placeCaretAtEnd(cdp, "block-0");
    await evaluate(cdp, `(() => {
      const real = window.fetch;
      window.fetch = (url, init) => {
        if (url === '/api/document' && init?.method === 'PUT') {
          window.fetch = real;
          return Promise.reject(new TypeError("offline"));
        }
        return real(url, init);
      };
    })()`);
    await insertText(cdp, " here");
    await waitFor(cdp, "Boolean(document.querySelector('.save-pill.is-error'))");
    assert.equal(await readFile(markdownPath, "utf8"), "Start\n");
    await evaluate(cdp, "window.dispatchEvent(new Event('online'))");
    await waitFor(cdp, "Boolean(document.querySelector('.save-pill.is-saved'))");
    assert.equal(await readFile(markdownPath, "utf8"), "Start here\n");
    assert.equal(await evaluate(cdp, "document.activeElement.textContent"), "Start here");
  });
});

test("a remote edit during the typing debounce cannot replace or overwrite either draft", async (t) => {
  await withApp(t, "Start\n", async ({ browser: { cdp }, markdownPath, server }) => {
    await waitFor(cdp, "document.documentElement.dataset.eventsConnected === 'true'");
    const { payload: initial } = await jsonRequest(server.baseUrl, "/api/document");
    await placeCaretAtEnd(cdp, "block-0");
    await insertText(cdp, " local");
    const remote = await jsonRequest(server.baseUrl, "/api/document", {
      method: "PUT",
      body: JSON.stringify({ markdown: "Remote\n", review: initial.review })
    });
    assert.ok(remote.response.ok);
    await waitFor(cdp, "Boolean(document.querySelector('.save-pill.is-error'))");
    assert.equal(await evaluate(cdp, "document.activeElement.textContent"), "Start local");
    assert.equal(await readFile(markdownPath, "utf8"), "Remote\n");
  });
});

test("a slow first save cannot repaint or drop a later edit", async (t) => {
  await withApp(t, "Start\n", async ({ browser: { cdp }, markdownPath }) => {
    await waitFor(cdp, "document.documentElement.dataset.eventsConnected === 'true'");
    await placeCaretAtEnd(cdp, "block-0");
    await evaluate(cdp, `(() => {
      const real = window.fetch;
      window.writes = 0;
      window.fetch = async (url, init) => {
        if (url === '/api/document' && init?.method === 'PUT' && ++window.writes === 1) {
          await new Promise(resolve => { window.releaseFirst = resolve; });
        }
        return real(url, init);
      };
    })()`);
    await insertText(cdp, " first");
    await waitFor(cdp, "window.writes === 1");
    await insertText(cdp, " second");
    await press(cdp, "s", { ctrlKey: true, code: "KeyS", keyCode: 83 });
    assert.equal(await evaluate(cdp, "window.writes"), 1);
    await evaluate(cdp, "window.releaseFirst()");
    await waitFor(cdp, "window.writes === 2 && Boolean(document.querySelector('.save-pill.is-saved'))");
    assert.equal(await readFile(markdownPath, "utf8"), "Start first second\n");
    assert.equal(await evaluate(cdp, "document.activeElement.textContent"), "Start first second");
  });
});

// Model a tab going away without a chance to flush, using a real navigation
// and a blocked transport. The new page has none of the old JS state.
async function forceReload(cdp, baseUrl) {
  // Accept Chromium's leave-page warning. The network is still blocked.
  void cdp.once("Page.javascriptDialogOpening").then(() =>
    cdp.send("Page.handleJavaScriptDialog", { accept: true })
  );
  await navigate(cdp, baseUrl);
  await waitFor(cdp, "Boolean(document.querySelector('.recovery-dialog'))");
  return evaluate(cdp, "document.querySelector('.recovery-dialog textarea').value");
}

const backupCount = "Object.keys(localStorage).filter(k => k.startsWith('skribe:unsaved:v1:')).length";

test("an interrupted edit before autosave can be restored after a reload", async (t) => {
  await withApp(t, "Start\n", async ({ browser: { cdp }, server, markdownPath }) => {
    await placeCaretAtEnd(cdp, "block-0");
    await evaluate(cdp, "window.fetch = () => new Promise(() => {}); true");
    await insertText(cdp, " café 📝");
    assert.equal(await evaluate(cdp, backupCount), 1);
    assert.equal(await forceReload(cdp, server.baseUrl), "Start café 📝\n");
    assert.equal(await readFile(markdownPath, "utf8"), "Start\n");
    await evaluate(cdp, "document.querySelector('.recovery-dialog .primary-button').click()");
    await waitFor(cdp, "Boolean(document.querySelector('.save-pill.is-saved')) && !document.querySelector('.recovery-dialog')");
    assert.equal(await readFile(markdownPath, "utf8"), "Start café 📝\n");
    assert.equal(await evaluate(cdp, backupCount), 0);
    await navigate(cdp, server.baseUrl);
    assert.equal(await evaluate(cdp, "document.querySelector('[data-block-id]').textContent"), "Start café 📝");
  });
});

test("a save failure followed by reload keeps the local copy separate from newer disk text", async (t) => {
  await withApp(t, "Start\n", async ({ browser: { cdp }, server, markdownPath }) => {
    await placeCaretAtEnd(cdp, "block-0");
    await evaluate(cdp, "window.fetch = () => Promise.reject(new Error('offline')); true");
    await insertText(cdp, " local");
    await waitFor(cdp, "Boolean(document.querySelector('.save-pill.is-error'))");
    await writeFile(markdownPath, "Edited elsewhere\n");
    assert.equal(await forceReload(cdp, server.baseUrl), "Start local\n");
    assert.equal(await evaluate(cdp, "document.querySelector('[data-block-id]').textContent"), "Edited elsewhere");
    await evaluate(cdp, "document.querySelector('.recovery-dialog .ghost-button').click()");
    assert.equal(await evaluate(cdp, backupCount), 1);
    assert.equal(await readFile(markdownPath, "utf8"), "Edited elsewhere\n");
  });
});

test("an unavailable recovery store does not prevent a file save", async (t) => {
  await withApp(t, "Start\n", async ({ browser: { cdp }, markdownPath }) => {
    await placeCaretAtEnd(cdp, "block-0");
    await evaluate(cdp, "Storage.prototype.setItem = () => {throw new DOMException('QuotaExceededError')}; true");
    await insertText(cdp, " here");
    await waitFor(cdp, "document.querySelector('.toast')?.textContent.includes('recovery unavailable')");
    await waitFor(cdp, "Boolean(document.querySelector('.save-pill.is-saved'))");
    assert.equal(await readFile(markdownPath, "utf8"), "Start here\n");
  });
});

test("undo cannot rewind another writer's saved text or conversation", async (t) => {
  await withApp(t, "Opening\n", async ({ browser: { cdp }, server, markdownPath }) => {
    await placeCaretAtEnd(cdp, "block-0");
    await insertText(cdp, " from A");
    await waitForFileText(markdownPath, /from A/);
    await waitFor(cdp, "!!document.querySelector('.save-pill.is-saved')");
    const get = async () => (await jsonRequest(server.baseUrl, "/api/document")).payload;
    const a = await get();
    const markdown = "Opening from A, then B\n";
    const review = {
      ...a.review,
      chat: [{ id: "b", author: "human", body: "B comment", createdAt: new Date().toISOString() }]
    };
    await jsonRequest(server.baseUrl, "/api/document", {
      method: "PUT",
      body: JSON.stringify({ markdown, review, baseUpdatedAt: a.review.updatedAt })
    });
    await waitFor(cdp, "document.querySelector('[data-block-id]').textContent.includes('then B')");
    await placeCaretAtEnd(cdp, "block-0");
    await press(cdp, "z", { ctrlKey: true, code: "KeyZ", keyCode: 90 });
    await press(cdp, "s", { ctrlKey: true, code: "KeyS", keyCode: 83 });
    await waitFor(cdp, "!!document.querySelector('.save-pill.is-saved')");
    assert.equal(await readFile(markdownPath, "utf8"), markdown);
    assert.equal((await get()).review.chat.length, 1);
  });
});

test("a review-only agent reply arriving between Enter and save preserves both changes", async (t) => {
  await withApp(t, "Opening\n", async ({ browser: { cdp }, server, markdownPath }) => {
    await waitFor(cdp, "document.documentElement.dataset.eventsConnected === 'true'");
    await evaluate(
      cdp,
      `(() => {
      const original = window.fetch;
      window.fetch = async (url, init) => {
        if (init?.method === "PUT" && url === "/api/document") {
          await new Promise(resolve => { window.sendNow = resolve; });
          window.fetch = original;
        }
        return original(url,init);
      };
    })()`
    );
    await placeCaretAtEnd(cdp, "block-0");
    await insertText(cdp, " from A");
    await press(cdp, "Enter", { keyCode: 13 });
    await waitFor(cdp, "!!window.sendNow");
    await jsonRequest(server.baseUrl, "/api/agent/message", {
      method: "POST",
      body: JSON.stringify({ source: "chat", body: "Summary please" })
    });
    await waitFor(cdp, "fetch('/api/document').then(r=>r.json()).then(doc=>doc.review.chat.length === 1)");
    await evaluate(cdp, "window.sendNow(); true");
    await waitFor(cdp, "!document.querySelector('.save-pill.is-saving')");
    assert.equal(await evaluate(cdp, "!!document.querySelector('.save-pill.is-saved')"), true);
    const saved = await readFile(markdownPath, "utf8");
    assert.match(saved, /Opening from A/);
    assert.doesNotMatch(saved, /\u200b/);
    assert.equal((await jsonRequest(server.baseUrl, "/api/document")).payload.review.chat.length, 1);
  });
});

test("input method pre-edit stays off disk until the candidate is committed", async (t) => {
  await withApp(t, "Opening\n", async ({ browser: { cdp }, markdownPath }) => {
    await placeCaretAtEnd(cdp, "block-0");
    await cdp.send("Input.imeSetComposition", { text: "nihao", selectionStart: 5, selectionEnd: 5 });
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.equal(await readFile(markdownPath, "utf8"), "Opening\n");
    await insertText(cdp, "你好");
    assert.equal(await waitForFileText(markdownPath, /Opening你好/), "Opening你好\n");
  });
});

test("a long draft journals only the changed paragraph and recovers the last keystroke", async (t) => {
  const original = "Opening\n\n" + "Untouched paragraph.\n\n".repeat(1500);
  await withApp(t, original, async ({ browser: { cdp }, server }) => {
    await placeCaretAtEnd(cdp, "block-0");
    await evaluate(
      cdp,
      `(() => {
      window.fetch = () => new Promise(() => {});
      window.sizes = [];
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        window.sizes.push(value.length);
        return write.call(this, key, value);
      };
    })()`
    );
    for (const ch of " abcdef") await insertText(cdp, ch);
    const sizes = await evaluate(cdp, "window.sizes");
    assert.ok(sizes.length >= 7);
    assert.equal(await evaluate(cdp, "document.querySelectorAll('[data-block-id]').length"), 1501);
    assert.ok(await evaluate(cdp, "document.querySelectorAll('.editable-block-controls').length < 300"));
    assert.ok(
      sizes.slice(1).every((size) => size < 512),
      sizes.join(",")
    );
    assert.equal(await forceReload(cdp, server.baseUrl), original.replace("Opening", "Opening abcdef"));
  });
});

test("paste uses source offsets in a CRLF file", async (t) => {
  await withApp(t, "Intro\r\n\r\nABCDEF\r\n", async ({ browser: { cdp }, markdownPath }) => {
    await placeCaretAtEnd(cdp, "block-1");
    await evaluate(
      cdp,
      `(() => {
      const data = new DataTransfer();
      data.setData("text/markdown","**new**");
      const event = new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:data});
      document.activeElement.dispatchEvent(event);
    })()`
    );
    assert.equal(await waitForFileText(markdownPath, /new/), "Intro\r\n\r\nABCDEF**new**\r\n");
  });
});

test("declining a pending proposal preserves all 21 subsequent line edits on disk", async (t) => {
  const lines = Array.from({ length: 60 }, (_, i) => `Line ${i}\n`);
  const originalMarkdown = lines.join("");
  await withApp(t, originalMarkdown, async ({ browser: { cdp }, server, markdownPath }) => {
    const proposal = {
      id: "p",
      title: "Update first line",
      summary: "Change one line",
      author: "agent",
      source: "chat",
      originalMarkdown,
      replacementMarkdown: "Agent line\n" + lines.slice(1).join(""),
      status: "open",
      createdAt: new Date().toISOString()
    };
    const current = (await jsonRequest(server.baseUrl, "/api/document")).payload;
    const manual = lines.map((line, i) => (i > 0 && i <= 21 ? `Manual ${i}\n` : line)).join("");
    const result = await jsonRequest(server.baseUrl, "/api/document", {
      method: "PUT",
      body: JSON.stringify({
        markdown: manual,
        baseUpdatedAt: current.review.updatedAt,
        review: { ...current.review, proposals: [proposal] }
      })
    });
    assert.equal(result.response.status, 200);
    await waitFor(cdp, "!!document.querySelector('.inline-proposal-review-bar .ghost-button')");
    await evaluate(cdp, "document.querySelector('.inline-proposal-review-bar .ghost-button').click();true");
    await waitFor(cdp, "fetch('/api/document').then(r=>r.json()).then(d=>d.review.proposals[0].status==='rejected')");
    assert.equal(await readFile(markdownPath, "utf8"), manual);
  });
});

test("a lost HTTP response cannot strand edits made after the server saved", async (t) => {
  await withApp(t, "Draft\n", async ({ browser: { cdp }, markdownPath }) => {
    await waitFor(cdp, "document.documentElement.dataset.eventsConnected === 'true'");
    await placeCaretAtEnd(cdp, "block-0");
    await evaluate(
      cdp,
      `(() => {
      const real = window.fetch;
      window.fetch = async (url, init) => {
        if (init?.method !== "PUT" || url !== "/api/document") return real(url, init);
        window.fetch = real;
        await real(url, init);
        window.responseLost = true;
        throw new TypeError("response lost");
      };
    })()`
    );
    await insertText(cdp, " one");
    await waitFor(cdp, "window.responseLost");
    await insertText(cdp, " two");
    await press(cdp, "s", { ctrlKey: true, code: "KeyS", keyCode: 83 });
    await waitFor(cdp, "!document.querySelector('.save-pill.is-saving')");
    assert.equal(await readFile(markdownPath, "utf8"), "Draft one two\n");
  });
});

test("external saves refresh an idle tab but never overwrite a local edit", async (t) => {
  await withApp(t, "Original\n", async ({ browser: { cdp }, markdownPath }) => {
    await waitFor(cdp, "document.documentElement.dataset.eventsConnected === 'true'");
    await writeFile(markdownPath, "From disk\n");
    await waitFor(cdp, "document.querySelector('[data-block-id]').textContent === 'From disk'");
    await placeCaretAtEnd(cdp, "block-0");
    await insertText(cdp, " and browser");
    await writeFile(markdownPath, "New external edit\n");
    await waitFor(cdp, "!!document.querySelector('.save-pill.is-error')");
    assert.equal(await evaluate(cdp, "document.activeElement.textContent"), "From disk and browser");
    assert.equal(await readFile(markdownPath, "utf8"), "New external edit\n");
    assert.equal(await evaluate(cdp, backupCount), 1);
  });
});

test("pagehide sends small text saves with keepalive and leaves review data on the server", async (t) => {
  await withApp(t, "Draft\n", async ({ browser: { cdp }, markdownPath }) => {
    await placeCaretAtEnd(cdp, "block-0");
    await evaluate(
      cdp,
      `(() => {
      const real = window.fetch;
      window.fetch = (url, init) => {
        if (url === "/api/document" && init?.method === "PUT") {
          window.lastWrite = { keepalive: init.keepalive, ...JSON.parse(init.body) };
        }
        return real(url, init);
      };
    })()`
    );
    await insertText(cdp, " now");
    await evaluate(cdp, "window.dispatchEvent(new Event('pagehide'))");
    const body = await evaluate(cdp, "window.lastWrite");
    assert.equal(body.keepalive, true);
    assert.equal(body.review, undefined);
    assert.equal(body.markdown, "Draft now\n");
    assert.equal(await waitForFileText(markdownPath, /now/), body.markdown);
  });
});

test("a local server restart retries unsaved text without an online event", async (t) => {
  await withApp(t, "Draft\n", async ({ browser: { cdp }, server, markdownPath }) => {
    await waitFor(cdp, "document.documentElement.dataset.eventsConnected === 'true'");
    const port = Number(new URL(server.baseUrl).port);
    const exited = new Promise((resolve) => server.child.once("exit", resolve));
    server.child.kill("SIGTERM");
    assert.equal(await exited, 0);
    await placeCaretAtEnd(cdp, "block-0");
    await insertText(cdp, " through restart");
    await waitFor(cdp, "!!document.querySelector('.save-pill.is-error')");
    assert.equal(await evaluate(cdp, backupCount), 1);
    const restarted = await startSkribeServer(markdownPath, {
      port,
      env: { SKRIBE_CONFIG_DIR: server.configDir, SKRIBE_DATA_DIR: server.dataDir }
    });
    try {
      await waitFor(cdp, "!!document.querySelector('.save-pill.is-saved')", 12000);
      assert.equal(await readFile(markdownPath, "utf8"), "Draft through restart\n");
      assert.equal(await evaluate(cdp, backupCount), 0);
    } finally {
      await restarted.stop();
    }
  });
});

test("rich text keeps inline emphasis and excludes clipboard style and script text", async (t) => {
  await withApp(t, "Draft\n", async ({ browser: { cdp }, markdownPath }) => {
    await placeCaretAtEnd(cdp, "block-0");
    await evaluate(
      cdp,
      `(() => {
      const el = document.activeElement;
      el.innerHTML = 'Draft <style>ignored CSS</style><span style="font-weight:700">bold</span>' +
        ' and <span style="font-style:italic">italics</span><script>ignored script</script>';
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
    })()`
    );
    assert.equal(await waitForFileText(markdownPath, /italics/), "Draft **bold** and *italics*\n");
  });
});

test("a delayed text save cannot give a queued review permission to erase a newer reply", async (t) => {
  await withApp(t, "Draft\n", async ({ browser: { cdp }, server, markdownPath }) => {
    const get = async () => (await jsonRequest(server.baseUrl, "/api/document")).payload;
    const initial = await get();
    const note = { id: "old", author: "human", body: "First", createdAt: new Date().toISOString() };
    const seed = await jsonRequest(server.baseUrl, "/api/document", {
      method: "PUT",
      body: JSON.stringify({
        markdown: initial.markdown,
        baseUpdatedAt: initial.review.updatedAt,
        review: { ...initial.review, chat: [note] }
      })
    });
    assert.equal(seed.response.status, 200);
    await evaluate(cdp, "document.querySelector('.panel-tabs button:nth-child(2)').click()");
    await waitFor(cdp, "!!document.querySelector('.chat-panel .message-bubble')");
    await evaluate(
      cdp,
      `(() => {
      window.confirm = () => true;
      const real = window.fetch;
      window.fetch = async (url, init) => {
        if (url === "/api/document" && init?.method === "PUT") {
          window.fetch = real;
          await new Promise(resolve => { window.releaseText = resolve; });
        }
        return real(url, init);
      };
    })()`
    );
    await placeCaretAtEnd(cdp, "block-0");
    await insertText(cdp, " updated");
    await waitFor(cdp, "!!window.releaseText");
    await evaluate(cdp, "document.querySelector('.chat-clear-button').click()");
    await waitFor(cdp, "!document.querySelector('.chat-panel .message-bubble')");
    await jsonRequest(server.baseUrl, "/api/agent/message", {
      method: "POST",
      body: JSON.stringify({ source: "chat", body: "Summary please" })
    });
    await waitFor(cdp, "fetch('/api/document').then(r => r.json()).then(d => d.review.chat.length === 2)");
    await evaluate(cdp, "window.releaseText(); true");
    await waitFor(cdp, "!document.querySelector('.save-pill.is-saving')");
    assert.equal(await readFile(markdownPath, "utf8"), "Draft updated\n");
    assert.equal((await get()).review.chat.at(-1)?.author, "agent");
  });
});
