// Paper Code Mode. The example follows the editable blocks in src/App.tsx.
export default function Manuscript({
  title = "Field notes",
  width = 597,
  children = [
    <div key="opening" layer-name="Opening paragraph" style={{ marginTop: 28 }}>The first draft starts with a walk. I take a notebook to the river and leave my phone at home.</div>,
    <div key="water-heading" layer-name="Section heading" style={{ marginTop: 48, fontFamily: "var(--font-mono)", color: "var(--coal)", fontSize: 26, lineHeight: "31px", fontWeight: 700, letterSpacing: "0.01em" }}>Along the water</div>,
    <div key="tide-quote" layer-name="Quote" style={{ marginTop: 22, borderLeft: "4px solid var(--ink)", padding: "2px 0 2px 22px", fontStyle: "italic", lineHeight: "29px" }}>At low tide the old ferry steps appear again.</div>,
    <div key="river-path" layer-name="Paragraph" style={{ marginTop: 22 }}>The path turns east just beyond the bridge. A pair of herons stand in the shallows, still as fence posts.</div>,
    <div key="check-tides" layer-name="Completed task" style={{ display: "flex", alignItems: "center", gap: 8, paddingLeft: 14, marginTop: 22 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 4, width: 18, height: 18, background: "var(--sky-blue)" }}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--coal)" strokeWidth="2"><path d="m20 6-11 11-5-5" /></svg>
      </div>
      <span style={{ textDecoration: "line-through", color: "var(--slate)" }}>Check the tide tables</span>
    </div>,
    <div key="return-at-dusk" layer-name="Open task" style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, paddingLeft: 14 }}>
      <div style={{ border: "1px solid var(--ink)", borderRadius: 4, width: 18, height: 18 }} />
      <span>Return at dusk</span>
    </div>,
    <div key="visit-heading" layer-name="Section heading" style={{ marginTop: 48, fontFamily: "var(--font-mono)", color: "var(--coal)", fontSize: 26, lineHeight: "31px", fontWeight: 700, letterSpacing: "0.01em" }}>Next visit</div>,
    <div key="packing-list" layer-name="Paragraph" style={{ marginTop: 14 }}>Bring a pencil and the folded map from the library.</div>,
  ]
}: {
  title?: string;
  width?: number;
  children?: JSX.Element[];
}) {
  return (
    <div layer-name="Manuscript" style={{ display: "flex", flexDirection: "column", width, fontFamily: "var(--font-sans)", fontSize: 18, lineHeight: "30.6px", color: "var(--ink)" }}>
      <div layer-name="Title" style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 40, lineHeight: "48px", letterSpacing: "0.01em", color: "var(--coal)" }}>{title}</div>
      {children}
    </div>
  );
}
