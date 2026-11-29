// What a coach sees where their plan does not include something: the thing is named and
// explained, not hidden, with who to ask about it.
import type { FeatureKey } from '../api';
import { useApp } from '../App';

const ABOUT: Partial<Record<FeatureKey, [string, string]>> = {
  filmroom: ['Filmroom', 'Watching saved game video, and cutting it into clips and reels to share with the team.'],
  playbook: ['Playbook', 'Drawing plays, playing them back step by step, and printing them.'],
  stats: ['Stats', 'Season and player stats from the games you score, with shot charts and what wins.'],
  broadcast: ['Live broadcasting', 'Showing a game live from a phone or tablet to the people who follow the team.'],
};

/** Whether the signed-in coach's plan includes something. */
export function useFeature(key: FeatureKey): boolean {
  const { user } = useApp();
  return user.features?.[key] !== false;
}

/** A small padlock, for the menu beside something that is locked. */
export const LockMark = () => (
  <svg className="lock-mark" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Not on your plan">
    <path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" />
  </svg>
);

/** The page shown in place of something the plan does not include. */
export function Locked({ feature }: { feature: FeatureKey }) {
  const [name, about] = ABOUT[feature] ?? [feature, ''];
  return (
    <div className="page">
      <div className="card locked">
        <span className="locked-sign" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" />
          </svg>
        </span>
        <h1>{name} is not on your plan</h1>
        <p>{about}</p>
        <p className="muted">
          You coach under your organization's plan, and it does not include {name.toLowerCase()}. Ask whoever runs your organization about a plan that does. A plan of your own would include it too.
        </p>
      </div>
    </div>
  );
}
