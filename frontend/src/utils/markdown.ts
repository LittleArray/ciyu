import { esc } from './format';

const ESCAPE_PATTERN = /\\([\\`*_{}[\]()#+\-.!|])/g;

function protectEscapes(text: string) {
  const kept: string[] = [];
  const out = String(text).replace(ESCAPE_PATTERN, (_, char) => {
    kept.push(char);
    return `\u0000ESC${kept.length - 1}\u0000`;
  });
  return { out, kept };
}

function restoreEscapes(html: string, kept: string[]) {
  return html.replace(/\u0000ESC(\d+)\u0000/g, (_, index) => esc(kept[Number(index)] ?? ''));
}

function inline(text: string): string {
  const { out: protectedText, kept } = protectEscapes(text);
  let out = esc(protectedText);
  out = out.replace(/`([^`\n]+)`/g, (_, code) => `<code>${code}</code>`);
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^\w])__([^_\n]+)__(?!\w)/g, '$1<strong>$2</strong>');
  out = out.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  out = out.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  out = out.replace(/\[([^\]\n]+)\]\((?:[^()\s]|\([^()\s]*\))*\)/g, '$1');
  return restoreEscapes(out, kept);
}

function splitRow(line: string): string[] {
  const text = String(line).trim();
  const body = text.startsWith('|') ? text.slice(1) : text;
  const inner = body.endsWith('|') && !body.endsWith('\\|') ? body.slice(0, -1) : body;
  const cells: string[] = [];
  let buffer = '';
  for (let i = 0; i < inner.length; i += 1) {
    const char = inner[i];
    if (char === '\\' && inner[i + 1] === '|') {
      buffer += '|';
      i += 1;
    } else if (char === '|') {
      cells.push(buffer.trim());
      buffer = '';
    } else {
      buffer += char;
    }
  }
  cells.push(buffer.trim());
  return cells;
}

function isDelimiterRow(line: string): boolean {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
}

/**
 * 搜搜模型回复白名单 Markdown 渲染器（无第三方依赖，不解析链接）
 */
export function renderMarkdown(src: string): string {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  const flushParagraph = (buf: string[]) => {
    if (!buf.length) return;
    out.push(`<p>${buf.map(inline).join('<br>')}</p>`);
    buf.length = 0;
  };
  const para: string[] = [];

  while (i < lines.length) {
    const line = lines[i];

    const fence = line.match(/^\s*```(\w*)\s*$/);
    if (fence) {
      flushParagraph(para);
      const lang = fence[1] || '';
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      out.push(
        `<pre class="md-pre"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(body.join('\n'))}</code></pre>`
      );
      continue;
    }

    if (!line.trim()) {
      flushParagraph(para);
      i += 1;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushParagraph(para);
      const level = Math.min(6, heading[1].length);
      out.push(`<h${level} class="md-h">${inline(heading[2])}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      flushParagraph(para);
      out.push('<hr class="md-hr">');
      i += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      flushParagraph(para);
      const inner: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        inner.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote class="md-quote">${renderMarkdown(inner.join('\n'))}</blockquote>`);
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isDelimiterRow(lines[i + 1])) {
      flushParagraph(para);
      const head = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      out.push(
        '<div class="md-table-wrap"><table class="md-table"><thead><tr>' +
          head.map((c) => `<th>${inline(c)}</th>`).join('') +
          '</tr></thead><tbody>' +
          rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('') +
          '</tbody></table></div>'
      );
      continue;
    }

    const bullet = line.match(/^(\s*)([-*+])\s+(.*)$/);
    const ordered = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
    if (bullet || ordered) {
      flushParagraph(para);
      const isOrdered = Boolean(ordered);
      const items: string[] = [];
      while (i < lines.length) {
        const m = isOrdered
          ? lines[i].match(/^(\s*)(\d+)[.)]\s+(.*)$/)
          : lines[i].match(/^(\s*)([-*+])\s+(.*)$/);
        if (!m) break;
        items.push(m[3]);
        i += 1;
      }
      const tag = isOrdered ? 'ol' : 'ul';
      out.push(`<${tag} class="md-list">${items.map((t) => `<li>${inline(t)}</li>`).join('')}</${tag}>`);
      continue;
    }

    para.push(line);
    i += 1;
  }

  flushParagraph(para);
  return out.join('');
}
