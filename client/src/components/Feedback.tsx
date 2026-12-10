// "Feedback", at the top right of every page: a few words to the people who run Dime Coach, from wherever someone is.
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api';
import { Field, Modal } from './bits';
import { showDone } from './toasts';

const KINDS = ['General feedback', 'Feature request', 'Something is not working', 'Question'];

export default function Feedback() {
  const where = useLocation().pathname;
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState(KINDS[0]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async () => {
    setBusy(true);
    try {
      await api.sendFeedback({ kind, body, page: where });
      setOpen(false);
      setBody('');
      setKind(KINDS[0]);
      setError('');
      showDone('Feedback sent. Thank you.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="feedback-btn" aria-label="Send feedback to Dime Coach" title="Send feedback to Dime Coach" onClick={() => setOpen(true)}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
        </svg>
        <span>Feedback</span>
      </button>
      {open && (
        <Modal title="Send feedback to Dime Coach" onClose={() => !busy && setOpen(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <Field label="What kind of feedback (optional)">
              <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
                {KINDS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </Field>
            <Field label="Your feedback">
              <textarea className="input" rows={6} maxLength={4000} autoFocus value={body} onChange={(e) => setBody(e.target.value)} placeholder="What is on your mind?" />
            </Field>
            <p className="muted small">This goes to the people who run Dime Coach, with your name, so they can write back.</p>
            {error && <p className="error">{error}</p>}
            <div className="modal-foot">
              <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={busy || !body.trim()}>
                {busy ? 'Sending…' : 'Send feedback'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
