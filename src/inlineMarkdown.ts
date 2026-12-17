const inlineMarkdownPattern =
  /`([^`]+)`|!\[([^\]\n]*)\]\(([^)\s]+)\)|\[([^\]\n]+)\]\(([^)\s]+)\)|<((?:https?|mailto):[^>\s]+)>|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*]+)\*|_([^_]+)_|\n/g;

function safeRenderedMarkdownHref(href: string) {
  const trimmed = href.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\s]/.test(trimmed)) return null;
  if (/^(?:https?:|mailto:)/i.test(trimmed)) return trimmed;
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed)) return null;
  return trimmed;
}

// The renderer and table selection offsets must agree on the exact text in
// each DOM text node. In particular, inline code and labels are literal.
export function* inlineMarkdownTokens(markdown: string) {
  let cursor = 0;
  for (const match of markdown.matchAll(inlineMarkdownPattern)) {
    const start = match.index;
    if (start > cursor) yield { kind: "text", start: cursor, text: markdown.slice(cursor, start) } as const;

    const [raw, code, alt, src, label, href, autolink, boldStar, boldUnder, strike, italicStar, italicUnder] = match;
    cursor = start + raw.length;
    if (code !== undefined) {
      yield { kind: "code", start, text: code } as const;
    } else if (src !== undefined) {
      yield { kind: "image", start, text: "", src, alt } as const;
    } else if (href !== undefined || autolink !== undefined) {
      const safeHref = safeRenderedMarkdownHref(href ?? autolink);
      if (safeHref) {
        yield { kind: "link", start, end: cursor, text: label ?? autolink, href: safeHref } as const;
      } else {
        yield { kind: "literal", start, text: raw } as const;
      }
    } else if (boldStar !== undefined || boldUnder !== undefined) {
      yield { kind: "strong", start, text: boldStar ?? boldUnder } as const;
    } else if (strike !== undefined) {
      yield { kind: "s", start, text: strike } as const;
    } else if (italicStar !== undefined || italicUnder !== undefined) {
      yield { kind: "em", start, text: italicStar ?? italicUnder } as const;
    } else {
      yield { kind: "break", start, text: "" } as const;
    }
  }
  if (cursor < markdown.length) yield { kind: "text", start: cursor, text: markdown.slice(cursor) } as const;
}
