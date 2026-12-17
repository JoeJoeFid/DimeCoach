// An upload as a card: what is going and how far, a striped bar, and under it the speed, how much
// has gone and how long is left. On the page it was begun from, and in the corner of the screen
// once that page has been left.
import { cancelUpload, useStrayUploads, type UploadJob } from '../uploads';
import { confirmDialog } from './dialogs';

const megabits = (bits: number) => {
  const m = bits / 1_000_000;
  return m >= 10 ? m.toFixed(0) : m.toFixed(1);
};
const megabytes = (bytes: number) => {
  const m = bytes / (1024 * 1024);
  return m >= 1024 ? `${(m / 1024).toFixed(2)} GB` : `${m >= 10 ? m.toFixed(0) : m.toFixed(1)} MB`;
};
const timeLeft = (seconds: number) => {
  if (seconds < 60) return 'under a minute left';
  const mins = Math.round(seconds / 60);
  return mins < 60 ? `about ${mins} min left` : `about ${Math.floor(mins / 60)} hr ${mins % 60} min left`;
};

/** Stops an upload that is going, once the person has said they mean it. */
export async function askCancelUpload(job: UploadJob) {
  const ok = await confirmDialog({
    title: `Cancel the upload of "${job.name}"?`,
    body: 'What has been sent so far is thrown away. To have it, the video would have to be uploaded again from the start.',
    confirmLabel: 'Cancel the upload',
    danger: true,
  });
  if (ok) cancelUpload(job.id);
}

const LABEL: Record<UploadJob['state'], string> = { reading: 'Reading the video', sending: 'Uploading', done: 'Uploaded', failed: 'Not uploaded' };

export function UploadCard({ job, corner }: { job: UploadJob; /** In the corner of the screen: smaller, and closed with a cross. */ corner?: boolean }) {
  const going = job.state === 'reading' || job.state === 'sending';
  const pct = Math.floor(job.share * 100);
  const left = job.state === 'sending' && job.speed > 0 && job.share < 1 ? ((job.of - job.sent) * 8) / job.speed : null;
  const close = () => (going ? void askCancelUpload(job) : cancelUpload(job.id));
  return (
    <div className={`gv-up ${job.state} ${corner ? 'corner' : ''}`} role="group" aria-label={`${LABEL[job.state]}: ${job.name}`}>
      <div className="gv-up-head">
        <span className="gv-up-what">
          <span className="gv-up-label">{LABEL[job.state]}</span>
          <strong title={job.name}>{job.name}</strong>
        </span>
        {job.state === 'sending' && (
          <span className="gv-up-pct">
            {pct}
            <i>%</i>
          </span>
        )}
        {corner && (
          <button type="button" className="btn ghost gv-up-x" aria-label={going ? `Cancel the upload of ${job.name}` : 'Dismiss'} title={going ? 'Cancel the upload' : 'Dismiss'} onClick={close}>
            ✕
          </button>
        )}
      </div>
      {job.state !== 'failed' && (
        <div className="gv-up-bar" role="progressbar" aria-label={`Uploading ${job.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.state === 'reading' ? undefined : pct}>
          <span style={job.state === 'reading' ? undefined : { width: `${job.share * 100}%` }} />
        </div>
      )}
      {going ? (
        <>
          <div className="gv-up-foot">
            <span className="gv-up-stats">
              <span className="gv-up-speed" title="Upload speed, over the last several seconds">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 19V5M6 11l6-6 6 6" />
                </svg>
                <b>{job.speed > 0 ? megabits(job.speed) : '–'}</b> Mbps
              </span>
              {job.of > 0 && (
                <span>
                  {megabytes(job.sent)} of {megabytes(job.of)}
                </span>
              )}
              {left !== null && <span>{timeLeft(left)}</span>}
            </span>
            {!corner && (
              <button type="button" className="btn small" onClick={close}>
                Cancel
              </button>
            )}
          </div>
          {!corner && <span className="muted small">It carries on if you go to another page, and is shown in the corner of the screen. Keep the site open until it is done.</span>}
        </>
      ) : (
        job.note && <span className={job.state === 'failed' ? 'error small' : 'small'}>{job.note}</span>
      )}
    </div>
  );
}

/** A page's own uploads, on the page. Nothing while there are none. */
export function UploadCards({ jobs }: { jobs: UploadJob[] }) {
  if (jobs.length === 0) return null;
  return (
    <div className="gv-up-list">
      {jobs.map((j) => (
        <UploadCard key={j.id} job={j} />
      ))}
    </div>
  );
}

/** Mount once near the app root: the uploads going on whose page has been left, in the lower right corner. */
export function UploadDock() {
  const jobs = useStrayUploads();
  if (jobs.length === 0) return null;
  return (
    <div className="up-dock" role="region" aria-label="Uploads">
      {jobs.map((j) => (
        <UploadCard key={j.id} job={j} corner />
      ))}
    </div>
  );
}
