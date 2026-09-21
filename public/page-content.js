export function parsePages(text, makeId = () => crypto.randomUUID()) {
  const parts = String(text).replace(/\r\n/g, '\n').split(/^\s*---\s*$/m).map(s => s.trim()).filter(Boolean);
  if (!parts.length || parts.length > 50) throw new Error('请提供1—50页内容，每页之间用单独一行 --- 分隔。');
  return parts.map((part, index) => {
    const lines = part.split('\n');
    const title = lines.shift().replace(/^#{1,6}\s*/, '').replace(/^标题[：:]\s*/, '').trim();
    const content = lines.join('\n').replace(/^正文[：:]\s*/, '').trim();
    if (!content) throw new Error(`第${index + 1}页缺少正文：第一行填写标题，之后填写正文。`);
    if (title.length > 100 || content.length > 15000) throw new Error(`第${index + 1}页过长，标题最多100字、正文最多15000字符。`);
    return { id: makeId(), title, content, visualNotes: '', mode: 'pages' };
  });
}

export function mergePageOutputs(previous, incoming, pageIds) {
  const fresh = new Set(incoming.map(o => o.itemId));
  return [...previous.filter(o => pageIds.includes(o.itemId) && !fresh.has(o.itemId)), ...incoming]
    .sort((a, b) => pageIds.indexOf(a.itemId) - pageIds.indexOf(b.itemId));
}
