import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appThemeOptions, documentFontOptions } from "../src/settingsOptions.ts";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const css = read("../src/design-system.css");
const components = read("../src/styles.css");
const manuscript = read("../docs/paper/Manuscript.tsx");
const paper = (...args) => execFileSync(process.execPath, ["scripts/paper-editor.mjs", ...args], {
  cwd: new URL("../", import.meta.url), encoding: "utf8"
});

test("the editor imports the design system and every non-default setting has an override", () => {
  assert.ok(components.startsWith('@import "./design-system.css"'));
  for (const [name, options] of [["theme", appThemeOptions], ["document-font", documentFontOptions]]) {
    for (const { value } of options) {
      if (value !== "default") assert.ok(css.includes(`[data-${name}="${value}"]`), value);
    }
  }
});

test("Paper exports each theme with all referenced tokens and the live logo dimensions", () => {
  const workspace = paper("TestManuscript");
  assert.ok(workspace.includes("paper:components/TestManuscript"));
  assert.ok(workspace.includes("<Manuscript />"));
  const logo = css.match(/--brand-size: (\d+)px/)[1];
  assert.ok(components.includes("width: var(--brand-size)"));
  assert.ok(workspace.includes(`width: ${logo}, height: ${logo}, flexShrink: 0`));
  const references = new Set(Array.from((workspace + manuscript).matchAll(/var\((--[\w-]+)\)/g), m => m[1]));
  const palettes = new Set();
  for (const { value } of appThemeOptions) {
    const { tokens } = JSON.parse(paper("--tokens", value));
    const names = new Set(tokens.map(token => token.name));
    assert.equal(names.size, tokens.length);
    for (const ref of references) assert.ok(names.has(ref), `${value} needs ${ref}`);
    for (const token of tokens) assert.ok(token.value != null, token.name);
    palettes.add(tokens.find(token => token.name === "--canvas-oat").value);
  }
  assert.equal(palettes.size, appThemeOptions.length);
});
