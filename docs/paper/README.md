# Skribe in Paper

[Open the editor design](https://app.paper.design/file/01MA2CHCP64F2HKP7X80PEQ5KW/Pa1). The reference is the default desktop writing view at 1440 × 940, with both panels open, the stub agent and a sample draft. It contains no user data. The live editor and generator share [design tokens](../../src/design-system.css). See the [editor design system](../design-system.md) for the component and layout rules. Nothing at runtime depends on Paper.

## Recreate the design

1. Run `node scripts/paper-editor.mjs --tokens` from the repository root. Use the result with Paper's `create_tokens` in an empty file. It reads the default palette, typefaces and control radius from the stylesheet. Append `newsprint`, `sage`, `coral` or `graphite` to export a different theme, for example `node scripts/paper-editor.mjs --tokens graphite`.
2. Give Paper's `write_jsx_component` the contents of [Manuscript.tsx](Manuscript.tsx). The title, column width and children are editable. The sample includes both heading levels, body text, a quote, and completed and open tasks.
3. Run `node scripts/paper-editor.mjs Ca1`, substituting the returned component ID for `Ca1` in another file. Insert the emitted JSX with `write_jsx` on a 1440 × 940 artboard. The generator uses the editor's installed Lucide icons and public brand asset.
4. Check the artboard with `get_screenshot`. The left rail is 250 px wide, the review panel is 420 px, and the first heading starts at x 336 and y 157.

For edits in the existing file, read the component with `get_jsx_component` first. Preserve Paper's element IDs and update the existing component by ID so overrides survive. Change individual workspace layers in place. The source files are a reproducible reference, with no automatic two-way sync.
