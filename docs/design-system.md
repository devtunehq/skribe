# Skribe editor design system

The [design tokens](../src/design-system.css) are the source of truth for the editor. [Component styles](../src/styles.css) import them directly. The [Paper generator](../scripts/paper-editor.mjs) reads the same file. A checkout contains everything needed to build the editor without access to Paper.

## Surfaces and colour

Use the semantic variables in new components. Set a theme on the app shell, so nested dialogs, controls and the manuscript inherit it.

| Role | CSS variables | Where to use them |
| --- | --- | --- |
| Writing surface | `--bg`, `--surface`, `--surface-2` | Canvas and rails, toolbar and dialogs, recessed inputs |
| Type | `--text-strong`, `--text`, `--muted`, `--faint` | Headings, body, metadata, disabled controls |
| Separation | `--line-ink`, `--line` | One-pixel outer strokes and quieter internal dividers |
| Interaction | `--accent`, `--accent-ink`, `--surface-hover` | Theme highlights, their text, hover surfaces |
| Selection | `--mellow-yellow`, `--sky-blue` | Text selection and active controls |
| Errors | `--danger` | Failed saves and destructive actions |

The default palette pairs oat and white surfaces with dark ink. Newsprint, Sage, Coral and Graphite override the palette. Check Graphite separately for foreground contrast. Theme and type choices are listed in [settings options](../src/settingsOptions.ts).

## Type and spacing

Default prose uses Inter at 18 px with 1.7 line spacing. Space Mono sets headings and compact labels. The first two heading levels use 40 and 26 px with 1.2 line spacing. Paragraphs have 22 px below them. A quotation uses italic text, a four-pixel left rule and 22 px of inset. The document font setting can switch headings and prose together to sans, serif or mono without changing the toolbar.

## Layout and controls

- Above 1180 px, use 250 px for navigation and 420 px for review. The manuscript is centred and capped at 720 px. Either side can collapse to 44 px.
- At 1180 px and below, the open rails shrink to 210 and 360 px. At 940 px and below, the editor, review and navigation stack in reading order. At 720 px and below, body text drops to 17 px and the canvas has 16 px side padding.
- Flow mode hides both rails and the bars. Keep the exit control reachable by keyboard.
- Use the existing button classes and Lucide line icons. The logo is 44 px, header actions are 34 px, and formatting controls are 32 px. Use the two-pixel control radius and square cards. Primary actions use the offset shadow. Respect reduced motion.
- A normal save uses the existing save indicator. The recovery dialog only appears when a previous browser copy differs from the opened file. Use the shared [dialog shell](../src/ModalDialogShell.tsx) for focus, cancellation and keyboard behaviour.

## Changing the system

Edit the CSS tokens first. Run `node --test test/design-system.test.mjs` to check all themes, the logo and Paper token references. Run `npm run test:e2e` for browser behaviour. Compare the same document across all themes, both sides of each breakpoint and Flow mode. Check focus, selection, saving, failures and disabled actions.

The [Paper Code Mode source and instructions](paper/README.md) reproduce the default desktop reference. The checked-in manuscript is an editable sample. Paper changes need to be carried back to the repo explicitly.
