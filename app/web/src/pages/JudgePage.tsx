import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { BAR_LOOKS, type JudgePair, type JudgeRenderInfo, type JudgeStatus } from '@fx/shared';
import { api, ApiRequestError, errorMessage } from '../api';
import { Shell } from '../components/Shell';
import ui from '../components/ui.module.css';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import css from './JudgePage.module.css';

type Choice = '1' | '2' | '0' | 'S';
const pairKey = (p: NonNullable<JudgePair>) => [p.a.id, p.b.id].sort().join(':');
const pct = (n: number | null) => (n === null ? 'not yet' : `${Math.round(n * 100)} %`);

/** "about 12 min left", "under a minute left". */
function timeLeft(s: number): string {
  if (s < 60) return 'under a minute left';
  if (s < 3600) return `about ${Math.round(s / 60)} min left`;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return `about ${h} h ${m} min left`;
}

/** The render queue: a bar of done, failed and waiting, the time left, and why it waits when it cannot move. */
function RenderQueue({ r }: { r: JudgeStatus['renders'] }) {
  const total = r.done + r.failed + r.pending;
  if (total === 0) return <p className={css.note}>No renders yet. Import effects to start.</p>;
  const w = (n: number) => `${(n / total) * 100}%`;
  return (
    <div className={css.queue} data-testid="judge-queue">
      <div
        className={css.bar}
        role="progressbar"
        aria-label="Renders made"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={r.done + r.failed}
      >
        <span className={css.barDone} style={{ width: w(r.done) }} />
        <span className={css.barFailed} style={{ width: w(r.failed) }} />
      </div>
      <p className={css.note} data-testid="judge-queue-counts">
        {r.done} done · {r.pending} waiting{r.failed ? ` · ${r.failed} failed` : ''}
      </p>
      {r.paused ? (
        <p className={css.paused} role="status" data-testid="judge-queue-paused">
          Paused. {r.paused}
        </p>
      ) : r.pending > 0 ? (
        <p className={css.note} data-testid="judge-queue-eta">
          {r.secondsLeft !== null
            ? `${timeLeft(r.secondsLeft)} (${r.secondsPerRender} s per render, ${r.concurrency} at once)`
            : `Making the first render${r.concurrency > 1 ? `s, ${r.concurrency} at once` : ''}…`}
        </p>
      ) : null}
      {r.lastError && (r.pending > 0 || r.failed > 0) && (
        <p className={css.note} title={r.lastError}>
          Latest error: {r.lastError}
        </p>
      )}
    </div>
  );
}

/** Loads both pictures of a pair before it is shown, so the next pair appears at once. */
function preload(p: JudgePair) {
  if (!p) return;
  for (const r of [p.a, p.b]) new Image().src = r.sheetUrl;
}

function Side({ n, r, video }: { n: '1' | '2'; r: JudgeRenderInfo; video: RefObject<HTMLVideoElement | null> }) {
  return (
    <figure className={css.side} data-testid={`judge-side-${n}`}>
      <div className={css.sideHead}>
        <span className={css.key}>{n}</span>
        <strong>{r.label}</strong>
        <span className={css.note}>
          {r.stylePack}
          {r.askedStyle && r.askedStyle !== r.gotStyle ? ` · asked ${r.askedStyle}` : ''}
        </span>
      </div>
      {r.clipUrl ? (
        <>
          {/* played by the page, both clips from the same start (R starts them again) */}
          <video ref={video} className={css.clip} src={r.clipUrl} muted loop playsInline preload="auto" aria-label={`Clip of ${r.label}`} />
          <img className={css.strip} src={r.sheetUrl} alt={`Five frames of ${r.label}`} />
        </>
      ) : (
        <img className={css.sheet} src={r.sheetUrl} alt={`Five frames of ${r.label}`} />
      )}
      {r.request && (
        <figcaption className={css.request} title={r.request}>
          {r.request}
        </figcaption>
      )}
    </figure>
  );
}

/**
 * Plays the two clips of a pair in step: both wait until they can play, then start together from the beginning, and
 * loop. `restart` puts both back to the start at once.
 */
function useSyncedClips(pair: JudgePair | undefined) {
  const a = useRef<HTMLVideoElement | null>(null);
  const b = useRef<HTMLVideoElement | null>(null);
  const restart = useCallback(() => {
    const vs = [a.current, b.current].filter((v): v is HTMLVideoElement => v !== null);
    for (const v of vs) {
      v.pause();
      v.currentTime = 0;
    }
    for (const v of vs) void v.play().catch(() => undefined);
  }, []);
  const key = pair ? `${pair.a.id}:${pair.b.id}` : '';
  useEffect(() => {
    const vs = [a.current, b.current].filter((v): v is HTMLVideoElement => v !== null);
    if (vs.length === 0) return;
    const ready = () => vs.every((v) => v.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA);
    // once per pair: seeking back to the start fires canplay again
    let started = false;
    const onReady = () => {
      if (started || !ready()) return;
      started = true;
      restart();
    };
    for (const v of vs) v.addEventListener('canplay', onReady);
    onReady();
    return () => {
      for (const v of vs) v.removeEventListener('canplay', onReady);
    };
  }, [key, restart]);
  return { a, b, restart };
}

/**
 * The rating page of the judge model (spec 60), for admins: two renders of the same style, keys 1 and 2 pick the
 * better one, 0 says equal, S says the two differ in style (skipped for quality). The next pair is loaded while the
 * current one is looked at, so 300 picks fit in an hour.
 */
export function JudgePage() {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ['judge', 'status'],
    queryFn: api.judgeStatus,
    retry: false,
    // while renders are made, the queue and the first pairs show as they come
    refetchInterval: (q) => (q.state.data && (q.state.data.renders.pending > 0 || q.state.data.training) ? 3000 : false),
  });
  const [pair, setPair] = useState<JudgePair | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{ picks: number; first: number | null; last: number | null }>({ picks: 0, first: null, last: null });
  const next = useRef<Promise<JudgePair> | null>(null);
  const clips = useSyncedClips(pair ?? undefined);
  const restartClips = clips.restart;
  const done = useRef<string[]>([]);
  // spec 92e: "all" asks the usual pairs; a look asks two exemplars of that look, which calibrate the bar
  const [bar, setBar] = useState<string>('all');

  const fetchNext = useCallback(
    (exclude: string[]) => {
      const p = api.judgePair(exclude.slice(-40), bar === 'all' ? null : bar);
      p.then(preload, () => undefined);
      return p;
    },
    [bar],
  );

  useEffect(() => {
    if (status.data?.admin && pair === undefined) {
      fetchNext([]).then(
        (p) => {
          setPair(p);
          if (p) next.current = fetchNext([pairKey(p)]);
        },
        (err: unknown) => setError(errorMessage(err)),
      );
    }
  }, [status.data?.admin, pair, fetchNext]);

  // nothing to rate yet: ask again whenever more renders are done (two of one style make the first pair)
  const doneRenders = status.data?.renders.done;
  useEffect(() => {
    if (pair !== null || !doneRenders) return;
    let live = true;
    fetchNext(done.current).then(
      (p) => {
        if (!live || !p) return;
        setPair(p);
        next.current = fetchNext([...done.current, pairKey(p)]);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [pair, doneRenders, fetchNext]);

  const choose = useCallback(
    async (choice: Choice) => {
      if (!pair) return;
      const key = pairKey(pair);
      done.current.push(key);
      const shown = pair;
      // show the prefetched pair at once; the pick is sent meanwhile
      let upcoming = next.current ? await next.current.catch(() => null) : null;
      if (!upcoming || pairKey(upcoming) === key || done.current.includes(pairKey(upcoming))) upcoming = await fetchNext(done.current).catch(() => null);
      setPair(upcoming);
      next.current = upcoming ? fetchNext([...done.current, pairKey(upcoming)]) : null;
      try {
        await api.judgePick({ a: shown.a.id, b: shown.b.id, choice });
        const now = Date.now();
        setSession((s) => ({ picks: s.picks + 1, first: s.first ?? now, last: now }));
        if ((session.picks + 1) % 10 === 0) void qc.invalidateQueries({ queryKey: ['judge', 'status'] });
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [pair, fetchNext, qc, session.picks],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toUpperCase();
      if (k === 'R') {
        e.preventDefault();
        restartClips();
        return;
      }
      if (k === '1' || k === '2' || k === '0' || k === 'S') {
        e.preventDefault();
        void choose(k);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [choose, restartClips]);

  const importBench = useMutation({
    mutationFn: api.judgeImportBench,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['judge', 'status'] });
      setPair(undefined);
    },
  });

  const importEffects = useMutation({
    mutationFn: api.judgeImportEffects,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['judge', 'status'] });
      setPair(undefined);
    },
  });

  const refreshStatus = () => void qc.invalidateQueries({ queryKey: ['judge', 'status'] });
  const train = useMutation({ mutationFn: api.judgeTrain, onSettled: refreshStatus });
  const rollback = useMutation({ mutationFn: () => api.judgeRollback(), onSettled: refreshStatus });
  const calibrate = useMutation({ mutationFn: api.judgeCalibrateBar, onSettled: refreshStatus });
  const pickBar = (v: string) => {
    setBar(v);
    next.current = null;
    setPair(undefined);
  };

  const crumbs = [{ label: 'Projects', to: '/' }, { label: 'Judge' }];
  if (status.isError) {
    const forbidden = status.error instanceof ApiRequestError && status.error.status === 403;
    return (
      <Shell crumbs={crumbs}>
        {forbidden ? (
          <EmptyState title="The rating page is for admins">
            <p>Admins are set with JUDGE_ADMIN_EMAILS on the server. Everyone can rate their own effects in the studio.</p>
          </EmptyState>
        ) : (
          <ErrorState error={status.error} what="rating page" onRetry={() => void status.refetch()} />
        )}
      </Shell>
    );
  }
  const s = status.data;
  // picks per hour from the first to the latest pick of this session (at least a minute, so it starts sensibly)
  const hours = Math.max(((session.last ?? 0) - (session.first ?? 0)) / 3_600_000, 1 / 60);

  return (
    <Shell crumbs={crumbs}>
      <div className={css.page}>
        <section className={css.pair} aria-label="Which is better?">
          <label className={css.note}>
            Pairs{' '}
            <select value={bar} onChange={(e) => pickBar(e.target.value)} data-testid="judge-bar-mode">
              <option value="all">all renders</option>
              {BAR_LOOKS.map((l) => (
                <option key={l} value={l}>
                  the bar: {l.replace('_', '-')} exemplars
                </option>
              ))}
            </select>
          </label>
          {pair === undefined && <LoadingState inline label="Loading the next pair" />}
          {pair === null && (
            <div className={ui.empty}>
              <p>
                {s && s.renders.pending > 0
                  ? 'No pair yet: the first pair shows here as soon as two renders of one style are made.'
                  : 'No pair left to rate. Import effects, or renders appear here once a rating or a bench report names them.'}
              </p>
            </div>
          )}
          {pair && (
            <>
              <div className={css.sides}>
                <Side n="1" r={pair.a} video={clips.a} />
                <Side n="2" r={pair.b} video={clips.b} />
              </div>
              <div className={css.choices}>
                <button type="button" className={ui.button} onClick={() => void choose('1')}>
                  1 is better
                </button>
                <button type="button" className={ui.button} onClick={() => void choose('2')}>
                  2 is better
                </button>
                <button type="button" className={ui.button} onClick={() => void choose('0')}>
                  0 Equal
                </button>
                <button type="button" className={ui.button} onClick={() => void choose('S')}>
                  S Different style, skip
                </button>
              </div>
            </>
          )}
          {error && (
            <div className={ui.error} role="alert">
              {error}
            </div>
          )}
        </section>

        <aside className={css.panel} aria-label="Judge status" data-testid="judge-status">
          <h2>This session</h2>
          <dl className={css.stats}>
            <dt>Picks</dt>
            <dd data-testid="judge-session-picks">{session.picks}</dd>
            <dt>Per hour</dt>
            <dd>{Math.round(session.picks / hours)}</dd>
            <dt>Today</dt>
            <dd>{s?.picksToday ?? '…'}</dd>
          </dl>
          <h2>Model</h2>
          <dl className={css.stats}>
            <dt>Current version</dt>
            <dd>{s?.current ? `v${s.current.version}` : 'none yet'}</dd>
            <dt>Held-out accuracy</dt>
            <dd>{pct(s?.current?.heldOutAccuracy ?? null)}</dd>
            <dt>Held-out picks</dt>
            <dd>{s?.heldOut ?? '…'}</dd>
            <dt>Embedder</dt>
            <dd title={s?.embedder.note} data-testid="judge-embedder">
              {s?.embedder.name ?? '…'}
            </dd>
          </dl>
          {s && !s.embedder.available && (
            <p className={css.paused} data-testid="judge-embedder-why">
              The embedder cannot run: {s.embedder.note}
            </p>
          )}
          {s?.embedder.fix && (
            <div className={css.fix} data-testid="judge-embedder-fix">
              <span className={css.note}>{s.embedder.available ? 'Optional:' : 'To fix:'}</span>
              <code>{s.embedder.fix}</code>
            </div>
          )}
          <h2>Renders</h2>
          {s ? <RenderQueue r={s.renders} /> : <p className={css.note}>…</p>}
          <h2>Signals per style</h2>
          <dl className={css.stats}>
            {(s?.signals ?? []).map((x) => (
              <Fragment key={x.style}>
                <dt>{x.style}</dt>
                <dd>
                  {x.strong} strong · {x.weak} weak
                </dd>
              </Fragment>
            ))}
          </dl>
          {s && s.signals.length === 0 && <p className={css.note}>No signals yet.</p>}
          <h2>Promotions</h2>
          {s && s.history.length === 0 && <p className={css.note}>No model trained yet.</p>}
          <ol className={css.note}>
            {(s?.history ?? []).map((v) => (
              <li key={v.version}>
                v{v.version} {v.promoted ? 'promoted' : 'refused'}, {pct(v.heldOutAccuracy)}, {v.note}
              </li>
            ))}
          </ol>
          <div className={css.choices}>
            <button type="button" className={ui.button} disabled={train.isPending || s?.training} onClick={() => train.mutate()}>
              {train.isPending || s?.training ? 'Training…' : 'Train now'}
            </button>
            <button type="button" className={ui.button} disabled={rollback.isPending || !s?.current} onClick={() => rollback.mutate()}>
              Roll back
            </button>
          </div>
          {train.data && (
            <p className={css.note} data-testid="judge-train-result">
              v{train.data.version} {train.data.promoted ? 'promoted' : 'refused'}: {train.data.note}
            </p>
          )}
          {(train.error ?? rollback.error) && (
            <div className={ui.error} role="alert">
              {errorMessage(train.error ?? rollback.error)}
            </div>
          )}
          <h2>The bar</h2>
          <ul className={css.note} data-testid="judge-bar">
            {(s?.bar?.looks ?? []).map((b) => (
              <li key={b.look}>
                {b.look.replace('_', '-')}: {b.picks} picks; north stars ({b.from}) {b.northStars.map((n) => n.split('__')[1]).join(', ')}
              </li>
            ))}
          </ul>
          <p className={css.note}>{s?.bar?.calibratedAt ? `Calibrated ${new Date(s.bar.calibratedAt).toLocaleString()}.` : 'Not calibrated from picks yet.'}</p>
          <button type="button" className={ui.button} disabled={calibrate.isPending} onClick={() => calibrate.mutate()}>
            {calibrate.isPending ? 'Calibrating…' : 'Calibrate the bar'}
          </button>
          {calibrate.data && (
            <ul className={css.note} data-testid="judge-bar-result">
              {calibrate.data.report.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          {calibrate.error && (
            <div className={ui.error} role="alert">
              {errorMessage(calibrate.error)}
            </div>
          )}
          <p className={css.note}>
            {s ? `${s.open ? 'Learning from everyone' : 'Cold start: learning from admins only'}. Next round in ${s.untilNextRound} strong signals.` : ''}
          </p>
          <button type="button" className={ui.button} disabled={importEffects.isPending} onClick={() => importEffects.mutate()}>
            Import effects
          </button>
          {importEffects.data && (
            <p className={css.note} data-testid="judge-import-effects">
              {importEffects.data.queued} new renders queued ({importEffects.data.effects} of your effects, {importEffects.data.samples} bundled
              graphs). They appear here as they are made.
            </p>
          )}
          <button type="button" className={ui.button} disabled={importBench.isPending} onClick={() => importBench.mutate()}>
            Import bench reports
          </button>
          {importBench.data && (
            <p className={css.note}>
              {importBench.data.imported} new from {importBench.data.reports} report{importBench.data.reports === 1 ? '' : 's'}.
            </p>
          )}
          <p className={css.note}>Keys: 1 or 2 better, 0 equal, S different style, R plays both clips again from the start.</p>
        </aside>
      </div>
    </Shell>
  );
}
