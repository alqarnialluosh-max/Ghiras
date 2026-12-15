/**
 * Renders a policy's text: a small, safe subset of markdown (headings, numbered and bulleted lists, **bold**, tables).
 * Text is never injected as HTML.
 */
function inline(text: string, key: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={`${key}-${i}`}>{part.slice(2, -2)}</strong> : part);
}

export function PolicyBody({ body }: { body: string }) {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trimEnd();
    if (!line.trim()) { i++; continue; }
    if (/^###\s+/.test(line)) { out.push(<h4 key={i} className="mt-5 mb-2 font-semibold">{inline(line.replace(/^###\s+/, ""), `h${i}`)}</h4>); i++; continue; }
    if (/^##?\s+/.test(line)) { out.push(<h3 key={i} className="mt-6 mb-2 text-lg font-semibold">{inline(line.replace(/^##?\s+/, ""), `h${i}`)}</h3>); i++; continue; }
    if (/^\|/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\|/.test(lines[i].trim())) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...rest] = rows;
      if (!head) continue;
      out.push(
        <div key={`t${i}`} className="my-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-line text-right">{head.map((c, j) => <th key={j} className="p-2 font-semibold">{inline(c, `th${i}${j}`)}</th>)}</tr></thead>
            <tbody>{rest.map((r, k) => <tr key={k} className="border-b border-line last:border-0">{r.map((c, j) => <td key={j} className="p-2 align-top">{inline(c, `td${i}${k}${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>);
      continue;
    }
    if (/^\s*(\d+)[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*\d+[.)]\s+/, "")); i++; }
      out.push(<ol key={`o${i}`} className="my-3 list-decimal space-y-1.5 pr-6">{items.map((t, j) => <li key={j}>{inline(t, `o${i}${j}`)}</li>)}</ol>);
      continue;
    }
    if (/^\s*[-•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-•]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*[-•]\s+/, "")); i++; }
      out.push(<ul key={`u${i}`} className="my-3 list-disc space-y-1.5 pr-6">{items.map((t, j) => <li key={j}>{inline(t, `u${i}${j}`)}</li>)}</ul>);
      continue;
    }
    out.push(<p key={i} className="my-3">{inline(line, `p${i}`)}</p>);
    i++;
  }
  return <div className="leading-8">{out}</div>;
}
