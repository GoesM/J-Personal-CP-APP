// Release bodies come from outside the app. Only our own fixed tags enter
// the markup; user-supplied HTML, attributes and link destinations never do.
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const escape = (text) => text.replace(/[&<>"']/g, (char) => entities[char]);

function inline(text) {
  const marks = /`([^`]*)`|!?\[([^\[\]]*)\]\(|\*{2,}/g;
  let html = '',
    start = 0,
    strong = false,
    match;
  while ((match = marks.exec(text))) {
    html += escape(text.slice(start, match.index));
    if (match[1] !== undefined) html += '<code>' + escape(match[1]) + '</code>';
    else if (match[2] !== undefined) {
      // Labels contain no brackets, so recursion is at most one level deep.
      // Skip the URL in one pass, including escaped and nested parentheses.
      html += inline(match[2]);
      let depth = 1;
      while (depth && marks.lastIndex < text.length) {
        const char = text[marks.lastIndex++];
        if (char === '\\') marks.lastIndex++;
        else if (char === '(') depth++;
        else if (char === ')') depth--;
      }
    } else {
      html += strong ? '</strong>' : '<strong>';
      strong = !strong;
    }
    start = marks.lastIndex;
  }
  return html + escape(text.slice(start)) + (strong ? '</strong>' : '');
}

export function releaseNotes(markdown, version) {
  if (typeof markdown !== 'string') return '';
  const maxLength = 24000,
    maxLines = 400;
  const lines = markdown.slice(0, maxLength).split(/\r\n?|\n/, maxLines + 1);
  const current = typeof version === 'string' ? version.replace(/^v/i, '') : '';
  const html = [];
  let list = '';
  function switchList(next) {
    if (next === list) return;
    if (list) html.push('</' + list + '>');
    if (next) html.push('<' + next + '>');
    list = next;
  }
  let first = true;
  for (const raw of lines.slice(0, maxLines)) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^(#{1,6})\s+/.exec(line);
    const section = /^【([^【】]+)】$/.exec(line);
    if (first) {
      first = false;
      if (
        current &&
        (heading || /^J人情侣APP\s*v?\d/i.test(line)) &&
        line.match(/(?:^|[^\d.])v?(\d+\.\d+\.\d+)(?![\d.])/i)?.[1] === current
      )
        continue;
    }
    if (heading || section) {
      switchList('');
      const tag = heading?.[1].length > 2 ? 'h4' : 'h3';
      const title = section ? section[1].trim() : line.slice(heading[0].length).replace(/\s#+$/, '');
      html.push('<' + tag + '>' + inline(title) + '</' + tag + '>');
      continue;
    }
    const bullet = /^(?:[-+*]\s+|•\s*)/.exec(line);
    const number = /^\d{1,6}[.、)](?!\d)\s*/.exec(line);
    const marker = bullet || number;
    switchList(bullet ? 'ul' : number ? 'ol' : '');
    html.push(
      marker ? '<li>' + inline(line.slice(marker[0].length)) + '</li>' : '<p>' + inline(line) + '</p>',
    );
  }
  switchList('');
  if (markdown.length > maxLength || lines.length > maxLines) html.push('<p>…（仅显示部分更新说明）</p>');
  return html.join('');
}
