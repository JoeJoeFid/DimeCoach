// The Terms of Service and the Privacy Policy, for anyone to read, signed in or not. The words are
// kept in docs/terms-of-service.md and docs/privacy-policy.md on the server and shown here once the
// system administrator has switched them on. Until then only a system administrator sees them,
// marked as a draft.
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, type TermsDoc } from '../api';

/** A line's words, with **bold** made bold. */
function words(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : part));
}

/** The few kinds of line the terms are written in: headings, lists and paragraphs. */
function blocks(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const lines = text.replace(/\r/g, '').split('\n');
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) {
      const lines = para;
      out.push(
        <p key={out.length}>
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
      out.push(
        <ul key={out.length}>
          {items.map((l, i) => (
            <li key={i}>{words(l)}</li>
          ))}
        </ul>,
      );
    }
    para = [];
    list = [];
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) flush();
    else if (line.startsWith('### ')) (flush(), out.push(<h3 key={out.length}>{line.slice(4)}</h3>));
    else if (line.startsWith('## ')) (flush(), out.push(<h2 key={out.length}>{line.slice(3)}</h2>));
    else if (line.startsWith('# ')) (flush(), out.push(<h1 key={out.length}>{line.slice(2)}</h1>));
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
    (async () => {
      const shown = await (which === 'terms' ? api.terms() : api.privacy()).catch(() => null);
      if (shown?.on && shown.text) return alive && setDoc(shown);
      // Not posted yet: a system administrator still sees the draft. Anyone else is told there is nothing here.
      const draft = await (which === 'terms' ? api.adminTerms() : api.adminPrivacy()).catch(() => null);
      if (!alive) return;
      if (draft?.text) setDoc(draft);
      else setMissing(true);
    })();
    return () => {
      alive = false;
    };
  }, [which]);
  return (
    <div className="terms-page">
      <p className="terms-back">
        <Link to="/">← Dime Coach</Link>
        <Link to={which === 'terms' ? '/privacy' : '/terms'}>{which === 'terms' ? 'Privacy Policy' : 'Terms of Service'}</Link>
      </p>
      {missing && <p className="muted">The {name} {which === 'terms' ? 'have' : 'has'} not been posted yet.</p>}
      {!doc && !missing && <p className="muted">Loading…</p>}
      {doc && !doc.on && (
        <p className="terms-draft" role="status">
          <strong>Draft.</strong> This is not posted, and only a system administrator can see it.
          {!!doc.blanks?.length && ` Still to fill in: ${doc.blanks.join(', ')}.`}
        </p>
      )}
      {doc?.text && <article className="terms-text">{blocks(doc.text)}</article>}
    </div>
  );
}
