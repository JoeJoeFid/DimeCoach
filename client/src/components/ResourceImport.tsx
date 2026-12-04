// Bringing in a list of links a coach already has somewhere else. It works the way importing
// drills does (DrillImport.tsx): a spreadsheet matched column by column, or any other document
// turned into a simple text format by the coach's own AI, and both end at a list to check over.
// A link that is already in the resources is not added a second time. Ticked, it takes the name
// given here and is filed under these categories as well as its own.
import { useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import type { Resource, Tag } from '../types';
import { TAG_COLORS } from '../util';
import { Modal } from './bits';
import { normalizeUrl } from './ItemMedia';
import { readRows, splitList } from './DrillImport';

/** A link as read from the file or the pasted text, before it is checked over. */
export interface FoundLink {
  name: string;
  url: string;
  categories: string[];
}

const URL_IN = /https?:\/\/[^\s)>\]|]+/g;
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};
/** What is left of a line once its address is taken out: the words that name the link. */
const nameIn = (line: string) =>
  line
    .replace(URL_IN, ' ')
    .replace(/\[([^\]]*)\]\s*\(\s*\)/g, '$1')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/^\s*(?:links?|urls?|videos?)\s*[:：]\s*/i, '')
    .replace(/^[\s|:：,;–—-]+|[\s|:：,;–—(-]+$/g, '')
    .trim();

// --- The text format --------------------------------------------------------------
const CATS = /^[-*•]?\s*\**\s*(?:categor(?:y|ies)|tags?)\s*\**\s*[:：]\s*\**\s*(.*)$/i;
/**
 * Reads the links out of a reply in the format the instructions ask for. Forgiving about it: a
 * line with a name and an address on it is a link too, with no heading over it.
 */
export function parseLinkText(text: string): { links: FoundLink[]; more: boolean } {
  const links: FoundLink[] = [];
  let more = false;
  // The heading being read under, the categories given under it, and the links found there.
  let name = '';
  let cats: string[] = [];
  let block: FoundLink[] = [];
  const close = () => {
    // The categories of a heading may come after its link, so they are handed out at the end.
    for (const l of block) links.push({ ...l, categories: [...new Set([...l.categories, ...cats])] });
    name = '';
    cats = [];
    block = [];
  };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    // An empty line after a heading has had its link ends what the heading covers: a line further down is a link of its own.
    if (!line && block.length > 0) close();
    if (!line || /^```/.test(line)) continue;
    if (/^(MORE\b|<!--\s*more)/i.test(line)) {
      more = true;
      continue;
    }
    const urls = line.match(URL_IN) ?? [];
    const head = /^#{1,6}\s+(.+)$/.exec(line);
    if (head && urls.length === 0) {
      close();
      name = head[1].replace(/\*\*/g, '').replace(/^\d+[.)]\s*/, '').trim();
      continue;
    }
    const c = CATS.exec(line);
    if (c && urls.length === 0) {
      cats.push(...splitList(c[1]));
      continue;
    }
    if (urls.length === 0) continue;
    // The words on the line name the link. With none there, the heading over it does.
    const own = nameIn(line);
    urls.forEach((u, i) => {
      const url = normalizeUrl(u.replace(/[.,;]+$/, ''));
      if (!url) return;
      const base = own || name;
      // A second link under one heading is the same thing again, so it says which.
      const n = own ? i : block.length;
      block.push({ name: base && n > 0 ? `${base} (${n + 1})` : base, url, categories: [] });
    });
  }
  close();
  return { links, more };
}

/** What to give the AI, with this coach's own categories in it. */
export function linkInstructions(sport: string, categories: string[]): string {
  return `I am moving my ${sport.toLowerCase()} coaching links (videos and web pages) into a coaching app. Read the file or text I give you and write every link in it in the exact format below. Reply with only the links, inside one code block so I can copy it, and nothing before or after.

FORMAT, one block like this per link:

## Name of the link
- Link: https://example.com/video
- Categories: Category one, Category two

RULES
- Start each one with "## " and its name. Use the name or description I gave the link, in my wording. If I gave it none, write a short plain name for what it shows. Never use the name of the site alone.
- One web address per block, written out in full. If I listed several addresses under one description, make a block for each.
- ${categories.length ? `Categories must come from this list, spelled exactly: ${categories.join(', ')}. Use the one or two that fit best. If none fit, leave the Categories line out.` : 'Categories are one or two short words for what the link is about, such as Shooting or Defense.'}
- Do not change, shorten or make up a web address.
- Include every link. If there are more than 60, stop after 60 and write MORE on the last line, and I will ask you to continue.`;
}

// --- Spreadsheets -----------------------------------------------------------------
type FieldKey = 'name' | 'url' | 'categories';
const FIELDS: { key: FieldKey; label: string; headers: string[] }[] = [
  { key: 'name', label: 'Name', headers: ['name', 'title', 'description', 'label', 'drill', 'what', 'notes'] },
  { key: 'url', label: 'Web address', headers: ['link', 'url', 'webaddress', 'address', 'video', 'videolink', 'website', 'href'] },
  { key: 'categories', label: 'Categories', headers: ['categories', 'category', 'tags', 'tag', 'focus', 'skill', 'type'] },
];
const TEMPLATE = 'data:text/csv;charset=utf-8,' + encodeURIComponent('Name,Link,Categories\nShell drill explained,https://www.youtube.com/watch?v=example,"Defense, Team defense"\n');
const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
type Mapping = Record<FieldKey, number>;
const guessMapping = (rows: string[][]): { mapping: Mapping; hasHeader: boolean } => {
  const head = rows[0];
  const mapping = Object.fromEntries(FIELDS.map((f) => [f.key, head.findIndex((h) => f.headers.includes(norm(h)))])) as Mapping;
  const hasHeader = mapping.url >= 0;
  if (!hasHeader) {
    // No recognizable header: the address is whichever column has addresses in it, and the name is the first of the others.
    mapping.url = head.findIndex((_, i) => rows.slice(0, 5).some((r) => /^https?:\/\/|^www\./i.test(r[i] ?? '')));
    mapping.name = head.findIndex((_, i) => i !== mapping.url);
    mapping.categories = -1;
  }
  return { mapping, hasHeader };
};
function rowsToLinks(rows: string[][], mapping: Mapping, hasHeader: boolean): FoundLink[] {
  const at = (r: string[], k: FieldKey) => (mapping[k] >= 0 ? (r[mapping[k]] ?? '') : '');
  return rows.slice(hasHeader ? 1 : 0).flatMap((r) => {
    // A cell may hold more than one address.
    const urls = at(r, 'url')
      .split(/[\s,;]+/)
      .map(normalizeUrl)
      .filter(Boolean);
    const name = at(r, 'name');
    return urls.map((url, i) => ({ name: name && i > 0 ? `${name} (${i + 1})` : name, url, categories: splitList(at(r, 'categories')) }));
  });
}

// --- The dialog -------------------------------------------------------------------
type Step = 'choose' | 'sheet' | 'ai' | 'review';
interface Row extends FoundLink {
  key: number;
  include: boolean;
}
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export default function ResourceImport({ existing, onClose, onDone }: { existing: Resource[]; onClose: () => void; onDone: (r: { added: number; updated: number; resources: Resource[] }) => void }) {
  const { sport, sportTags, team, reload } = useApp();
  const [step, setStep] = useState<Step>('choose');
  const [from, setFrom] = useState<'sheet' | 'ai'>('sheet');
  const [error, setError] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [more, setMore] = useState(false);
  // New categories the file names, and whether each is to be made.
  const [make, setMake] = useState<Record<string, boolean>>({});
  // A category to file every link under, on top of its own.
  const [forAll, setForAll] = useState<number[]>([]);
  const [saving, setSaving] = useState('');
  // Spreadsheet.
  const [sheet, setSheet] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState('');
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [hasHeader, setHasHeader] = useState(true);
  const fileInput = useRef<HTMLInputElement>(null);
  // AI.
  const [reply, setReply] = useState('');
  const [copied, setCopied] = useState(false);
  const textInput = useRef<HTMLInputElement>(null);
  const instructions = useMemo(() => linkInstructions(sport?.name ?? 'Basketball', sportTags.map((t) => t.name)), [sport?.name, sportTags]);

  // The links already in the resources, by address: the ones saved there, and the ones on drills, plays and practices.
  const have = useMemo(() => new Map(existing.filter((r) => r.kind === 'link').map((r) => [r.url, r])), [existing]);
  const tagFor = (name: string): Tag | undefined => sportTags.find((t) => sameName(t.name, name));
  const review = (found: FoundLink[], hasMore = false) => {
    if (found.length === 0)
      return setError(from === 'ai' ? 'No links were found in that text. Each one needs a web address that starts with http:// or https://.' : 'No links were found. Check that the Web address column is the right one.');
    const seen = new Set<string>();
    const list = found.map((d, i) => {
      const dup = have.has(d.url) || seen.has(d.url);
      seen.add(d.url);
      // Something already in the resources, or listed twice, starts unticked.
      return { ...d, key: i, include: !dup };
    });
    const unknown = [...new Set(list.flatMap((d) => d.categories).filter((c) => !tagFor(c)).map((c) => c.trim()))];
    setMake(Object.fromEntries(unknown.map((c) => [c, true])));
    setRows(list);
    setMore(hasMore);
    setError('');
    setStep('review');
  };
  const onSheet = async (file?: File) => {
    if (!file) return;
    try {
      const data = await readRows(file);
      if (data.length === 0) throw new Error('That file has nothing in it.');
      const g = guessMapping(data);
      setSheet(data);
      setFileName(file.name);
      setMapping(g.mapping);
      setHasHeader(g.hasHeader);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
    if (fileInput.current) fileInput.current.value = '';
  };
  const patch = (key: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const chosen = rows.filter((r) => r.include);
  const unknown = Object.keys(make);
  /** Why a row needs a second look: the link is already in the resources, or it is in this import twice. */
  const clash = (r: Row): 'have' | 'twice' | null => (have.has(r.url) ? 'have' : rows.some((o) => o.key < r.key && o.url === r.url) ? 'twice' : null);
  const clashes = rows.filter((r) => clash(r));
  const fresh = chosen.filter((r) => !have.has(r.url)).length;

  const save = async () => {
    if (!sport) return;
    try {
      // Categories first, so the links can be filed under them.
      const tags = [...sportTags];
      const wanted = unknown.filter((c) => make[c] && chosen.some((r) => r.categories.some((x) => sameName(x, c))));
      for (const [i, name] of wanted.entries()) {
        setSaving(`Making the category ${name}…`);
        tags.push(await api.createTag({ sport_id: sport.id, name, color: TAG_COLORS[(sportTags.length + i) % TAG_COLORS.length], target_pct: null }));
      }
      setSaving(`Adding ${chosen.length} link${chosen.length === 1 ? '' : 's'}…`);
      const done = await api.importResources(
        chosen.map((r) => ({
          title: r.name.trim(),
          url: r.url,
          tag_ids: [...new Set([...forAll, ...r.categories.map((c) => tags.find((t) => sameName(t.name, c))?.id).filter((id): id is number => !!id)])],
        })),
        team?.id,
      );
      if (wanted.length) await reload();
      onDone(done);
    } catch (e) {
      setSaving('');
      setError((e as Error).message);
    }
  };

  const title = step === 'choose' ? 'Import links' : step === 'sheet' ? 'Import links from a spreadsheet' : step === 'ai' ? 'Import links from any document' : `Check ${rows.length} link${rows.length === 1 ? '' : 's'} before adding`;
  return (
    <Modal title={title} onClose={onClose} wide>
      {error && <p className="error">{error}</p>}

      {step === 'choose' && (
        <>
          <p className="muted">Bring in a list of links you already keep somewhere, each with its name and categories. You check the list before anything is added.</p>
          <div className="imp-choose">
            <button
              type="button"
              onClick={() => {
                setFrom('sheet');
                setStep('sheet');
              }}
            >
              <strong>From a spreadsheet</strong>
              <span>An Excel or CSV file with one link on each row. You say which column is which.</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFrom('ai');
                setStep('ai');
              }}
            >
              <strong>From any document, using your own AI</strong>
              <span>Word files, PDFs, notes or a messy sheet. ChatGPT, Claude or Gemini rewrites it, and you paste the result here.</span>
            </button>
          </div>
        </>
      )}

      {step === 'sheet' && (
        <>
          <p className="muted small">
            Choose an .xlsx or .csv file with a row for each link. Only the web address is needed.{' '}
            <a href={TEMPLATE} download="links-template.csv">
              Download a template
            </a>{' '}
            to see the columns.
          </p>
          <input ref={fileInput} type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => onSheet(e.target.files?.[0])} />
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
            {sheet ? 'Choose a different file' : 'Choose a file'}
          </button>
          {sheet && mapping && (
            <>
              <p className="imp-file">
                <strong>{fileName}</strong> · {sheet.length - (hasHeader ? 1 : 0)} rows
              </p>
              <label className="check">
                <input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} />
                <span>The first row is column names, not a link</span>
              </label>
              <div className="imp-map">
                {FIELDS.map((f) => (
                  <label key={f.key} className="field">
                    <span className="field-label">
                      {f.label}
                      {f.key === 'url' ? ' (needed)' : ''}
                    </span>
                    <select className="input" value={mapping[f.key]} onChange={(e) => setMapping({ ...mapping, [f.key]: Number(e.target.value) })}>
                      <option value={-1}>Not in this file</option>
                      {sheet[0].map((h, i) => (
                        <option key={i} value={i}>
                          {hasHeader && h ? h : `Column ${i + 1}`}
                          {!hasHeader && h ? ` (${h.slice(0, 24)})` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </>
          )}
          <div className="modal-actions">
            <button className="btn" onClick={() => setStep('choose')}>
              Back
            </button>
            <button className="btn primary" disabled={!sheet || !mapping || mapping.url < 0} onClick={() => review(rowsToLinks(sheet!, mapping!, hasHeader))}>
              Read the links
            </button>
          </div>
        </>
      )}

      {step === 'ai' && (
        <>
          <ol className="imp-steps">
            <li>
              <strong>Copy these instructions.</strong> They include your own categories, so the links come back filed the way you file them.
              <textarea className="input imp-text" readOnly rows={5} value={instructions} aria-label="Instructions for your AI" onFocus={(e) => e.target.select()} />
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(instructions);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 2000);
                  } catch {
                    setError('Copying was blocked by the browser. Click in the box above, which selects it all, and copy it yourself.');
                  }
                }}
              >
                {copied ? 'Copied' : 'Copy the instructions'}
              </button>
            </li>
            <li>
              <strong>Paste them into your AI</strong> (ChatGPT, Claude, Gemini or another) and attach your file, or paste your links in after them.
            </li>
            <li>
              <strong>Paste its reply here</strong>, or{' '}
              <button type="button" className="link" onClick={() => textInput.current?.click()}>
                choose the file it gave you
              </button>
              . A plain list works too, with a name and a web address on each line.
              <input
                ref={textInput}
                type="file"
                accept=".md,.markdown,.txt,text/plain,text/markdown"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) setReply(await f.text());
                  e.target.value = '';
                }}
              />
              <textarea className="input imp-text" rows={8} value={reply} placeholder={'## Shell drill explained\n- Link: https://www.youtube.com/watch?v=…\n- Categories: Defense'} aria-label="The reply from your AI" onChange={(e) => setReply(e.target.value)} />
            </li>
          </ol>
          <div className="modal-actions">
            <button className="btn" onClick={() => setStep('choose')}>
              Back
            </button>
            <button
              className="btn primary"
              disabled={!reply.trim()}
              onClick={() => {
                const got = parseLinkText(reply);
                review(got.links, got.more);
              }}
            >
              Read the links
            </button>
          </div>
        </>
      )}

      {step === 'review' && (
        <>
          <p className="imp-summary">
            <strong>
              {fresh} of {rows.length} will be added.
            </strong>
            {clashes.length > 0 &&
              ` ${clashes.length} ${clashes.length === 1 ? 'is' : 'are'} already in your resources or listed twice, and ${clashes.length === 1 ? 'starts' : 'start'} unticked. Tick one you already have to give it the name and categories shown here. It is never added a second time.`}
          </p>
          {more && <p className="banner">The reply says there are more links to come. Add these, then ask your AI to continue and import that reply the same way.</p>}
          {sportTags.length > 0 && (
            <div className="imp-newcats">
              <strong>File all of them under</strong> <span className="muted small">as well as the categories each one has below.</span>
              <div>
                {sportTags.map((t) => {
                  const on = forAll.includes(t.id);
                  return (
                    <button key={t.id} type="button" className={`chip toggle ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setForAll(on ? forAll.filter((id) => id !== t.id) : [...forAll, t.id])}>
                      <span className="dot" style={{ background: t.color }} />
                      {t.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {unknown.length > 0 && (
            <div className="imp-newcats">
              <strong>Categories you do not have yet.</strong> <span className="muted small">Ticked ones are made for you. Unticked ones are left off the links.</span>
              <div>
                {unknown.map((c) => (
                  <label key={c} className="check">
                    <input type="checkbox" checked={make[c]} onChange={(e) => setMake({ ...make, [c]: e.target.checked })} />
                    <span>{c}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="table-scroll imp-scroll">
            <table className="table imp-table">
              <thead>
                <tr>
                  <th>
                    <input type="checkbox" aria-label="Add all" checked={rows.every((r) => r.include)} onChange={(e) => setRows(rows.map((r) => ({ ...r, include: e.target.checked })))} />
                  </th>
                  <th>Name</th>
                  <th>Web address</th>
                  <th>Categories</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const was = have.get(r.url);
                  return (
                    <tr key={r.key} className={`${r.include ? '' : 'off'} ${clash(r) ? 'clash' : ''}`}>
                      <td>
                        <input type="checkbox" aria-label={`Add ${r.name || r.url}`} checked={r.include} onChange={(e) => patch(r.key, { include: e.target.checked })} />
                      </td>
                      <td>
                        <input className="input" aria-label="Name" placeholder={hostOf(r.url)} value={r.name} onChange={(e) => patch(r.key, { name: e.target.value })} />
                        {clash(r) === 'have' && (
                          <span className="imp-flag">
                            {r.include
                              ? r.name.trim() && r.name.trim() !== was!.title
                                ? `Already in your resources as "${was!.title}". It will be renamed to this, and not added again.`
                                : 'Already in your resources. These categories will be added to it.'
                              : `Already in your resources as "${was!.title}"`}
                          </span>
                        )}
                        {clash(r) === 'twice' && <span className="imp-flag">This link is in the import twice</span>}
                        {!r.name.trim() && !clash(r) && <span className="imp-flag">No name given: it will show as {hostOf(r.url)}</span>}
                      </td>
                      <td>
                        <a className="imp-url small" href={r.url} target="_blank" rel="noopener noreferrer" title={r.url}>
                          {r.url.replace(/^https?:\/\/(www\.)?/, '')}
                        </a>
                      </td>
                      <td>
                        <span className="chips">
                          {r.categories.map((c) => {
                            const tag = tagFor(c);
                            const dropped = !tag && !make[c.trim()];
                            return (
                              <span key={c} className={`chip ${dropped ? 'imp-dropped' : ''}`} title={dropped ? 'Left off, because this category is not being made' : tag ? '' : 'A new category'}>
                                <span className="dot" style={{ background: tag?.color ?? 'var(--muted)' }} />
                                {tag?.name ?? c}
                                {!tag && !dropped && <em> new</em>}
                                <button type="button" aria-label={`Take ${c} off ${r.name || r.url}`} onClick={() => patch(r.key, { categories: r.categories.filter((x) => x !== c) })}>
                                  ✕
                                </button>
                              </span>
                            );
                          })}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="modal-actions">
            {saving && <span className="muted small imp-saving">{saving}</span>}
            <button className="btn" disabled={!!saving} onClick={() => setStep(from)}>
              Back
            </button>
            <button className="btn primary" disabled={chosen.length === 0 || !!saving} onClick={save}>
              {saving ? 'Adding…' : chosen.length === fresh ? `Add ${fresh} link${fresh === 1 ? '' : 's'}` : fresh === 0 ? `Update ${chosen.length} link${chosen.length === 1 ? '' : 's'}` : `Add ${fresh} and update ${chosen.length - fresh}`}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
