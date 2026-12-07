// Folders for the lists a coach keeps: drills, plays, resources and film. A folder is a name that
// things are filed under. A thing is in one folder or none, and deleting a folder deletes nothing
// in it. The lists themselves (Browsers.tsx) are handed a `FolderKit` and draw the folders with it.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, type FolderKind, type FolderList } from '../api';
import { Modal } from './bits';
import { confirmDialog, promptDialog } from './dialogs';

export const FolderIcon = ({ size = 16 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.500 7.500a2 2 0 0 1 2-2h4l2 2.500h7a2 2 0 0 1 2 2v7.500a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
  </svg>
);

/** What a list needs to show folders and file things in them. */
export interface FolderKit {
  folders: { id: number; name: string }[];
  /** The folder a thing is in, or 0 for none. */
  of: (ref: string) => number;
  /** The folder that is open, or 0 for everything. */
  open: number;
  setOpen: (id: number) => void;
  /** Asks which folder a thing goes in. */
  file: (ref: string, title: string) => void;
  create: () => void;
  rename: (id: number) => void;
  remove: (id: number) => void;
  /** The box that asks which folder, and any error. Drawn once by the list. */
  dialog: ReactNode;
}

/**
 * The folders of one list. `scope` says whose: a sport's id for drills and plays, a team's id
 * for film, 0 for resources. Null while it is not known yet, and then there are no folders.
 */
export function useFolders(kind: FolderKind, scope: number | null | undefined): FolderKit | undefined {
  const [list, setList] = useState<FolderList>({ folders: [], items: {} });
  const [open, setOpen] = useState(0);
  const [filing, setFiling] = useState<{ ref: string; title: string } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setList({ folders: [], items: {} });
    setOpen(0);
    if (scope == null) return;
    let gone = false;
    api.folders(kind, scope).then((l) => !gone && setList(l), () => {});
    return () => {
      gone = true;
    };
  }, [kind, scope]);
  const failed = useCallback((e: unknown) => setError((e as Error).message), []);
  if (scope == null) return undefined;

  const create = async (then?: (id: number) => void) => {
    const name = await promptDialog({ title: 'New folder', body: 'What is it called?', confirmLabel: 'Create folder' });
    if (!name) return;
    setError('');
    api.addFolder(kind, scope, name).then((l) => (setList(l), then?.(l.made)), failed);
  };
  const place = (ref: string, folderId: number) => {
    setError('');
    api.placeInFolder(kind, scope, ref, folderId).then((l) => (setList(l), setFiling(null)), failed);
  };
  const inNow = filing ? list.items[filing.ref] || 0 : 0;
  return {
    folders: list.folders,
    of: (ref) => list.items[ref] || 0,
    // A folder that has since been deleted is not open any more.
    open: list.folders.some((f) => f.id === open) ? open : 0,
    setOpen,
    file: (ref, title) => (setError(''), setFiling({ ref, title })),
    create: () => void create(),
    rename: async (id) => {
      const f = list.folders.find((x) => x.id === id);
      if (!f) return;
      const name = await promptDialog({ title: 'Rename folder', initial: f.name, confirmLabel: 'Rename' });
      if (!name || name === f.name) return;
      setError('');
      api.renameFolder(id, name).then(setList, failed);
    },
    remove: async (id) => {
      const f = list.folders.find((x) => x.id === id);
      if (!f) return;
      if (!(await confirmDialog({ title: `Delete the folder "${f.name}"?`, body: 'Only the folder goes. Everything in it stays in the list, in no folder.', confirmLabel: 'Delete folder', danger: true }))) return;
      setError('');
      api.deleteFolder(id).then((l) => (setList(l), setOpen(0)), failed);
    },
    dialog: (
      <>
        {error && !filing && <p className="error">{error}</p>}
        {filing && (
          <Modal title="Move to folder" onClose={() => setFiling(null)}>
            <p className="muted small folder-pick-what">{filing.title}</p>
            {error && <p className="error">{error}</p>}
            <div className="folder-pick">
              {list.folders.map((f) => (
                <button key={f.id} type="button" className={inNow === f.id ? 'on' : ''} aria-pressed={inNow === f.id} onClick={() => place(filing.ref, f.id)}>
                  <FolderIcon />
                  <span>{f.name}</span>
                  {inNow === f.id && <small>It is here</small>}
                </button>
              ))}
              {inNow !== 0 && (
                <button type="button" onClick={() => place(filing.ref, 0)}>
                  <span>Take it out of its folder</span>
                </button>
              )}
              <button type="button" className="folder-pick-new" onClick={() => create((id) => place(filing.ref, id))}>
                <span>+ New folder</span>
              </button>
            </div>
          </Modal>
        )}
      </>
    ),
  };
}

/** The folders in the box down the left of a list: everything, each folder, and making a new one. */
export function FolderSide({ kit, refs }: { kit: FolderKit; /** Every thing in the list, for counting what each folder holds. */ refs: string[] }) {
  const count = (id: number) => refs.filter((r) => kit.of(r) === id).length;
  return (
    <section>
      <h2 className="side-h-icon">
        <FolderIcon size={14} />
        Folders
      </h2>
      <div className="ps-side-filter" role="group" aria-label="Folders">
        <button type="button" className={kit.open === 0 ? 'on' : ''} aria-pressed={kit.open === 0} onClick={() => kit.setOpen(0)}>
          <span>Everything</span>
          <span className="ps-side-count">{refs.length}</span>
        </button>
        {kit.folders.map((f) => (
          <button key={f.id} type="button" className={kit.open === f.id ? 'on' : ''} aria-pressed={kit.open === f.id} onClick={() => kit.setOpen(kit.open === f.id ? 0 : f.id)}>
            <span>
              <FolderIcon size={15} />
              {f.name}
            </span>
            <span className="ps-side-count">{count(f.id)}</span>
          </button>
        ))}
      </div>
      <div className="folder-side-foot">
        <button type="button" className="link small" onClick={kit.create}>
          + New folder
        </button>
        {kit.open !== 0 && (
          <>
            <button type="button" className="link small" onClick={() => kit.rename(kit.open)}>
              Rename
            </button>
            <button type="button" className="link small" onClick={() => kit.remove(kit.open)}>
              Delete
            </button>
          </>
        )}
      </div>
    </section>
  );
}

/** While searching: the folders whose names match, above what was found. Pressing one opens it. */
export function FolderHits({ kit, q, refs, onOpen }: { kit: FolderKit; q: string; refs: string[]; /** Told once a folder was opened, so the search can be cleared. */ onOpen: () => void }) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length ? kit.folders.filter((f) => words.every((w) => f.name.toLowerCase().includes(w))) : [];
  if (!hits.length) return null;
  return (
    <div className="folder-hits" role="group" aria-label="Folders that match">
      {hits.map((f) => {
        const n = refs.filter((r) => kit.of(r) === f.id).length;
        return (
          <button key={f.id} type="button" onClick={() => (kit.setOpen(f.id), onOpen())} title="Open this folder">
            <FolderIcon size={18} />
            <strong>{f.name}</strong>
            <span className="muted small">
              Folder · {n} item{n === 1 ? '' : 's'}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** The small button on a thing that files it in a folder. */
export function FileButton({ kit, refKey, title, className = '' }: { kit: FolderKit; refKey: string; title: string; className?: string }) {
  const f = kit.folders.find((x) => x.id === kit.of(refKey));
  return (
    <button type="button" className={`btn small icon-btn folder-btn ${f ? 'on' : ''} ${className}`} aria-label={f ? `${title} is in the folder ${f.name}. Move it` : `Move ${title} to a folder`} title={f ? `In the folder "${f.name}". Press to move it.` : 'Move to a folder'} onClick={() => kit.file(refKey, title)}>
      <FolderIcon size={17} />
    </button>
  );
}
