// Emit Paper's write_jsx input. Keep real Lucide vectors and CSS token names
// in the design without adding a Paper dependency to the shipped editor.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as icons from "lucide-react";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/design-system.css", import.meta.url), "utf8");
function variables(selector) {
  const start = css.indexOf(selector + " {");
  if (start < 0) throw new Error(`Unknown design selector ${selector}`);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
}
const defaults = variables(":root");
function pixels(name) {
  const size = defaults[name]?.match(/^(\d+)px$/);
  if (!size) throw new Error(`Missing pixel size for ${name}`);
  return Number(size[1]);
}

if (process.argv[2] === "--tokens") {
  const theme = process.argv[3] || "default";
  const palette = theme === "default" ? defaults : variables(`.app-shell[data-theme="${theme}"]`);
  const tokens = Object.entries(defaults)
    .filter(([, value]) => /^#[a-f0-9]+$/i.test(value))
    .map(([name, value]) => ({ type: "color", name, value: palette[name] ?? value }));
  for (const name of ["--font-mono", "--font-sans"]) {
    tokens.push({ type: "fontFamily", name, value: defaults[name].split('"')[1] });
  }
  tokens.push({ type: "radius", name: "--radius", value: pixels("--radius") });
  console.log(JSON.stringify({ tokens }, null, 2));
  process.exit(0);
}

const logoSize = pixels("--brand-size");
const actionSize = pixels("--action-size");
const formatSize = pixels("--format-size");
const toolbarHeight = pixels("--toolbar-height");
const railWidth = pixels("--rail-width");
const reviewWidth = pixels("--review-width");
const ink = "var(--ink)";
const muted = "var(--slate)";
const white = "var(--paper-white)";
const black = "var(--coal)";
const mono = "var(--font-mono)";
const sans = "var(--font-sans)";
const line = "1px solid var(--ink)";
const rule = "1px solid var(--line)";
const row = { display: "flex", alignItems: "center" };
const column = { display: "flex", flexDirection: "column" };
const button = { ...row, justifyContent: "center", border: line, background: white, borderRadius: pixels("--radius"), height: actionSize, gap: 8 };
const caption = { fontFamily: mono, fontWeight: 700, fontSize: 11, color: muted };
const frame = (name, style, ...children) =>
  `<div layer-name="${name}" style={${JSON.stringify(style)}}>${children.join("\n")}</div>`;
const label = (text, style = {}) => `<span style={${JSON.stringify(style)}}>${text}</span>`;
const icon = (name, size = 16, color = ink) =>
  renderToStaticMarkup(createElement(icons[name], { size, color }))
    .replace(/ class="[^"]*"/, "").replaceAll("stroke-width", "strokeWidth")
    .replaceAll("stroke-linecap", "strokeLinecap").replaceAll("stroke-linejoin", "strokeLinejoin");

const header = frame("Topbar", { ...row, height: 65, padding: "10px 20px", background: white, borderBottom: line, gap: 8 },
  frame("Brand", { ...row, flexGrow: 1, gap: 12 },
    `<img style={{ width: ${logoSize}, height: ${logoSize}, flexShrink: 0 }} src="https://raw.githubusercontent.com/devtunehq/skribe/main/public/skribe-icon.png" />`,
    frame("File", { ...column, gap: 2 }, label("SKRIBE", { ...caption, color: black, fontSize: 15, letterSpacing: "0.04em" }),
      label("field-notes.md", { color: muted, fontSize: 12 }))),
  frame("Agent", { ...button, width: 252, padding: "0 10px" }, icon("Sparkles", 14),
    frame("Configuration", { ...column, flexGrow: 1 }, label("STUB AGENT", { ...caption, color: black, lineHeight: "12px" }),
      label("Default model · Default effort", { color: muted, fontSize: 10, lineHeight: "11px" })),
    label("IDLE", { ...caption, fontSize: 10, color: ink }), icon("ChevronDown", 12)),
  frame("Save state", { ...button, width: 92 }, icon("Save", 14), label("SAVED", { fontSize: 11, fontFamily: mono })),
  ...["Settings", "EyeOff", "Upload", "Copy", "Download"].map(name => frame(name, { ...button, width: actionSize }, icon(name, 17))));

const metric = (value, name) => frame(name, { ...column, width: 104.5, padding: 12, gap: 4, background: white, border: line },
  label(value, { fontSize: 24, fontWeight: 700, fontFamily: mono, lineHeight: "36px", color: black }),
  label(name, { fontSize: 12, color: muted, lineHeight: "15px" }));
const left = frame("Document navigation", { ...column, width: railWidth, padding: 16, borderRight: line },
  frame("Collapse", { ...button, width: 30, height: 30 }, icon("ChevronsLeft", 15)),
  frame("Metrics", { ...row, marginTop: 14, gap: 8 }, metric("82", "words"), metric("0", "open")),
  frame("Outline", { ...column, marginTop: 20, borderTop: rule, paddingTop: 16 },
    frame("Outline label", { ...row, gap: 8, marginBottom: 12 }, icon("FileText", 15, muted), label("OUTLINE", caption)),
    ...["Field notes", "Along the water", "Next visit"].map((title, i) =>
      frame(title, { ...row, height: 32, paddingLeft: i === 0 ? 8 : 18 }, label(title, { fontSize: 13 })))),
  frame("Revisions", { ...column, marginTop: 16, paddingTop: 16, borderTop: rule, gap: 6 },
    frame("History", { ...row, gap: 8 }, icon("History", 15, muted), label("REVISIONS", { ...caption, flexGrow: 1 }),
      frame("Count", { ...button, width: 22, height: 21, border: rule }, label("1", { ...caption, color: ink })), icon("ChevronRight", 13, muted)),
    frame("Snapshot", { ...row, justifyContent: "space-between", color: muted, fontFamily: mono, fontSize: 10 },
      label("1 SAVED"), label("CURRENT DEC 17, 04:15 PM"))));

const groups = [["Pilcrow", "Heading1", "Heading2", "Heading3"], ["Bold", "Italic", "Strikethrough", "Code2", "Link", "Image"],
  ["List", "ListOrdered", "Quote", "SquareCode", "Minus", "Table"], ["MessageSquare"]];
const toolbar = frame("Formatting", { ...row, height: toolbarHeight, paddingLeft: 18, background: white, borderBottom: line },
  frame("Toolbar", { ...row, height: 40, border: line, borderRadius: pixels("--radius"), gap: 2, padding: 3 },
    ...groups.flatMap((group, i) => [
      ...(i ? [frame("Divider", { width: 1, height: 22, margin: "0 4px", background: "var(--line)" })] : []),
      ...group.map(name => frame(name, { ...row, width: formatSize, height: formatSize, justifyContent: "center", opacity: i % 2 ? 1 : 0.42 }, icon(name)))
    ])));
const componentId = process.argv[2] ?? "Ca1";
if (!/^[A-Za-z0-9_-]+$/.test(componentId)) throw new Error("Expected a Paper component ID");
console.log(`import Manuscript from 'paper:components/${componentId}';`);
const center = frame("Editor", { ...column, width: 1440 - railWidth - reviewWidth }, toolbar,
  frame("Writing area", { ...column, padding: "40px 86.4px 80px", width: "100%" }, "<Manuscript />"));
const right = frame("Review panel", { ...column, width: reviewWidth, borderLeft: line },
  frame("Panel tabs", { ...row, height: toolbarHeight, background: white, borderBottom: line, gap: 8, padding: "0 12px" },
    frame("Collapse", { ...button, width: 30, height: 30, marginRight: 4 }, icon("ChevronsRight", 15)),
    frame("Threads", { ...button, width: 173, background: "var(--sky-blue)" }, icon("MessageSquare", 14, black), label("THREADS", { ...caption, fontSize: 12, color: black })),
    frame("Chat", { ...button, width: 172 }, icon("Sparkles", 14), label("CHAT", { ...caption, fontSize: 12, color: ink }))),
  frame("Threads", { ...column, padding: "26px 16px", gap: 12, color: muted },
    frame("Filters", { ...row, height: 30, gap: 8, paddingRight: 13 }, label("0 VISIBLE · 0 RESOLVED", { fontFamily: mono, flexGrow: 1, fontSize: 11 }),
      icon("Eye", 13, muted), label("SHOW RESOLVED", caption)),
    label("Select text in the canvas, then use the comment button in the toolbar.", { fontSize: 13, lineHeight: "19.5px" })));
const footer = frame("Status bar", { ...row, height: 30, borderTop: rule, background: white, padding: "0 14px", gap: 8, fontSize: 11, color: muted },
  label("Stub Agent", { fontWeight: 700, color: ink }), label("Default model"),
  frame("Status", { width: 7, height: 7, borderRadius: 4, background: muted }), label("Idle", { flexGrow: 1 }),
  label("82 words"), icon("Gauge", 13, muted), label("Context —", { fontFamily: mono }));
console.log(frame("Skribe", { ...column, width: 1440, height: 940, background: "var(--canvas-oat)", color: ink, fontFamily: sans },
  header, frame("Workspace", { display: "flex", height: 845 }, left, center, right), footer));
