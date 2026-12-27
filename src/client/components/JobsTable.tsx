import type { FormEvent } from "react";
import type { JobDto } from "../../shared/types.js";
import { useEffect, useRef, useState } from "react";
import { ACTIVE_JOB_STATES } from "../../shared/types.js";
import { api } from "../api.js";
import { plainError } from "../problems.js";
import { formatDate, formatTime, jobReasons, useAsyncError } from "../util.js";
import { ConfirmButton } from "./ConfirmButton.js";
import { IconInbox } from "./Icons.js";
import { Button, EmptyState, Notice, NumberInput, SkeletonRows, StateBadge } from "./ui.js";

/** Same document, same settings, a chosen number of copies: proof one, then run the rest. */
function Reprint({ job, onDone, onError }: { job: JobDto; onDone: () => void; onError: (err: unknown) => void }) {
  const [copies, setCopies] = useState(Number(job.options.copies ?? 1) || 1);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.reprintJob(job.id, copies);
      onDone();
    }
    catch (err) {
      onError(err);
    }
    finally {
      setBusy(false);
    }
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <NumberInput className="control copies" min={1} max={999} aria-label={`Copies of ${job.filename}`} autoFocus value={copies} onChange={setCopies} />
      <Button type="submit" size="sm" variant="primary" loading={busy}>{copies === 1 ? "Print 1 copy" : `Print ${copies} copies`}</Button>
      <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
    </form>
  );
}

/** Keeps a printed job in the library under a name, with the preset it printed with. */
function Keep({ job, canShare, onDone, onError }: { job: JobDto; canShare: boolean; onDone: (name: string) => void; onError: (err: unknown) => void }) {
  const [name, setName] = useState(job.filename.replace(/\.[a-z0-9]+$/i, ""));
  const [scope, setScope] = useState<"global" | "user">(canShare ? "global" : "user");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.keepJob(job.id, { name, scope });
      onDone(name);
    }
    catch (err) {
      onError(err);
    }
    finally {
      setBusy(false);
    }
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <input className="control library-name" required aria-label="Library name" autoFocus value={name} onChange={e => setName(e.target.value)} />
      {canShare && (
        <select className="control" aria-label="Who can use it" value={scope} onChange={e => setScope(e.target.value as "global" | "user")}>
          <option value="global">Everyone</option>
          <option value="user">Only me</option>
        </select>
      )}
      <Button type="submit" size="sm" variant="primary" loading={busy}>Save</Button>
      <Button size="sm" variant="ghost" onClick={() => onDone("")}>Cancel</Button>
    </form>
  );
}

/** "Tried 3 times. Trying again at 9:41 am." */
function retrying({ state, attempts, nextAttemptAt }: JobDto): string | null {
  if (state !== "retrying" || !nextAttemptAt)
    return null;
  return `Tried ${attempts === 1 ? "once" : `${attempts} times`}. Trying again at ${formatTime(nextAttemptAt)}.`;
}

/** "12 of 40 pages printed", or just the count when the printer doesn't know the total. */
function pagesPrinted({ impressions, impressionsCompleted: done }: JobDto): string | null {
  if (!done)
    return null;
  return impressions ? `${done} of ${impressions} pages printed` : `${done} ${done === 1 ? "page" : "pages"} printed`;
}

interface Props {
  jobs: JobDto[] | null;
  error: string | null;
  showUser?: boolean;
  /** Admins can keep a job for everyone; others keep it for themselves. */
  canShare?: boolean;
  onChanged: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
}

export function JobsTable({ jobs, error, showUser, canShare = false, onChanged, emptyTitle = "No jobs yet", emptyDescription = "Jobs you print will show up here with what the printer said about them." }: Props) {
  const { error: actionError, fail, clear } = useAsyncError();
  const [reprinting, setReprinting] = useState<number | null>(null);
  const [keeping, setKeeping] = useState<number | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  const seenRef = useRef<Set<number>>(new Set());
  const firstRenderRef = useRef(true);

  useEffect(() => {
    if (jobs && firstRenderRef.current) {
      firstRenderRef.current = false;
      for (const j of jobs)
        seenRef.current.add(j.id);
    }
  }, [jobs]);

  async function cancel(id: number) {
    clear();
    try {
      await api.cancelJob(id);
      onChanged();
    }
    catch (err) {
      fail(err);
    }
  }

  if (!jobs)
    return <div className="table-wrap"><SkeletonRows /></div>;

  return (
    <div className="stack">
      {(error || actionError) && <Notice tone="error">{plainError(error ?? actionError ?? "")}</Notice>}
      {kept && <Notice tone="success">{`${kept} is in the Library.`}</Notice>}
      <div className="table-wrap">
        {jobs.length === 0
          ? <EmptyState icon={<IconInbox />} title={emptyTitle} description={emptyDescription} />
          : (
              <table className="table stacks jobs">
                <thead>
                  <tr>
                    <th className="num">#</th>
                    <th>Document</th>
                    <th>Status</th>
                    {showUser && <th>User</th>}
                    <th>Printer</th>
                    <th>Created</th>
                    <th className="actions"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => {
                    const isNew = !seenRef.current.has(job.id);
                    seenRef.current.add(job.id);
                    const detail = [
                      ...jobReasons(job.stateReasons),
                      job.stateMessage,
                      pagesPrinted(job),
                    ].filter(Boolean).join(" · ");
                    const copies = Number(job.options.copies ?? 1) || 1;
                    const keywords = [job.ippJobId !== null ? `IPP job ${job.ippJobId}` : null, ...job.stateReasons, job.error].filter(Boolean).join(" · ");
                    return (
                      <tr key={job.id} className={isNew ? "new" : undefined}>
                        <td className="num id muted">{job.id}</td>
                        <td className="lead">
                          <div className="primary">{job.filename}</div>
                          <div className="meta">{[`${copies} ${copies === 1 ? "copy" : "copies"}`, job.presetName].filter(Boolean).join(" · ")}</div>
                        </td>
                        <td className="status" title={keywords || undefined}>
                          <StateBadge state={job.state} reasons={job.stateReasons} />
                          {detail && <div className="meta">{detail}</div>}
                          {job.error && <div className="meta">{plainError(job.error)}</div>}
                          {retrying(job) && <div className="meta">{retrying(job)}</div>}
                        </td>
                        {showUser && <td className="user">{job.userName ?? "—"}</td>}
                        <td className="printer">{job.printerName ?? job.printerId}</td>
                        <td className="meta num created">{formatDate(job.createdAt)}</td>
                        <td className="actions">
                          {keeping === job.id && (
                            <Keep
                              job={job}
                              canShare={canShare}
                              onDone={(name) => {
                                setKeeping(null);
                                if (name)
                                  setKept(name);
                              }}
                              onError={(err) => {
                                setKeeping(null);
                                fail(err);
                              }}
                            />
                          )}
                          {reprinting === job.id && (
                            <Reprint
                              job={job}
                              onDone={() => {
                                setReprinting(null);
                                onChanged();
                              }}
                              onError={(err) => {
                                setReprinting(null);
                                fail(err);
                              }}
                            />
                          )}
                          {keeping !== job.id && reprinting !== job.id && (
                            <>
                              {job.fileRetained && (
                                <Button
                                  size="sm"
                                  onClick={() => {
                                    clear();
                                    setReprinting(job.id);
                                  }}
                                >
                                  Print again
                                </Button>
                              )}
                              {job.fileRetained && (
                                <Button
                                  size="sm"
                                  onClick={() => {
                                    clear();
                                    setKept(null);
                                    setKeeping(job.id);
                                  }}
                                >
                                  Save to Library
                                </Button>
                              )}
                              {(ACTIVE_JOB_STATES as readonly string[]).includes(job.state) && (
                                <ConfirmButton size="sm" label="Cancel job" confirmLabel="Cancel it?" onConfirm={() => void cancel(job.id)} />
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
      </div>
    </div>
  );
}
