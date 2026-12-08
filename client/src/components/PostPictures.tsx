// Pictures sent with a team's announcement: choosing them when writing one, and showing them wherever it is read.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { Modal } from './bits';
import { prepareImage } from './ItemImages';

export const MAX_POST_PICTURES = 6;
const pictureUrl = (postId: number, fileId: number) => `/api/family/news/${postId}/files/${fileId}`;

/** Uploads the pictures chosen for an announcement, and gives back their ids. Done only once it is being sent. */
export async function uploadPictures(files: File[]): Promise<number[]> {
  const ids: number[] = [];
  for (const f of files) ids.push((await api.uploadImage(await prepareImage(f))).id);
  return ids;
}

const ClipIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3.500" y="5" width="17" height="14" rx="2.500" />
    <circle cx="9" cy="10" r="1.600" />
    <path d="m5 17 4.500-4 3.500 3 2.500-2 3.500 3" />
  </svg>
);

/** The button for adding pictures to an announcement being written, with a small look at each one chosen. */
export function PicturePick({ files, onChange, disabled }: { files: File[]; onChange: (files: File[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const add = (chosen: File[]) => {
    const pictures = chosen.filter((f) => f.type.startsWith('image/'));
    const next = [...files, ...pictures].slice(0, MAX_POST_PICTURES);
    setNote(pictures.length < chosen.length ? 'Only pictures can be added.' : files.length + pictures.length > MAX_POST_PICTURES ? `An announcement can carry ${MAX_POST_PICTURES} pictures at most.` : '');
    onChange(next);
  };
  return (
    <div className="post-pick">
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          add([...(e.target.files || [])]);
          e.target.value = '';
        }}
      />
      {files.length > 0 && (
        <ul className="post-pick-list">
          {files.map((f, i) => (
            <li key={urls[i]}>
              <img src={urls[i]} alt={f.name} />
              <button type="button" aria-label={`Remove ${f.name}`} title="Remove" disabled={disabled} onClick={() => onChange(files.filter((_, at) => at !== i))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn small post-pick-add" disabled={disabled || files.length >= MAX_POST_PICTURES} onClick={() => input.current?.click()}>
        <ClipIcon />
        {files.length ? 'Add another picture' : 'Add pictures'}
      </button>
      {note && <span className="muted small">{note}</span>}
    </div>
  );
}

/** The pictures that came with an announcement. Pressing one opens it large. `small` is for a tight list. */
export function PostPictures({ postId, images, small }: { postId?: number; images?: number[]; small?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!postId || !images?.length) return null;
  return (
    <>
      <ul className={`post-pics ${small ? 'small' : ''} ${images.length === 1 ? 'one' : ''}`}>
        {images.map((id, i) => (
          <li key={id}>
            <button type="button" aria-label={`Open picture ${i + 1} of ${images.length}`} onClick={() => setOpen(id)}>
              <img src={pictureUrl(postId, id)} alt="" loading="lazy" />
            </button>
          </li>
        ))}
      </ul>
      {open !== null && (
        <Modal title={images.length > 1 ? `Picture ${images.indexOf(open) + 1} of ${images.length}` : 'Picture'} onClose={() => setOpen(null)} wide>
          <img className="post-pic-full" src={pictureUrl(postId, open)} alt="" />
          {images.length > 1 && (
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setOpen(images[(images.indexOf(open) + images.length - 1) % images.length])}>
                ← Previous
              </button>
              <button type="button" className="btn" onClick={() => setOpen(images[(images.indexOf(open) + 1) % images.length])}>
                Next →
              </button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
