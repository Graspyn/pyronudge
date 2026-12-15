// The effect agent in the studio (spec 14): start a run, follow its steps as server-sent events, cancel it.

import type { AgentEvent, AgentRun, FxGraph, StudioFeedback } from '@fx/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../api';

export type AgentHandlers = {
  /** The working graph changed (built, edited, rendered): preview it. Not saved. */
  onGraph: (graph: FxGraph) => void;
  /** The run ended: done (with a version), failed or cancelled. */
  onEnd: (run: AgentRun) => void;
};

export type StartResult = 'started' | 'unavailable' | 'error';

/** Applies one event to the run as the studio shows it. */
export function applyEvent(run: AgentRun, e: AgentEvent): AgentRun {
  switch (e.type) {
    case 'snapshot':
    case 'end':
      return e.run;
    case 'step':
      return { ...run, steps: [...run.steps, e.step] };
    case 'cost':
      return { ...run, costUsd: e.costUsd, toolCalls: e.toolCalls };
    case 'graph':
      return run;
  }
}

export function useAgentRun(effectId: string, handlers: AgentHandlers) {
  const [run, setRun] = useState<AgentRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const source = useRef<EventSource | null>(null);
  // the latest handlers, read when an event arrives
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  const follow = useCallback((started: AgentRun) => {
    source.current?.close();
    setRun(started);
    let ended = false;
    const es = new EventSource(api.jobEventsUrl(started.id));
    source.current = es;
    const finish = (r: AgentRun) => {
      if (ended) return;
      ended = true;
      es.close();
      if (source.current === es) source.current = null;
      setRun(r);
      latest.current.onEnd(r);
    };
    for (const type of ['snapshot', 'step', 'cost', 'graph', 'end'] as const) {
      es.addEventListener(type, (m) => {
        const e = JSON.parse((m as MessageEvent<string>).data) as AgentEvent;
        if (e.type === 'graph') latest.current.onGraph(e.graph as FxGraph);
        if (e.type === 'end') return finish(e.run);
        setRun((r) => (r && r.id === started.id ? applyEvent(r, e) : r));
      });
    }
    // the stream broke (server restart, network): ask for the run until it has ended
    es.onerror = () => {
      if (ended) return;
      es.close();
      const poll = async () => {
        if (ended) return;
        try {
          const r = await api.agentRun(started.id);
          if (r.state !== 'running') return finish(r);
          setRun(r);
        } catch {
          // try again
        }
        setTimeout(() => void poll(), 1500);
      };
      void poll();
    };
  }, []);

  // a run that is still going when the studio opens (another tab, a reload) is followed again
  useEffect(() => {
    let cancelled = false;
    void api
      .agentRuns(effectId)
      .then((runs) => {
        const going = runs.find((r) => r.state === 'running');
        if (going && !cancelled) follow(going);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      source.current?.close();
      source.current = null;
    };
  }, [effectId, follow]);

  const start = useCallback(
    async (task?: string, feedback?: StudioFeedback): Promise<StartResult> => {
      setError(null);
      try {
        follow(await api.generateEffect(effectId, task, feedback));
        return 'started';
      } catch (err) {
        if (err instanceof ApiRequestError && err.code === 'agent_unavailable') return 'unavailable';
        setError(errorMessage(err));
        return 'error';
      }
    },
    [effectId, follow],
  );

  const cancel = useCallback(async () => {
    if (!run || run.state !== 'running') return;
    try {
      await api.cancelJob(run.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [run]);

  return {
    run,
    error,
    running: run?.state === 'running',
    start,
    cancel,
    dismiss: () => {
      setRun(null);
      setError(null);
    },
  };
}
