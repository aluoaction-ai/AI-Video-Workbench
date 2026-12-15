type Kind = 'object' | 'array';

function withoutTrailingCommas(value: string) {
  let string = false, escaped = false, previous = 0;
  const parts: string[] = [];
  for (let index = 0; index < value.length; index++) {
    const symbol = value[index];
    if (string) {
      if (escaped) escaped = false;
      else if (symbol === '\\') escaped = true;
      else if (symbol === '"') string = false;
    } else if (symbol === '"') string = true;
    else if (symbol === ',' && /^\s*[}\]]/.test(value.slice(index + 1))) {
      parts.push(value.slice(previous,index));
      previous = index + 1;
    }
  }
  return parts.length ? parts.join('') + value.slice(previous) : value;
}

function balanced(text: string, start: number) {
  const brackets: string[] = [];
  let string = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (string) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') string = false;
      continue;
    }
    if (char === '"') string = true;
    else if (char === '{' || char === '[') brackets.push(char === '{' ? '}' : ']');
    else if (char === '}' || char === ']') {
      if (brackets.pop() !== char) return -1;
      if (!brackets.length) return i;
    }
  }
  return -1;
}

export function parseStructured(text: string, kind?: Kind): unknown {
  const source = text.trim();
  const fenced = [...source.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].slice(0,12).map(match=>match[1]);
  let issue = '', structuredCandidate = fenced.length > 0;
  for (const block of [...fenced,source]) {
    let attempts = 0;
    for (let i = 0; i < block.length && attempts < 96; i++) {
      if (block[i] !== '{' && block[i] !== '[') continue;
      attempts++;
      if (/^(?:\{\s*["}]|\[\s*(?:[\[{"\]0-9-]|true|false|null))/.test(block.slice(i))) structuredCandidate=true;
      const end = balanced(block,i);
      if (end < 0) continue;
      const candidate = block.slice(i,end+1);
      i = end; // An inner array is not a substitute for the requested top-level object.
      let parsed: unknown;
      try { parsed = JSON.parse(candidate); }
      catch {
        const repaired = withoutTrailingCommas(candidate);
        if (repaired === candidate) continue;
        try { parsed = JSON.parse(repaired); } catch { continue; }
      }
      const array = Array.isArray(parsed);
      if (!array && parsed && typeof parsed === 'object') {
        const row = parsed as Record<string,unknown>;
        const error = typeof row.error === 'string' ? row.error : typeof row.message === 'string' && Object.keys(row).length === 1 ? row.message : '';
        if (error) { issue = error; continue; }
      }
      if ((!kind || (kind === 'array') === array) && parsed && typeof parsed === 'object') return parsed;
    }
  }
  if (issue || (!structuredCandidate && source)) throw new Error('模型提示：' + (issue || source).slice(0,560));
  throw new Error('模型返回的 JSON 缺失或格式无效，可在任务队列查看原始返回');
}
