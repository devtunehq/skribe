// Run against a production build with the same Chromium and machine on both revisions.
import assert from "node:assert/strict";
import { browserTest, disableToneSetup, evaluate, makeMarkdownDoc, navigate, press,
  removeTempDir, startSkribeServer, waitFor } from "../test/e2e/helpers.mjs";

const count = Number(process.argv[2] ?? 1000);
const markdown = Array.from({ length: count }, (_, i) =>
  `Paragraph ${i} about writing and reviewing a long document with **emphasis** and plain text.`
).join("\n\n") + "\n";
const { rootDir, markdownPath } = await makeMarkdownDoc("bench.md", markdown);
const server = await startSkribeServer(markdownPath);
try {
  const browser = await browserTest({ skip(reason) { throw new Error(reason); } });
  const { cdp } = browser;
  try {
    await disableToneSetup(server.baseUrl);
    await navigate(cdp, server.baseUrl);
    await waitFor(cdp, "document.documentElement.dataset.eventsConnected === 'true'");
    await evaluate(cdp, `(() => {
      const blocks = document.querySelectorAll('[data-block-id]');
      window.firstBlock = blocks[0];
      const block = blocks[Math.floor(blocks.length / 2)];
      block.focus();
      const range = document.createRange();
      range.selectNodeContents(block);
      range.collapse(false);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    })()`);
    const measure = async (label, action, repetitions) => {
      const times = [];
      for (let i = 0; i < repetitions; i++) {
        const start = performance.now();
        await action();
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      console.log(label, count, "blocks", repetitions, "samples, median ms",
        times[Math.floor(times.length / 2)].toFixed(2), "p95 ms", times[Math.floor(times.length * 0.95)].toFixed(2));
    };
    await measure("Type", async () => {
      const key = { key: "a", code: "KeyA", windowsVirtualKeyCode: 65 };
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...key, text: "a" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    }, 30);
    assert.ok(await evaluate(cdp, "document.activeElement.textContent.endsWith('a'.repeat(30))"));
    await measure("Backspace", () => press(cdp, "Backspace", { keyCode: 8 }), 20);
    assert.ok(await evaluate(cdp, "document.activeElement.textContent.endsWith('text.' + 'a'.repeat(10))"));
    await measure("Enter and type", async () => {
      await press(cdp, "Enter", { keyCode: 13 });
      await cdp.send("Input.insertText", { text: "Next" });
    }, 7);
    assert.equal(await evaluate(cdp, "document.querySelectorAll('[data-block-id]').length"), count + 7);
    console.log("First block retained", await evaluate(cdp, "window.firstBlock.isConnected"));
  } finally {
    await browser.stop();
  }
} finally {
  await server.stop();
  await removeTempDir(rootDir);
}
