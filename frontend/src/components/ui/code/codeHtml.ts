// Helpers for highlighted code as HTML strings: text plus flat or nested
// <span class="hljs-…"> tags, everything else escaped.

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// The highlighter's name for a file: its extension, or the whole name for files
// that are named after their language (Dockerfile, Makefile).
export function languageForPath(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (name.startsWith('dockerfile')) return 'dockerfile';
  return name.slice(name.lastIndexOf('.') + 1);
}

const TOKEN = /<span[^>]*>|<\/span>|&(?:#\d+|#x[\da-f]+|\w+);|[^<&]/gi;

// Splits highlighted code into lines, closing and reopening the spans that run
// across a line break (block comments, template strings).
export function splitHtmlLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let line = '';
  for (const part of html.split(/(<\/?span[^>]*>|\n)/)) {
    if (part === '\n') {
      lines.push(line + '</span>'.repeat(open.length));
      line = open.join('');
    } else {
      if (part === '</span>') open.pop();
      else if (part.startsWith('<span')) open.push(part);
      line += part;
    }
  }
  lines.push(line);
  return lines;
}

// Wraps the characters [start, end) of a line's text in <mark>, inside whatever
// spans they sit in.
export function markRange(html: string, start: number, end: number): string {
  let out = '';
  let position = 0;
  let marking = false;
  for (const [token] of html.matchAll(TOKEN)) {
    if (token.startsWith('<')) {
      if (marking) out += '</mark>';
      marking = false;
      out += token;
      continue;
    }
    const inside = position >= start && position < end;
    if (inside !== marking) out += inside ? '<mark>' : '</mark>';
    marking = inside;
    out += token;
    position += 1;
  }
  return marking ? `${out}</mark>` : out;
}
