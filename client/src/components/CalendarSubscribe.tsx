import { useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { Modal } from './bits';

/**
 * The way to put a team's schedule in a person's own calendar app: a small tile beside a schedule,
 * and behind its button the person's own private link, with the quick ways to add it.
 * `team` is the team's number for a coach, and what the team's page is called for everyone else.
 */
export default function CalendarSubscribe({ team, coach }: { team: number | string; coach?: boolean }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [sample, setSample] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const show = async () => {
    setOpen(true);
    setError('');
    setCopied(false);
    try {
      const r = await api.calendarLink(team, !!coach);
      setUrl(r.url);
      setSample(!!r.preview);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const reset = async () => {
    if (!window.confirm('Make a new link? The old one stops working, so any calendar using it will need the new one.')) return;
    setBusy(true);
    setError('');
    try {
      setUrl((await api.resetCalendarLink(team, !!coach)).url);
      setCopied(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError('Could not copy it. Select the link and copy it by hand.');
    }
  };
  // Calendar apps on a phone or a Mac open a link written this way as a calendar to subscribe to.
  const webcal = url.replace(/^https?:/, 'webcal:');

  return (
    <section className="side-tile small" aria-label="Add the schedule to your calendar">
      <div className="side-tile-row">
        <span className="side-tile-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 6h14v14H5ZM5 10h14M9 3.500V7M15 3.500V7M12 12.500v5M9.500 15h5" />
          </svg>
        </span>
        <span className="side-tile-words">
          <h2>Your calendar</h2>
          <span className="side-tile-text">See this schedule on your phone</span>
        </span>
      </div>
      <button type="button" className="btn small side-tile-go" onClick={show}>
        Subscribe
      </button>
      {/* Put on the page itself: the box beside a schedule sits under the page's heading. */}
      {open && createPortal(
        <Modal title="Add this schedule to your calendar" onClose={() => setOpen(false)}>
          <div className="cal-sub">
            <p>Subscribe once, and practices and games show up in your own calendar and keep themselves up to date.</p>
            {error && <p className="error">{error}</p>}
            {sample && <p className="muted small">This is a preview. Each person on the team gets a link of their own here.</p>}
            {url && (
              <>
                <div className="cal-sub-ways">
                  <a className="btn primary" href={sample ? undefined : webcal} aria-disabled={sample}>
                    Apple or phone calendar
                  </a>
                  <a className="btn" href={sample ? undefined : `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`} target="_blank" rel="noreferrer" aria-disabled={sample}>
                    Google Calendar
                  </a>
                </div>
                <label className="cal-sub-link">
                  <span className="field-label">Or copy the link into any calendar app</span>
                  <span className="cal-sub-copy">
                    <input className="input" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
                    <button type="button" className="btn" onClick={copy} disabled={sample}>
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </span>
                </label>
                <p className="muted small">
                  This link is yours alone: anyone who has it can see the schedule, so do not pass it on. Changes can take up to a day to reach Google Calendar.
                </p>
                {!sample && (
                  <button type="button" className="link small" onClick={reset} disabled={busy}>
                    Make a new link
                  </button>
                )}
              </>
            )}
          </div>
        </Modal>,
        document.body,
      )}
    </section>
  );
}
