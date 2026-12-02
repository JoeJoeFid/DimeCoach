import { api, type AdminSettings } from '../api';

const MODES: { id: AdminSettings['registration_mode']; label: string; text: string }[] = [
  { id: 'closed', label: 'Closed', text: 'Only you create accounts, under "Add a person".' },
  {
    id: 'open',
    label: 'Open sign-up',
    text: 'Anyone can create an account with an email and a password and start using it straight away. No email is sent, so nothing checks that the address is really theirs.',
  },
  {
    id: 'verify',
    label: 'Sign-up with email confirmation',
    text: 'Anyone can create an account, but they must open a link sent to their email address before they can sign in.',
  },
];

/**
 * How people get an account: not at all by themselves, by signing up, or by signing up and
 * confirming their email address. `run` does the change and reloads the settings.
 */
export default function RegistrationCard({ settings, run }: { settings: AdminSettings; run: (fn: () => Promise<unknown>, done?: string) => void }) {
  const email = settings.mailer.configured;
  return (
    <div className="card">
      <h2>How people sign up</h2>
      <div className="reg-modes" role="radiogroup" aria-label="How people sign up">
        {MODES.map((m) => {
          const blocked = m.id === 'verify' && !email;
          return (
            <label key={m.id} className={`reg-mode ${settings.registration_mode === m.id ? 'on' : ''} ${blocked ? 'blocked' : ''}`}>
              <input
                type="radio"
                name="registration-mode"
                checked={settings.registration_mode === m.id}
                disabled={blocked}
                onChange={() => run(() => api.adminSetSettings({ registration_mode: m.id }), m.id === 'closed' ? 'Sign-up is closed.' : `${m.label} is on.`)}
              />
              <span>
                <strong>{m.label}</strong>
                <span className="muted small">
                  {m.text}
                  {blocked && ' Not available yet: no email service is connected.'}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      <p className="muted small reg-status">
        {!email
          ? 'Email: no email service is connected.'
          : settings.mailer.transport === 'log'
            ? 'Email is in test mode: messages are printed in the server console, not sent.'
            : 'Email is connected.'}
        {settings.registration_mode === 'verify' && !settings.registration_open && ' Sign-up is closed until email works again.'}
      </p>
      {email && (
        <button className="btn small" onClick={() => run(() => api.adminTestEmail(), 'Test email sent to your own address. Check your inbox.')}>
          Send me a test email
        </button>
      )}
      {/* The Terms of Service: off until they have been read over and their blanks filled in. */}
      <div className="reg-terms">
        <h3>Terms of Service and Privacy Policy</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.terms_on}
            disabled={!settings.terms_on && (!settings.terms_found || settings.terms_blanks.length > 0)}
            onChange={(e) => run(() => api.adminSetSettings({ terms_on: e.target.checked }), e.target.checked ? 'The Terms of Service and the Privacy Policy are posted, and everyone making an account is asked to agree to them.' : 'The Terms of Service and the Privacy Policy are put away.')}
          />
          <span>Post the Terms of Service and the Privacy Policy, and ask everyone making an account to agree to them</span>
        </label>
        <p className="muted small">
          {!settings.terms_found
            ? 'No terms were found. They are kept in server/legal/terms-of-service.md.'
            : settings.terms_blanks.length > 0
              ? `They cannot be posted yet: ${settings.terms_blanks.length} ${settings.terms_blanks.length === 1 ? 'blank is' : 'blanks are'} still to fill in, in server/legal/terms-of-service.md or server/legal/privacy-policy.md (${settings.terms_blanks.join(', ')}).`
              : settings.terms_on
                ? 'Anyone can read them, and everyone making an account ticks a box for each. People who already have an account are not asked.'
                : 'They are put away: nobody is asked to agree, and only a system administrator can read them.'}{' '}
          {settings.terms_found && (
            <a href="/terms" target="_blank" rel="noopener">
              {settings.terms_on ? 'Read the terms' : 'Read the draft terms'}
            </a>
          )}
          {settings.privacy_found && (
            <>
              {' · '}
              <a href="/privacy" target="_blank" rel="noopener">
                {settings.terms_on ? 'Read the privacy policy' : 'Read the draft privacy policy'}
              </a>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
