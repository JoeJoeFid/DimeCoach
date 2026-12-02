// The Terms of Service and the Privacy Policy, for anyone to read, signed in or not. The words are
// kept in server/legal/terms-of-service.md and server/legal/privacy-policy.md and shown here unless
// a system administrator has put them away. Then only a system administrator sees them, marked as
// a draft.
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, type TermsDoc } from '../api';

/** A heading's place on the page, to jump to from the list of sections. */
const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** A line's words, with **bold** made bold, and a page of this site or an email address made a link. */
function words(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|[\w.+-]+@[\w-]+\.[\w.-]*\w|(?<![\w/])\/(?:privacy|terms)\b)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (/^[\w.+-]+@[\w-]+\.[\w.-]*\w$/.test(part)) return <a key={i} href={`mailto:${part}`}>{part}</a>;
    if (part === '/privacy' || part === '/terms') return <Link key={i} to={part}>{part === '/privacy' ? 'the Privacy Policy page' : 'the Terms of Service page'}</Link>;
    return part;
  });
}

interface Parsed {
  title: string;
  /** What comes before the first numbered section. */
  intro: ReactNode[];
  sections: { id: string; heading: string; body: ReactNode[] }[];
}

/** Reads the few kinds of line the documents are written in: headings, lists and paragraphs. */
function parse(text: string): Parsed {
  const out: Parsed = { title: '', intro: [], sections: [] };
  let into = out.intro;
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) {
      const lines = para;
      into.push(
        <p key={into.length}>
          {lines.map((l, i) => (
            <span key={i}>
              {i > 0 && <br />}
              {words(l)}
            </span>
          ))}
        </p>,
      );
    }
    if (list.length) {
      const items = list;
      into.push(
        <ul key={into.length}>
          {items.map((l, i) => (
            <li key={i}>{words(l)}</li>
          ))}
        </ul>,
      );
    }
    para = [];
    list = [];
  };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) flush();
    else if (line.startsWith('# ')) (flush(), (out.title = line.slice(2)));
    // The date is shown under the title, in a place of its own.
    else if (/^Last updated:/i.test(line)) flush();
    else if (line.startsWith('## ')) {
      flush();
      const heading = line.slice(3);
      const section = { id: slug(heading), heading, body: [] as ReactNode[] };
      out.sections.push(section);
      into = section.body;
    } else if (line.startsWith('### ')) (flush(), into.push(<h3 key={into.length}>{line.slice(4)}</h3>));
    else if (line.startsWith('- ')) {
      if (para.length) flush();
      list.push(line.slice(2));
    } else {
      if (list.length) flush();
      para.push(line);
    }
  }
  flush();
  return out;
}

export default function Terms({ which = 'terms' }: { which?: 'terms' | 'privacy' }) {
  const [doc, setDoc] = useState<TermsDoc | null>(null);
  const [missing, setMissing] = useState(false);
  const name = which === 'terms' ? 'Terms of Service' : 'Privacy Policy';
  useEffect(() => {
    let alive = true;
    setDoc(null);
    setMissing(false);
    window.scrollTo(0, 0);
    (async () => {
      const shown = await (which === 'terms' ? api.terms() : api.privacy()).catch(() => null);
      if (shown?.on && shown.text) return alive && setDoc(shown);
      // Put away: a system administrator still sees the draft. Anyone else is told there is nothing here.
      const draft = await (which === 'terms' ? api.adminTerms() : api.adminPrivacy()).catch(() => null);
      if (!alive) return;
      if (draft?.text) setDoc(draft);
      else setMissing(true);
    })();
    return () => {
      alive = false;
    };
  }, [which]);
  useEffect(() => {
    document.title = `${name} · Dime Coach`;
  }, [name]);
  const page = doc?.text ? parse(doc.text) : null;
  const contents = page && page.sections.length > 1 && (
    <ol>
      {page.sections.map((s) => (
        <li key={s.id}>
          <a href={`#${s.id}`}>{s.heading.replace(/^\d+\.\s*/, '')}</a>
        </li>
      ))}
    </ol>
  );
  return (
    <div className="legal">
      <header className="legal-top">
        <Link to="/" className="legal-brand">
          <img src="/favicon.svg" alt="" width="28" height="28" />
          Dime Coach
        </Link>
        <nav className="seg legal-tabs" aria-label="Which document">
          <Link to="/terms" className={which === 'terms' ? 'on' : ''} aria-current={which === 'terms' ? 'page' : undefined}>
            Terms of Service
          </Link>
          <Link to="/privacy" className={which === 'privacy' ? 'on' : ''} aria-current={which === 'privacy' ? 'page' : undefined}>
            Privacy Policy
          </Link>
        </nav>
      </header>
      {missing && (
        <div className="legal-card">
          <h1>{name}</h1>
          <p className="muted">The {name} {which === 'terms' ? 'have' : 'has'} not been posted yet.</p>
        </div>
      )}
      {!doc && !missing && <p className="muted legal-wait">Loading…</p>}
      {page && doc && (
        <div className={`legal-layout ${contents ? '' : 'plain'}`}>
          {contents && (
            <>
              {/* Beside the words on a wide screen; folded away above them on a narrow one. */}
              <nav className="legal-contents" aria-label="Sections">
                <strong>On this page</strong>
                {contents}
              </nav>
              <details className="legal-contents-fold">
                <summary>On this page</summary>
                {contents}
              </details>
            </>
          )}
          <article className="legal-card">
            {!doc.on && (
              <p className="legal-draft" role="status">
                <strong>Draft.</strong> This is not posted, and only a system administrator can see it.
                {!!doc.blanks?.length && ` Still to fill in: ${doc.blanks.join(', ')}.`}
              </p>
            )}
            <h1>{page.title || name}</h1>
            {doc.updated && <p className="legal-updated">Last updated {doc.updated}</p>}
            <div className="legal-intro">{page.intro}</div>
            {page.sections.map((s) => (
              <section key={s.id} id={s.id}>
                <h2>{s.heading}</h2>
                {s.body}
              </section>
            ))}
            <p className="legal-end">
              <a href="#top" onClick={(e) => (e.preventDefault(), window.scrollTo({ top: 0, behavior: 'smooth' }))}>
                Back to the top
              </a>
              <Link to={which === 'terms' ? '/privacy' : '/terms'}>Read the {which === 'terms' ? 'Privacy Policy' : 'Terms of Service'} →</Link>
            </p>
          </article>
        </div>
      )}
    </div>
  );
}
