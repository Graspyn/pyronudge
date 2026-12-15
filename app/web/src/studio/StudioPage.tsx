import {
  applyStage,
  chipSpec,
  feedbackRequestText,
  orderGraph,
  parseGraph,
  targetWords,
  type EffectVersion,
  type FeedbackChip,
  type FxGraph,
  type FxLayer,
  type SetStageInput,
  type StudioFeedback,
  onPreviewStage,
  textureParams,
  type PreviewStageChoice,
} from '@fx/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiRequestError, errorMessage } from '../api';
import { ConfirmDialog, Modal } from '../components/Dialog';
import { ExportDialog } from '../components/ExportDialog';
import { Shell } from '../components/Shell';
import { ErrorState, LoadingState } from '../components/States';
import { STUDIO_TOUR, Tour } from '../onboarding/Tour';
import ui from '../components/ui.module.css';
import { formatDateTime } from '../format';
import { ExemplarGallery } from '../exemplars/ExemplarGallery';
import { ChevronDownIcon, ChevronRightIcon, CloseIcon, FocusIcon, SparkIcon, PanelBottomIcon, PanelLeftIcon, PanelRightIcon } from '../icons';
import { NotFoundPage } from '../pages/NotFoundPage';
import { useAgentRun } from './agent';
import { effectiveMode, mcpConnected, storedMode, storeMode, type AiMode } from './mcp/aiMode';
import { McpPill } from './mcp/McpPill';
import { noteRequest, useMcpStatus, useStudioRequests } from './mcp/mcpStore';
import { ElsewhereNote } from './mcp/ElsewhereNote';
import { StudioRequests } from './mcp/StudioRequests';
import mcpCss from './mcp/Mcp.module.css';
import { AgentRunView } from './AgentRun';
import {
  duplicateLayers,
  graphLength,
  idRange,
  layerName,
  layersAtOnce,
  playableGraph,
  removeLayers,
  setParam,
  setStarts,
} from './graph';
import { clearNote, EFFECT_NOTE, NO_DRAFTS, notesOf, sendKind, setNoteText, toggleChip, type Drafts } from './feedback';
import { FeedbackChips } from './FeedbackChips';
import { closeGroup, createHistory, record, redo, undo, type History } from './history';
import { EffectColour } from './EffectColour';
import { Inspector } from './Inspector';
import { LayersList } from './LayersList';
import { newVersionAction, useStudioPresence, type NewVersion } from './presence';
import { EffectAssetsContext, MadeForEffect, useEffectAssets } from './MadeForEffect';
import { dragSize, defaultSize, LIMITS, putCamera, timelineMax, togglePanel, visiblePanels, type PanelId } from './layout';
import { CameraControls } from './CameraControls';
import { sharedSound, withSound } from './audio';
import { createGraphSender, type FxPlayer } from './player';
import { readPreviewStage, StageSwitch } from './StageSwitch';
import { SoundControls, SoundInspector, SoundRows } from './SoundGroup';
import { deleteSound, materialize, moveSound, mutedAfterDelete, previewSounds, setSoundField, soundRows, startFor } from './sounds';
import { NEXT_STYLE_PACK, ReferencesPanel } from './ReferencesPanel';
import { Splitter } from './Splitter';
import { StageSection, stageMarkers, stageSummary, useEffectPlacement, useStageCharacters } from './StagePanel';
import css from './Studio.module.css';
import { Timeline, useFollowPlay, type SelectMode } from './Timeline';
import { useLayout } from './useLayout';
import { usePlayer, usePlayerFps } from './usePlayer';

/**
 * The graph being edited plus a stable id per layer (for selection, hiding and React keys across reorders), and the
 * feedback drafted on layers or the effect (spec 97a): part of the document so Ctrl+Z undoes it like any other edit.
 */
type Doc = { graph: FxGraph; ids: string[]; notes?: Drafts };

let idCounter = 0;
const newId = () => `l${++idCounter}`;
const docOf = (graph: FxGraph): Doc => ({ graph, ids: graph.layers.map(newId) });

function toGraph(raw: unknown): FxGraph {
  // jsonb does not keep key order; put keys back in the engine's order
  const parsed = parseGraph(orderGraph(raw));
  if (parsed.ok) return parsed.graph;
  // a stored graph always passed the schema on the way in; show it anyway rather than nothing
  return orderGraph(raw) as FxGraph;
}

const EXEMPLAR_READY = 'Browse the hero exemplars and start this effect from one';
/** What "Ask the AI for a sound" puts into an empty AI box; the user finishes the sentence. */
const SOUND_REQUEST = 'Add a sound: ';
const SEND_READY = 'Send this to your MCP client; it works on the saved version';

const isTextTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes((t as HTMLInputElement).type)));

export function StudioPage() {
  const { projectId = '', effectId = '' } = useParams();
  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => api.project(projectId) });
  const effect = useQuery({ queryKey: ['effect', effectId], queryFn: () => api.effect(effectId) });
  const latest = useQuery({
    queryKey: ['version', effectId, 'latest'],
    queryFn: () => api.latestVersion(effectId),
    enabled: effect.isSuccess,
    staleTime: Infinity,
  });

  const missing = [project.error, effect.error].some((e) => e instanceof ApiRequestError && e.status === 404);
  if (missing || (effect.data && effect.data.projectId !== projectId)) return <NotFoundPage what="effect" />;

  const crumbs = [
    { label: 'Projects', to: '/' },
    { label: project.data?.name ?? '', to: `/p/${projectId}` },
    { label: effect.data?.name ?? '' },
  ];

  if (effect.isError || latest.isError) {
    return (
      <Shell crumbs={crumbs}>
        <ErrorState
          error={effect.error ?? latest.error}
          what="effect"
          onRetry={() => void (effect.isError ? effect.refetch() : latest.refetch())}
        />
      </Shell>
    );
  }
  if (!effect.data || !latest.data) {
    return (
      <Shell crumbs={crumbs}>
        <LoadingState label="Opening the effect" />
      </Shell>
    );
  }
  return (
    <Studio
      key={effectId}
      projectId={projectId}
      projectName={project.data?.name ?? ''}
      effectId={effectId}
      effectName={effect.data.name}
      target={effect.data.target}
      latest={latest.data}
      characterId={effect.data.characterId}
      moveId={effect.data.moveId}
    />
  );
}

function Studio({
  projectId,
  projectName,
  effectId,
  effectName,
  target,
  latest,
  characterId,
  moveId,
}: {
  projectId: string;
  projectName: string;
  effectId: string;
  effectName: string;
  target: string;
  latest: EffectVersion;
  characterId: string | null;
  moveId: string | null;
}) {
  const placement = useEffectPlacement(projectId, characterId, moveId);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [layout, setLayout, win] = useLayout();
  const made = useEffectAssets(effectId);
  const madeById = useMemo(() => new Map((made.data?.assets ?? []).map((a) => [a.id.toLowerCase(), a])), [made.data]);
  const { player: bare, state: playerState, iframe } = usePlayer();
  // the player with sound (spec 31): the sounds follow its load, restart, seek and play
  const sound = sharedSound();
  const player = useMemo(() => withSound(bare, sound), [bare, sound]);
  const [soundSel, setSoundSel] = useState<number | null>(null);
  const [mutedSounds, setMutedSounds] = useState<ReadonlySet<number>>(() => new Set());

  const [hist, setHist] = useState<History<Doc>>(() => createHistory(docOf(toGraph(latest.graph))));
  const [savedDoc, setSavedDoc] = useState<Doc>(hist.present);
  const [versionNumber, setVersionNumber] = useState(latest.number);
  const [viewing, setViewing] = useState<{ version: EffectVersion; doc: Doc } | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [selected, setPrimary] = useState<string | null>(hist.present.ids[0] ?? null);
  // more selected layers besides `selected` (Shift or Ctrl click in the timeline)
  const [extra, setExtra] = useState<ReadonlySet<string>>(() => new Set());
  const setSelected = useCallback((id: string | null) => {
    setPrimary(id);
    setExtra((e) => (e.size ? new Set() : e));
  }, []);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveState, setSaveState] = useState<{ busy: boolean; error: string | null; details: string[] }>({
    busy: false,
    error: null,
    details: [],
  });
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo: boolean } | null>(null);
  const [exemplarsOpen, setExemplarsOpen] = useState(false);
  // spec 94d: Export for a game, and the guided tour (from the welcome screen with ?tour=1, or Help > Take the tour)
  const [exportOpen, setExportOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [tourOpen, setTourOpen] = useState(() => searchParams.get('tour') === '1');
  const endTour = () => {
    setTourOpen(false);
    if (searchParams.has('tour')) {
      const next = new URLSearchParams(searchParams);
      next.delete('tour');
      setSearchParams(next, { replace: true });
    }
    void api.setOnboarding({ tourDone: true }).catch(() => undefined);
  };

  // ---- the effect agent (spec 14): it previews its working graph here and saves a version when it finishes ----
  const agentInfo = useQuery({ queryKey: ['agent'], queryFn: api.agent, staleTime: 60_000 });
  const beforeRun = useRef<History<Doc> | null>(null);
  const agent = useAgentRun(effectId, {
    onGraph: (g) => {
      const d = docOf(toGraph(g));
      setHist((h) => record(h, d, 'agent-run'));
      setHidden(new Set());
    },
    onEnd: (run) => {
      const before = beforeRun.current;
      beforeRun.current = null;
      if (run.state === 'done' && run.version !== null) {
        void (async () => {
          try {
            const v = await api.version(effectId, run.version!);
            const d = docOf(toGraph(v.graph));
            setHist(createHistory(d));
            setSavedDoc(d);
            setVersionNumber(v.number);
            setViewing(null);
            setHidden(new Set());
            setSelected(d.ids[0] ?? null);
            qc.setQueryData(['version', effectId, 'latest'], v);
          } catch (err) {
            setToast({ text: errorMessage(err), undo: false });
          }
          void qc.invalidateQueries({ queryKey: ['effect', effectId] });
          void qc.invalidateQueries({ queryKey: ['versions', effectId] });
          void qc.invalidateQueries({ queryKey: ['effects', projectId] });
          void qc.invalidateQueries({ queryKey: ['effect-assets', effectId] });
          void qc.invalidateQueries({ queryKey: ['budget'] });
        })();
      } else {
        // nothing was saved: back to what was open before the run (what it made stays under "Made for this effect")
        if (before) setHist(before);
        void qc.invalidateQueries({ queryKey: ['effect-assets', effectId] });
      }
    },
  });
  /** An exemplar was saved as the next version (the gallery's "Use this exemplar"): open it like a finished agent run. */
  const openSaved = (v: EffectVersion, text: string) => {
    const d = docOf(toGraph(v.graph));
    setHist(createHistory(d));
    setSavedDoc(d);
    setVersionNumber(v.number);
    setViewing(null);
    setHidden(new Set());
    setSelected(d.ids[0] ?? null);
    qc.setQueryData(['version', effectId, 'latest'], v);
    void qc.invalidateQueries({ queryKey: ['effect', effectId] });
    void qc.invalidateQueries({ queryKey: ['versions', effectId] });
    setToast({ text, undo: false });
  };
  const startAgent = async (task?: string, feedback?: StudioFeedback) => {
    beforeRun.current = closeGroup(hist);
    const r = await agent.start(task, feedback);
    if (r !== 'started') beforeRun.current = null;
    return r;
  };
  const [change, setChange] = useState('');
  // "Ask the AI for a sound" (Sound group): sounds are made by the AI only, so the request starts in the AI box
  const askForSound = () => {
    setChange((c) => (c.trim() ? c : SOUND_REQUEST));
    requestAnimationFrame(() => {
      const box = document.getElementById('studio-change') as HTMLInputElement | null;
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    });
  };

  // ---- MCP in the studio (spec 94a): the AI box sends to the connected MCP client while it is in MCP mode ----
  const mcpStatus = useMcpStatus();
  const requests = useStudioRequests(effectId);
  // the choice is per project: a choice made here, else the one stored for this project
  const [chosen, setChosen] = useState<{ projectId: string; mode: AiMode } | null>(null);
  const aiMode = effectiveMode(chosen?.projectId === projectId ? chosen.mode : storedMode(projectId), mcpStatus);
  const chooseMode = (m: AiMode) => {
    storeMode(projectId, m);
    setChosen({ projectId, mode: m });
  };
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const sendToMcp = async (text: string) => {
    setSendError(null);
    setSending(true);
    try {
      noteRequest(await api.sendStudioRequest(effectId, text, versionNumber));
      setChange('');
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  /** Undo of a finished request: the version it started from, saved again as the next version. */
  const undoRequest = async (r: { baseVersion: number; text: string }) => {
    try {
      const v = await api.version(effectId, r.baseVersion);
      await saveVersion(toGraph(v.graph), `Undo of the MCP request "${r.text.slice(0, 80)}"`, true);
    } catch (err) {
      setToast({ text: errorMessage(err), undo: false });
    }
  };

  const applyChange = async () => {
    const t = change.trim();
    if (t.length < 3 || agent.running) return;
    if (aiMode === 'mcp') return sendToMcp(t);
    if ((await startAgent(t)) === 'started') setChange('');
  };

  const doc = viewing ? viewing.doc : hist.present;
  const readOnly = viewing !== null || agent.running;
  // feedback drafts are part of the document but not of the saved graph: only the graph makes it unsaved
  const dirty = hist.present.graph !== savedDoc.graph;
  const graph = doc.graph;
  const length = graphLength(graph);

  // ---- sound (spec 31) ---------------------------------------------------------------------------------------
  // the engine's cues of the saved version: shown as "automatic" while the file has no sounds
  const cuesQuery = useQuery({
    queryKey: ['sound-cues', effectId, versionNumber],
    queryFn: () => api.soundCues(effectId),
    enabled: graph.sounds === undefined,
    retry: false,
    staleTime: 60_000,
  });
  const cues = cuesQuery.data ?? null;
  // the starter sound library (engine/sfx): what `lib:<type>` sounds are, so the preview plays them too
  const starterQuery = useQuery({ queryKey: ['sound-library'], queryFn: () => api.soundLibrary(), retry: false, staleTime: Infinity });
  const starter = useMemo(() => new Map((starterQuery.data?.items ?? []).map((s) => [s.name, s])), [starterQuery.data]);
  const soundFiles = useMemo(
    () => ({ asset: (id: string) => api.assetFileUrl(id), lib: (name: string) => (starter.has(name) ? api.soundLibraryUrl(name) : null) }),
    [starter],
  );
  const soundList = useMemo(
    () =>
      soundRows(graph, cues, {
        duration: (id) => madeById.get(id)?.durationS ?? null,
        name: (id) => madeById.get(id)?.fileName ?? null,
        muted: mutedSounds,
        libDuration: (name) => starter.get(name)?.seconds ?? null,
        files: soundFiles,
      }),
    [graph, cues, madeById, mutedSounds, starter, soundFiles],
  );
  const heard = useMemo(() => previewSounds(graph, mutedSounds, soundFiles, cues), [graph, mutedSounds, soundFiles, cues]);
  useEffect(() => sound.setSounds(heard, length, typeof graph.impact === 'number' ? graph.impact : 0), [sound, heard, length, graph.impact]);
  useEffect(() => () => sound.stop(), [sound]);
  const soundEnd = Math.max(0, ...soundList.map((r) => r.t + r.d));
  const placedSound = soundSel === null ? null : ((graph.sounds ?? materialize(cues))[soundSel] ?? null);
  const removeSound = (i: number) => {
    if (readOnly) return;
    edit((d) => ({ ...d, graph: deleteSound(d.graph, cues, i) }));
    setMutedSounds((m) => mutedAfterDelete(m, i));
    setSoundSel(null);
    setToast({ text: 'Sound deleted.', undo: true });
  };

  // ---- graph edits -------------------------------------------------------------------------------------------
  const edit = useCallback(
    (fn: (d: Doc) => Doc, group: string | null = null) => {
      if (viewing) return;
      setHist((h) => record(h, fn(h.present), group));
    },
    [viewing],
  );
  const commit = useCallback(() => setHist((h) => closeGroup(h)), []);

  // ---- feedback on layers and the effect (spec 97a): drafted in the document, sent to the AI as one request ----
  const drafts = doc.notes ?? NO_DRAFTS;
  const editNotes = (fn: (n: Drafts) => Drafts, group: string | null = null) =>
    edit((d) => {
      const cur = d.notes ?? NO_DRAFTS;
      const next = fn(cur);
      return next === cur ? d : { ...d, notes: next };
    }, group);
  const [effectFeedbackOpen, setEffectFeedbackOpen] = useState(false);
  const [layerFeedbackOpen, setLayerFeedbackOpen] = useState(false);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const feedbackNotes = useMemo(() => notesOf(drafts, doc.ids, doc.graph.layers, layerName), [drafts, doc.ids, doc.graph.layers]);
  const noted = useMemo(() => new Set(doc.ids.filter((id) => id in drafts)), [doc.ids, drafts]);
  const feedbackKind = sendKind(feedbackNotes);
  /** Why the feedback cannot be sent now, or null. */
  const feedbackOff =
    feedbackKind === 'none'
      ? 'Pick a chip on a layer (in the inspector) or on the whole effect first'
      : agent.running
        ? 'The agent is working'
        : viewing
          ? 'Go back to the latest version first'
          : dirty
            ? 'Save your changes first: the AI works on the saved version'
            : feedbackKind === 'request' && aiMode === 'app' && agentInfo.data?.available === false
              ? 'The effect agent is not set up on this server (no ANTHROPIC_API_KEY); switch the AI box to MCP'
              : null;
  const sendFeedback = async () => {
    if (feedbackOff || feedbackBusy) return;
    const notes = feedbackNotes;
    setFeedbackBusy(true);
    try {
      if (feedbackKind === 'praise') {
        await api.leavePraise(effectId, { version: versionNumber, via: aiMode, notes });
        setToast({ text: 'Thanks: noted as great. Nothing was changed.', undo: false });
      } else if (aiMode === 'mcp') {
        noteRequest(await api.sendStudioRequest(effectId, feedbackRequestText(notes), versionNumber, { notes }));
      } else {
        const r = await startAgent(feedbackRequestText(notes), { notes });
        if (r !== 'started') {
          if (r === 'unavailable') setToast({ text: 'The effect agent is not set up on this server (no ANTHROPIC_API_KEY).', undo: false });
          return;
        }
      }
      // sent: the drafts go, one step that Ctrl+Z takes back
      editNotes(() => NO_DRAFTS);
      setEffectFeedbackOpen(false);
    } catch (err) {
      setToast({ text: errorMessage(err), undo: false });
    } finally {
      setFeedbackBusy(false);
    }
  };
  const chipLabels = (chips: readonly FeedbackChip[]) => chips.map((c) => chipSpec(c).label.toLowerCase()).join(', ');

  const setLayer = (index: number, fn: (l: FxLayer) => FxLayer, group: string | null) =>
    edit((d) => {
      const layer = d.graph.layers[index];
      if (!layer) return d;
      const next = fn(layer);
      if (next === layer) return d;
      const layers = [...d.graph.layers];
      layers[index] = next;
      return { ...d, graph: { ...d.graph, layers } };
    }, group);

  // ---- the stage (role, characters, backdrop): one undo step per change ----
  const stageUsers = useStageCharacters(projectId);
  const setStage = (input: SetStageInput) =>
    edit((d) => {
      try {
        return { ...d, graph: applyStage(d.graph, input, stageUsers) };
      } catch {
        return d;
      }
    });
  const markers = useMemo(() => stageMarkers(graph, stageUsers), [graph, stageUsers]);

  const selectedIndex = selected ? doc.ids.indexOf(selected) : -1;
  const selectedLayer = selectedIndex >= 0 ? (doc.graph.layers[selectedIndex] ?? null) : null;
  // "Use" on a texture in Made for this effect: it goes on the selected layer's main texture parameter ("texture",
  // else the list "textures", else the first one), one undo step
  const texParam = selectedLayer
    ? (() => {
        const ps = textureParams(selectedLayer.type);
        return ps.find((p) => p.name === 'texture') ?? ps.find((p) => p.name === 'textures') ?? ps[0] ?? null;
      })()
    : null;
  const useTexture =
    selectedLayer && texParam
      ? {
          label: `Use on layer ${selectedIndex + 1} ${layerName(selectedLayer)}`,
          run: (a: { id: string }) => {
            const v = `asset:${a.id}`;
            setLayer(selectedIndex, (l) => setParam(l, texParam.name, texParam.list ? [v] : v), null);
          },
        }
      : null;

  const moveLayer = (from: number, to: number) =>
    edit((d) => {
      const layers = [...d.graph.layers];
      const ids = [...d.ids];
      const [l] = layers.splice(from, 1);
      const [id] = ids.splice(from, 1);
      layers.splice(to, 0, l!);
      ids.splice(to, 0, id!);
      return { graph: { ...d.graph, layers }, ids };
    });

  /** Every selected layer in file order. */
  const selectedIds = useMemo(
    () => doc.ids.filter((id) => id === selected || extra.has(id)),
    [doc.ids, selected, extra],
  );
  const selection = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectWith = (id: string, mode: SelectMode = 'one') => {
    if (mode === 'one') return setSelected(id);
    if (mode === 'range') {
      const range = idRange(doc.ids, selected ?? id, id);
      setExtra(new Set(range.filter((x) => x !== selected)));
      if (selected === null) setPrimary(id);
      return;
    }
    // toggle
    if (!selection.has(id)) {
      setExtra(new Set(selectedIds));
      setPrimary(id);
    } else if (selectedIds.length > 1) {
      const rest = selectedIds.filter((x) => x !== id);
      const primary = id === selected ? rest[rest.length - 1]! : selected;
      setPrimary(primary);
      setExtra(new Set(rest.filter((x) => x !== primary)));
    }
  };

  const duplicateLayers_ = (pick: string[]) => {
    if (viewing || pick.length === 0) return;
    const set = new Set(pick);
    const probe = duplicateLayers(doc, set, newId);
    edit(() => probe.doc);
    setSelected(probe.newIds[probe.newIds.length - 1] ?? null);
    setExtra(new Set(probe.newIds.slice(0, -1)));
  };
  const duplicateLayer = (i: number) => duplicateLayers_([doc.ids[i]!]);

  const deleteLayers = (pick: string[]) => {
    if (viewing || pick.length === 0) return;
    const set = new Set(pick);
    // the layer that takes the selection: the next one after the deleted ones, else the one before
    const firstIdx = doc.ids.findIndex((id) => set.has(id));
    const remaining = doc.ids.filter((id) => !set.has(id));
    const successor = remaining.find((id) => doc.ids.indexOf(id) > firstIdx) ?? remaining[remaining.length - 1] ?? null;
    edit((d) => removeLayers(d, set));
    if (selectedIds.some((id) => set.has(id))) setSelected(successor);
    setToast({
      text: pick.length === 1 ? `Layer ${firstIdx + 1} deleted.` : `${pick.length} layers deleted.`,
      undo: true,
    });
  };
  const deleteLayer = (i: number) => deleteLayers([doc.ids[i]!]);

  const toggleHiddenIds = (pick: string[]) =>
    setHidden((h) => {
      const n = new Set(h);
      const hideAll = pick.some((id) => !n.has(id));
      for (const id of pick) {
        if (hideAll) n.add(id);
        else n.delete(id);
      }
      return n;
    });

  const inspect = (id: string) => {
    setSelected(id);
    if (!vis.right) setLayout((l) => togglePanel(l, 'right'));
  };

  const doUndo = useCallback(() => setHist((h) => undo(h)), []);
  const doRedo = useCallback(() => setHist((h) => redo(h)), []);

  const onComposed = (g: FxGraph) => {
    const next = docOf(g);
    edit(() => next);
    setHidden(new Set());
    setSelected(next.ids[0] ?? null);
  };

  // ---- player ------------------------------------------------------------------------------------------------
  const sender = useMemo(() => createGraphSender(player, 120), [player]);
  const hiddenIdx = useMemo(
    () => new Set(doc.ids.flatMap((id, i) => (hidden.has(id) ? [i] : []))),
    [doc.ids, hidden],
  );
  const [previewStage, setPreviewStage] = useState<PreviewStageChoice>(readPreviewStage);
  const playable = useMemo(() => onPreviewStage(playableGraph(doc.graph, hiddenIdx), previewStage), [doc.graph, hiddenIdx, previewStage]);
  const firstSend = useRef(true);
  useEffect(() => {
    if (firstSend.current) {
      firstSend.current = false;
      sender.now(playable);
    } else {
      sender.send(playable);
    }
  }, [playable, sender]);
  useEffect(() => () => sender.flush(), [sender]);

  // The camera is stored per effect: restored when the effect opens, saved on every change.
  const openCamera = useEffectEvent(() => {
    const stored = layout.cameras[effectId];
    if (stored) player.setCamera(stored);
    else player.resetCamera();
  });
  const cameraReady = playerState.status === 'ready' || playerState.status === 'missing';
  useEffect(() => {
    if (cameraReady) openCamera();
  }, [cameraReady, effectId]);
  useEffect(
    () =>
      player.onCamera((c, source) =>
        setLayout((l) => ({
          ...l,
          cameras: putCamera(l.cameras, effectId, c),
          hintSeen: l.hintSeen || source === 'user',
        })),
      ),
    [player, effectId, setLayout],
  );

  const viewportRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    iframe.attach(el, { fill: true });
    return () => iframe.detach(el);
  }, [iframe]);

  // ---- layout ------------------------------------------------------------------------------------------------
  const vis = visiblePanels(layout, win.width);
  useEffect(() => {
    // the panels around the viewport moved: put the player back over it (no reload)
    iframe.place();
  });
  const panelDrag = (panel: PanelId, sign: 1 | -1) => ({
    onDrag: (base: number, delta: number) => {
      const { size, hide } = dragSize(panel, base + sign * delta, win.height);
      setLayout((l) => ({ ...l, [panel]: hide ? l[panel] : size, hidden: { ...l.hidden, [panel]: hide } }));
    },
    onReset: () => setLayout((l) => ({ ...l, [panel]: defaultSize(panel) })),
  });
  const rightRef = useRef<HTMLDivElement>(null);

  // ---- saving ------------------------------------------------------------------------------------------------
  const saveVersion = async (graphToSave: FxGraph, note: string, fromView = false) => {
    const parsed = parseGraph(graphToSave);
    if (!parsed.ok) {
      setSaveState({ busy: false, error: 'This graph does not pass the schema and was not saved.', details: parsed.issues });
      setSaveOpen(true);
      return;
    }
    setSaveState({ busy: true, error: null, details: [] });
    try {
      const v = await api.createVersion(effectId, orderGraph(parsed.graph), note);
      qc.setQueryData(['version', effectId, 'latest'], v);
      void qc.invalidateQueries({ queryKey: ['effect', effectId] });
      void qc.invalidateQueries({ queryKey: ['versions', effectId] });
      void qc.invalidateQueries({ queryKey: ['effects', projectId] });
      void qc.invalidateQueries({ queryKey: ['effect-assets', effectId] });
      setVersionNumber(v.number);
      if (fromView) {
        const d = docOf(toGraph(v.graph));
        setHist(createHistory(d));
        setSavedDoc(d);
        setViewing(null);
        setHidden(new Set());
        setSelected(d.ids[0] ?? null);
      } else {
        setSavedDoc(hist.present);
      }
      setSaveOpen(false);
      setSaveState({ busy: false, error: null, details: [] });
      setToast({ text: `Saved as version ${v.number}.`, undo: false });
    } catch (err) {
      setSaveState({
        busy: false,
        error: errorMessage(err),
        details: err instanceof ApiRequestError ? err.details : [],
      });
      setSaveOpen(true);
    }
  };

  const requestSave = () => {
    if (readOnly) return;
    const parsed = parseGraph(hist.present.graph);
    setSaveState(
      parsed.ok
        ? { busy: false, error: null, details: [] }
        : { busy: false, error: 'This graph does not pass the schema and cannot be saved.', details: parsed.issues },
    );
    setSaveOpen(true);
  };

  const openVersion = async (n: number) => {
    setVersionsOpen(false);
    if (n === versionNumber && !viewing) return;
    try {
      const v = await qc.fetchQuery({ queryKey: ['version', effectId, n], queryFn: () => api.version(effectId, n) });
      if (n === versionNumber) {
        setViewing(null);
        return;
      }
      setViewing({ version: v, doc: docOf(toGraph(v.graph)) });
      setSelected(null);
    } catch (err) {
      setToast({ text: errorMessage(err), undo: false });
    }
  };

  useEffect(() => {
    if (!dirty) return;
    const onBefore = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, [dirty]);

  // ---- keys --------------------------------------------------------------------------------------------------
  const onKey = useEffectEvent((e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        requestSave();
        return;
      }
      if (isTextTarget(e.target) || document.querySelector('dialog[open]')) return;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        doRedo();
        return;
      }
      if (mod || e.altKey) return;
      if (e.shiftKey) {
        const view = ({ Digit1: 'game', Digit3: 'side', Digit7: 'top' } as const)[e.code as 'Digit1'];
        if (view) {
          e.preventDefault();
          player.setView(view);
          return;
        }
      }
      const t = e.target as HTMLElement | null;
      const onButton = t?.tagName === 'BUTTON';
      switch (e.key) {
        case 'Delete':
        case 'Backspace':
          // a focused menu item or dialog button keeps its own keys
          if (t?.closest('[role="menu"], dialog')) return;
          if (readOnly) return;
          if (soundSel !== null) {
            e.preventDefault();
            removeSound(soundSel);
            return;
          }
          if (selectedIds.length === 0) return;
          e.preventDefault();
          deleteLayers(selectedIds);
          break;
        case '1':
          setLayout((l) => togglePanel(l, 'left'));
          break;
        case '2':
          setLayout((l) => togglePanel(l, 'right'));
          break;
        case '3':
          setLayout((l) => togglePanel(l, 'timeline'));
          break;
        case 'f':
        case 'F':
          setLayout((l) => ({ ...l, focus: !l.focus }));
          break;
        case ' ':
          if (onButton) return; // Space presses the focused button
          e.preventDefault();
          if (player.isHeld()) player.play();
          else player.seek(Math.round(player.currentTime(length) * 1e6) / 1e6);
          break;
        case '0':
          player.resetCamera();
          break;
        case '7':
          player.setView('top');
          break;
        case '.':
          player.setView('fit');
          break;
        case 'Home':
          e.preventDefault();
          player.restart();
          break;
        default:
          return;
      }
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  // ---- what this tab shows, for get_open_effect; a version the AI saves opens by itself, or is offered ----------
  const [offer, setOffer] = useState<NewVersion | null>(null);
  const dismissedVersion = useRef(0);
  /**
   * Opens a version saved elsewhere for editing. Unsaved changes stay one Ctrl+Z away; the selected layers stay
   * selected by their numbers.
   */
  const showNewVersion = async (nv: NewVersion) => {
    setOffer(null);
    try {
      const v = await qc.fetchQuery({ queryKey: ['version', effectId, nv.number], queryFn: () => api.version(effectId, nv.number) });
      // layer n keeps the id of layer n: the selection and Ctrl+Z back to the unsaved layers keep their place
      const g = toGraph(v.graph);
      const d: Doc = { graph: g, ids: g.layers.map((_, i) => hist.present.ids[i] ?? newId()) };
      const kept = d.ids.filter((id) => selectedIds.includes(id));
      const hadChanges = dirty;
      setHist((h) => (hadChanges ? record(closeGroup(h), d, null) : createHistory(d)));
      setSavedDoc(d);
      setVersionNumber(v.number);
      setViewing(null);
      setHidden(new Set());
      if (selected === null || !d.ids.includes(selected)) setPrimary(kept[0] ?? d.ids[0] ?? null);
      setExtra(new Set(kept.filter((id) => id !== selected)));
      qc.setQueryData(['version', effectId, 'latest'], v);
      void qc.invalidateQueries({ queryKey: ['effect', effectId] });
      void qc.invalidateQueries({ queryKey: ['versions', effectId] });
      void qc.invalidateQueries({ queryKey: ['effects', projectId] });
      void qc.invalidateQueries({ queryKey: ['effect-assets', effectId] });
      const from = nv.fromAi ? 'from the AI' : 'from another tab';
      setToast({
        text: hadChanges
          ? `Version ${v.number} ${from} is open. Ctrl+Z brings back your unsaved changes.`
          : `Version ${v.number} ${from} is open.`,
        undo: false,
      });
    } catch (err) {
      setToast({ text: errorMessage(err), undo: false });
    }
  };

  useStudioPresence(
    () => ({
      projectId,
      effectId,
      version: versionNumber,
      viewingVersion: viewing ? viewing.version.number : null,
      unsaved: dirty,
      selectedLayers: selectedIds.flatMap((id) => {
        const index = doc.ids.indexOf(id);
        const layer = doc.graph.layers[index];
        return layer ? [{ index, type: layer.type, name: layerName(layer).slice(0, 120) }] : [];
      }),
      playhead: Math.round(player.currentTime(length) * 100) / 100,
      playing: !player.isHeld(),
      visible: document.visibilityState === 'visible',
    }),
    (latest) => {
      const next = newVersionAction(latest, {
        version: versionNumber,
        dirty,
        viewing: viewing !== null,
        agentRunning: agent.running,
        dismissed: dismissedVersion.current,
      });
      if (next.action === 'none') {
        if (offer && (!latest || latest.number <= versionNumber)) setOffer(null);
      } else if (next.action === 'offer') {
        if (offer?.number !== next.version.number) setOffer(next.version);
      } else {
        void showNewVersion(next.version);
      }
    },
  );
  const onLeave = (e: React.MouseEvent<HTMLAnchorElement>, to: string) => {
    if (!dirty) return;
    e.preventDefault();
    setLeaveTo(to);
  };

  // ---- render ------------------------------------------------------------------------------------------------
  const mcpTitle = agent.running
    ? 'The in-app agent is working'
    : viewing
      ? 'Go back to the latest version first'
      : dirty
        ? 'Save your changes first: your MCP client works on the saved version'
        : change.trim().length < 3
          ? 'Say in a few words what to change'
          : SEND_READY;
  const applyTitle =
    aiMode === 'mcp'
      ? mcpTitle
      : agentInfo.data?.available === false
      ? 'The effect agent is not set up on this server (no ANTHROPIC_API_KEY)'
      : agent.running
        ? 'The agent is working'
        : viewing
          ? 'Go back to the latest version first'
          : dirty
            ? 'Save your changes first: the agent works on the saved version'
            : change.trim().length < 3
              ? 'Say in a few words what to change'
              : 'Let the agent change the saved version';
  // Why Apply is off, said next to it and not only in a tooltip: always when the agent is missing, otherwise once the
  // user has typed something.
  const applyReady = applyTitle === 'Let the agent change the saved version' || applyTitle === SEND_READY;
  const applyOff = !applyReady && !agent.running;
  const applyWhy =
    applyOff && ((aiMode === 'app' && agentInfo.data?.available === false) || change.trim().length > 0)
      ? aiMode === 'app' && agentInfo.data?.available === false
        ? 'Apply is off: the server has no ANTHROPIC_API_KEY. Add it to .env and restart.'
        : `Apply is off: ${applyTitle.charAt(0).toLowerCase()}${applyTitle.slice(1)}.`
      : '';
  const toggle = (panel: PanelId) => setLayout((l) => togglePanel(l, panel));

  const exemplarTitle = agent.running
    ? 'The agent is working'
    : viewing
      ? 'Go back to the latest version first'
      : dirty
        ? 'Save your changes first: the exemplar becomes the next version'
        : EXEMPLAR_READY;
  const barExtra = (
    <div className={css.barTools}>
      <div className={css.versionWrap}>
        <button
          type="button"
          className={css.versionButton}
          aria-haspopup="menu"
          aria-expanded={versionsOpen}
          onClick={() => setVersionsOpen((o) => !o)}
          data-testid="version-button"
        >
          v{viewing ? viewing.version.number : versionNumber}
          {dirty && !viewing && <span className={css.dirtyDot} aria-label="unsaved changes" title="Unsaved changes" />}
          <ChevronDownIcon size={12} />
        </button>
        {versionsOpen && (
          <VersionMenu
            effectId={effectId}
            current={viewing ? viewing.version.number : versionNumber}
            onOpen={(n) => void openVersion(n)}
            onClose={() => setVersionsOpen(false)}
          />
        )}
      </div>
      <span title={exemplarTitle}>
        <button
          type="button"
          className={css.exemplarButton}
          disabled={exemplarTitle !== EXEMPLAR_READY}
          onClick={() => setExemplarsOpen(true)}
          data-testid="exemplars-button"
        >
          <SparkIcon size={14} />
          Exemplars
        </button>
      </span>
      <McpPill effectId={effectId} />
      <div className={ui.spacer} />
      <div className={css.panelToggles} role="group" aria-label="Panels">
        <button
          type="button"
          className={css.toggleButton}
          aria-pressed={vis.left}
          aria-label="References panel (1)"
          title="References panel (1)"
          onClick={() => toggle('left')}
        >
          <PanelLeftIcon />
        </button>
        <button
          type="button"
          className={css.toggleButton}
          aria-pressed={vis.timeline}
          aria-label="Timeline (3)"
          title="Timeline (3)"
          onClick={() => toggle('timeline')}
        >
          <PanelBottomIcon />
        </button>
        <button
          type="button"
          className={css.toggleButton}
          aria-pressed={vis.right}
          aria-label="Layers panel (2)"
          title="Layers panel (2)"
          onClick={() => toggle('right')}
        >
          <PanelRightIcon />
        </button>
        <button
          type="button"
          className={css.toggleButton}
          aria-pressed={layout.focus}
          aria-label="Focus mode (F)"
          title="Focus mode: only viewport and timeline (F)"
          onClick={() => setLayout((l) => ({ ...l, focus: !l.focus }))}
        >
          <FocusIcon />
        </button>
      </div>
      <div className={ui.segmented} role="group" aria-label="Detail level" title={NEXT_STYLE_PACK}>
        <button type="button" aria-pressed={target === 'mobile'} disabled>
          Mobile
        </button>
        <button type="button" aria-pressed={target === 'standard'} disabled>
          PC and console
        </button>
        <button type="button" aria-pressed={target === 'showcase'} disabled>
          Showcase
        </button>
      </div>
      <button type="button" className={ui.button} onClick={requestSave} disabled={readOnly} title="Save version (Ctrl+S)">
        Save version
      </button>
      <button
        type="button"
        className={ui.primary}
        onClick={() => setExportOpen(true)}
        title="Download the effect for your game: Godot scene, web embed or graph file"
        data-testid="export-button"
      >
        Export
      </button>
    </div>
  );

  return (
    <EffectAssetsContext.Provider value={madeById}>
    <Shell
      crumbs={[
        { label: 'Projects', to: '/' },
        { label: projectName, to: `/p/${projectId}` },
        ...(placement
          ? [
              { label: placement.character, to: placement.characterLink },
              ...(placement.move ? [{ label: placement.move, to: placement.moveLink }] : []),
            ]
          : []),
        { label: effectName },
      ]}
      barExtra={barExtra}
      onLeave={onLeave}
      helpItems={[{ label: 'Take the tour', onSelect: () => setTourOpen(true) }]}
    >
      <div className={css.studio} data-testid="studio" data-focus={layout.focus}>
        {vis.left && (
          <>
            <div className={css.leftWrap} style={{ width: layout.left }} data-testid="left-panel">
              <ReferencesPanel
                projectId={projectId}
                effectId={effectId}
                target={target}
                readOnly={readOnly}
                folded={layout.folded}
                onFold={(id) => setLayout((l) => ({ ...l, folded: { ...l.folded, [id]: !l.folded[id] } }))}
                onHide={() => toggle('left')}
                onComposed={onComposed}
                agentAvailable={agentInfo.data?.available}
                agentRunning={agent.running}
                onGenerate={() => startAgent()}
                stage={{
                  summary: stageSummary(graph, stageUsers),
                  body: <StageSection graph={graph} users={stageUsers} readOnly={readOnly} onChange={setStage} placement={placement} />,
                }}
              />
            </div>
            <Splitter
              orientation="vertical"
              label="Resize references panel"
              value={layout.left}
              min={LIMITS.left.min}
              max={LIMITS.left.max}
              testId="edge-left"
              {...panelDrag('left', 1)}
            />
          </>
        )}
        <div className={css.center}>
          {offer && (
            <div className={css.viewBanner} role="status" data-testid="new-version-bar">
              <span>
                New version {offer.number} {offer.fromAi ? 'from the AI' : 'from another tab'}
                {dirty ? '. Your unsaved changes stay one undo away.' : ''}
              </span>
              <span className={ui.spacer} />
              <button type="button" className={ui.button} onClick={() => void showNewVersion(offer)} disabled={agent.running}>
                Show it
              </button>
              <button
                type="button"
                className={ui.button}
                onClick={() => {
                  dismissedVersion.current = offer.number;
                  setOffer(null);
                }}
              >
                Not now
              </button>
            </div>
          )}
          {viewing && (
            <div className={css.viewBanner} role="status">
              <span>
                Version {viewing.version.number}, read-only
                {viewing.version.note ? ` · ${viewing.version.note}` : ''}
              </span>
              <span className={ui.spacer} />
              <button
                type="button"
                className={ui.button}
                onClick={() => void saveVersion(viewing.doc.graph, `Restored from version ${viewing.version.number}`, true)}
              >
                Restore as new version
              </button>
              <button type="button" className={ui.button} onClick={() => setViewing(null)}>
                Back to editing
              </button>
            </div>
          )}
          <div className={css.viewport} ref={viewportRef} data-testid="viewport" data-player={playerState.status}>
            {playerState.status === 'loading' && (
              <div className={css.playerLoading} role="status">
                <div className={css.progress}>
                  <span style={{ width: `${Math.max(2, playerState.progress * 100)}%` }} />
                </div>
                Loading the player
              </div>
            )}
            {playerState.status === 'missing' && (
              <div className={css.playerMessage} role="status">
                The live preview is not built on this machine yet. Run npm run setup in the app folder, then reload this
                page. You can still edit and save the effect meanwhile.
              </div>
            )}
            {playerState.status === 'ready' && playerState.outdated && (
              <div className={css.playerNote} role="status">
                This player build is older than the engine. Run npm run setup.{playerState.noCamera && ' The camera controls are off until then.'}
              </div>
            )}
            {playerState.status === 'failed' && (
              <div className={css.playerMessage} role="alert">
                The preview did not start: {playerState.error}. Reload the page; if it keeps failing, run npm run setup
                to rebuild the player. Your effect is not affected.
              </div>
            )}
            <ElsewhereNote status={mcpStatus} effectId={effectId} dirty={dirty} />
            {playerState.status === 'ready' && !playerState.noCamera && (
              <CameraControls player={player} hintSeen={layout.hintSeen} hasTrack={(doc.graph.camera?.keys.length ?? 0) > 0} />
            )}
            {doc.graph.layers.length === 0 && (
              <p className={css.emptyHint} data-testid="empty-viewport">
                No layers yet. Describe the effect on the left and press Generate effect, start from an exemplar
                (Exemplars, above), or add references first.
              </p>
            )}
            {playerState.status === 'ready' && playerState.error && (
              <div className={css.playerError} role="alert">
                Player: {playerState.error}
              </div>
            )}
          </div>
          <div className={css.statusLine} data-testid="status-line">
            <span>{layersAtOnce(playable.layers)} layers at once</span>
            <span>{length.toFixed(2)} s</span>
            <StatusTime player={player} length={length} />
            <PlayerFps />
            <StageSwitch value={previewStage} onChange={setPreviewStage} />
            <SoundControls sound={sound} hasSound={heard.length > 0} />
          </div>
          <AgentRunView run={agent.run} error={agent.error} onCancel={() => void agent.cancel()} onDismiss={agent.dismiss} />
          <StudioRequests
            requests={requests}
            status={mcpStatus}
            onCancel={(r) => void api.cancelStudioRequest(r.id).then(noteRequest).catch((err: unknown) => setToast({ text: errorMessage(err), undo: false }))}
            undoable={(r) => r.version !== null && r.version === versionNumber && r.baseVersion > 0 && !dirty && viewing === null && !agent.running}
            onUndo={(r) => void undoRequest(r)}
          />
          {vis.prompt && (
            <section className={css.feedbackBar} aria-label="Feedback for the AI" data-testid="feedback-bar">
              <div className={css.feedbackBarRow}>
                <span className={css.caps}>Feedback</span>
                {feedbackNotes.length ? (
                  <span className={css.feedbackSummary} data-testid="feedback-summary">
                    {feedbackNotes.map((n) => `${targetWords(n.target)}: ${chipLabels(n.chips) || 'a note'}${n.chips.length && n.text ? ' + a note' : ''}`).join(' · ')}
                  </span>
                ) : (
                  <span className={css.feedbackSummary}>Select a layer and pick chips in the inspector, or give feedback on the whole effect.</span>
                )}
                <span className={ui.spacer} />
                <button
                  type="button"
                  className={css.smallButton}
                  aria-pressed={effectFeedbackOpen}
                  aria-expanded={effectFeedbackOpen}
                  data-testid="effect-feedback-toggle"
                  disabled={readOnly}
                  onClick={() => setEffectFeedbackOpen((o) => !o)}
                >
                  Whole effect{EFFECT_NOTE in drafts ? ' •' : ''}
                </button>
                <span title={feedbackOff ?? (feedbackKind === 'praise' ? 'Nothing to fix: it is noted as great' : aiMode === 'mcp' ? SEND_READY : 'Let the agent fix what the feedback says')}>
                  <button type="button" className={css.smallPrimary} disabled={feedbackOff !== null || feedbackBusy} onClick={() => void sendFeedback()} data-testid="feedback-send">
                    {feedbackKind === 'praise' ? 'Save praise' : aiMode === 'mcp' ? 'Send feedback' : 'Fix with AI'}
                  </button>
                </span>
              </div>
              {effectFeedbackOpen && (
                <FeedbackChips
                  about="the whole effect"
                  note={drafts[EFFECT_NOTE] ?? null}
                  disabled={readOnly}
                  onToggle={(c) => editNotes((d) => toggleChip(d, EFFECT_NOTE, c))}
                  onText={(t) => editNotes((d) => setNoteText(d, EFFECT_NOTE, t), 'feedback:effect:text')}
                  onTextDone={commit}
                  onClear={() => editNotes((d) => clearNote(d, EFFECT_NOTE))}
                  testId="effect-feedback"
                />
              )}
              {feedbackNotes.length > 0 && feedbackOff && (
                <div className={css.promptWhy} role="status" data-testid="feedback-why">
                  {feedbackOff}.
                </div>
              )}
            </section>
          )}
          {vis.prompt && (
            <form
              className={css.prompt}
              onSubmit={(e) => {
                e.preventDefault();
                void applyChange();
              }}
            >
              <div className={`${ui.segmented} ${mcpCss.mode}`} role="group" aria-label="Who the AI box talks to" data-testid="ai-mode" data-mode={aiMode}>
                <button
                  type="button"
                  aria-pressed={aiMode === 'app'}
                  onClick={() => chooseMode('app')}
                  title="The effect agent inside this app (needs ANTHROPIC_API_KEY on the server)"
                >
                  In-app AI
                </button>
                <button
                  type="button"
                  aria-pressed={aiMode === 'mcp'}
                  onClick={() => chooseMode('mcp')}
                  title={mcpConnected(mcpStatus) ? 'Send it to your connected MCP client' : 'No MCP client is connected: requests wait until one is'}
                >
                  <span className={mcpCss.modeDot} data-on={mcpConnected(mcpStatus)} aria-hidden="true" />
                  MCP
                </button>
              </div>
              <label htmlFor="studio-change">Change</label>
              <input
                id="studio-change"
                className={css.text}
                placeholder={
                  aiMode === 'mcp'
                    ? `Tell ${mcpStatus?.primary?.name ?? 'your MCP client'} what to change, e.g. more sparks at the base`
                    : 'More sparks at the base, and let the pillar fade from the bottom up'
                }
                value={change}
                maxLength={2000}
                onChange={(e) => setChange(e.target.value)}
                disabled={agent.running || sending}
              />
              <span title={applyTitle}>
                <button type="submit" className={ui.button} disabled={!applyReady || sending} data-testid="ai-submit">
                  {aiMode === 'mcp' ? 'Send' : 'Apply'}
                </button>
              </span>
            </form>
          )}
          {vis.prompt && sendError && (
            <div className={css.promptWhy} role="alert">
              {sendError}
            </div>
          )}
          {vis.prompt && applyWhy && (
            <div className={css.promptWhy} role="status" data-testid="apply-why">
              {applyWhy}
            </div>
          )}
          {vis.timeline && (
            <>
              <Splitter
                orientation="horizontal"
                label="Resize timeline"
                value={layout.timeline}
                min={LIMITS.timeline.min}
                max={timelineMax(win.height)}
                testId="edge-timeline"
                {...panelDrag('timeline', -1)}
              />
              <div className={css.timelineWrap} style={{ height: layout.timeline }} data-testid="timeline">
                <Timeline
                  graph={graph}
                  ids={doc.ids}
                  hidden={hidden}
                  selected={selected}
                  selection={selection}
                  readOnly={readOnly}
                  player={player}
                  onSelect={(id, mode) => {
                    setSoundSel(null);
                    selectWith(id, mode);
                  }}
                  below={{
                    end: soundEnd,
                    node: (axis) => (
                      <SoundRows
                        rows={soundList}
                        axis={axis}
                        selected={soundSel}
                        readOnly={readOnly}
                        peaks={(r) => (r.url ? sound.peaks(r.url) : null)}
                        onSelect={(i) => {
                          setSoundSel(i);
                          setSelected(null);
                        }}
                        onMove={(i, t, group) => edit((d) => ({ ...d, graph: moveSound(d.graph, cues, i, startFor(d.graph, cues, i, t)) }), group)}
                        onCommit={commit}
                        onDelete={removeSound}
                        onToggleMute={(i) =>
                          setMutedSounds((m) => {
                            const n = new Set(m);
                            if (n.has(i)) n.delete(i);
                            else n.add(i);
                            return n;
                          })
                        }
                        onInspect={(i) => {
                          setSoundSel(i);
                          setSelected(null);
                          if (!vis.right) setLayout((l) => togglePanel(l, 'right'));
                        }}
                        onAsk={vis.prompt && !readOnly ? askForSound : undefined}
                      />
                    ),
                  }}
                  onBarChange={(i, patch, group) =>
                    setLayer(i, (l) => (patch.life !== undefined ? setParam(l, 'life', patch.life) : l), group)
                  }
                  onBarsMove={(starts, group) => edit((d) => setStarts(d, starts), group)}
                  onCommit={commit}
                  onDelete={deleteLayers}
                  onDuplicate={duplicateLayers_}
                  onToggleHidden={toggleHiddenIds}
                  onInspect={inspect}
                  markers={markers}
                />
              </div>
            </>
          )}
        </div>
        {vis.right && (
          <>
            <Splitter
              orientation="vertical"
              label="Resize layers panel"
              value={layout.right}
              min={LIMITS.right.min}
              max={LIMITS.right.max}
              testId="edge-right"
              {...panelDrag('right', -1)}
            />
            <aside
              className={css.rightPanel}
              style={{ width: layout.right }}
              aria-label="Layers and inspector"
              data-testid="right-panel"
              ref={rightRef}
            >
              <div className={css.layersPart} style={{ flexBasis: `${layout.layersSplit * 100}%` }}>
                <div className={css.panelHead}>
                  <span className={css.caps}>Layers</span>
                  <span className={css.headCount}>{graph.layers.length}</span>
                  <span className={ui.spacer} />
                  <button
                    type="button"
                    className={css.miniButton}
                    onClick={() => toggle('right')}
                    aria-label="Hide layers panel (2)"
                    title="Hide (2)"
                  >
                    <CloseIcon size={12} />
                  </button>
                </div>
                <div className={css.panelScroll}>
                  <LayersList
                    layers={graph.layers}
                    ids={doc.ids}
                    hidden={hidden}
                    selected={selected}
                    readOnly={readOnly}
                    onSelect={setSelected}
                    onToggleHidden={(id) =>
                      setHidden((h) => {
                        const n = new Set(h);
                        if (n.has(id)) n.delete(id);
                        else n.add(id);
                        return n;
                      })
                    }
                    onMove={moveLayer}
                    onDuplicate={duplicateLayer}
                    onDelete={deleteLayer}
                    noted={noted}
                    onFeedback={(id) => {
                      inspect(id);
                      setLayerFeedbackOpen(true);
                    }}
                  />
                  <MadeForEffect effectId={effectId} projectId={projectId} layers={graph.layers} readOnly={readOnly} useTexture={useTexture} />
                </div>
              </div>
              <Splitter
                orientation="horizontal"
                label="Resize layers and inspector"
                value={Math.round(layout.layersSplit * 100)}
                min={Math.round(LIMITS.split.min * 100)}
                max={Math.round(LIMITS.split.max * 100)}
                testId="edge-split"
                onDrag={(base, d) => {
                  const h = rightRef.current?.getBoundingClientRect().height ?? 1;
                  const v = Math.min(LIMITS.split.max, Math.max(LIMITS.split.min, base / 100 + d / h));
                  setLayout((l) => ({ ...l, layersSplit: v }));
                }}
                onReset={() => setLayout((l) => ({ ...l, layersSplit: LIMITS.split.def }))}
              />
              <div className={css.inspectorPart}>
                <div className={css.panelHead}>
                  <span className={css.caps}>Inspector</span>
                  <span className={css.inspectorTitle}>{placedSound ? 'Sound' : selectedLayer ? layerName(selectedLayer) : ''}</span>
                </div>
                {placedSound && soundSel !== null ? (
                  <SoundInspector
                    sound={placedSound}
                    name={soundList[soundSel]?.label ?? placedSound.asset}
                    automatic={graph.sounds === undefined}
                    readOnly={readOnly}
                    onChange={(field, value) =>
                      edit((d) => ({ ...d, graph: setSoundField(d.graph, cues, soundSel, field, value) }), `sound:${soundSel}:${field}`)
                    }
                  />
                ) : (
                  <>
                    <EffectColour
                      palette={graph.palette}
                      readOnly={readOnly}
                      onChange={(name) => {
                        edit((d) => ({ ...d, graph: { ...d.graph, palette: name } }));
                        commit();
                      }}
                    />
                    <Inspector
                      key={selectedLayer?.type ?? ''}
                      layer={selectedLayer}
                      layerTitle={selectedLayer ? layerName(selectedLayer) : ''}
                      readOnly={readOnly}
                      onChange={(name, value, group) => setLayer(selectedIndex, (l) => setParam(l, name, value), group ? `${selected}:${name}:${group}` : null)}
                      onCommit={commit}
                    />
                  </>
                )}
                {!placedSound && selectedLayer && selected && !viewing && (
                  <div className={css.layerFeedback}>
                    <button
                      type="button"
                      className={css.feedbackToggle}
                      aria-expanded={layerFeedbackOpen}
                      data-testid="layer-feedback-toggle"
                      onClick={() => setLayerFeedbackOpen((o) => !o)}
                    >
                      {layerFeedbackOpen ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                      <span className={css.caps}>Feedback on this layer</span>
                      {drafts[selected] && <span className={css.feedbackDot} aria-label="has feedback" />}
                    </button>
                    {layerFeedbackOpen && (
                      <FeedbackChips
                        about={`layer ${selectedIndex + 1} (${selectedLayer.type})`}
                        note={drafts[selected] ?? null}
                        disabled={readOnly}
                        onToggle={(c) => editNotes((d) => toggleChip(d, selected, c))}
                        onText={(t) => editNotes((d) => setNoteText(d, selected, t), `feedback:${selected}:text`)}
                        onTextDone={commit}
                        onClear={() => editNotes((d) => clearNote(d, selected))}
                        testId="layer-feedback"
                      />
                    )}
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </div>
      {toast && (
        <div className={css.toast} role="status">
          {toast.text}
          {toast.undo && (
            <button
              type="button"
              className={css.toastAction}
              onClick={() => {
                doUndo();
                setToast(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
      {saveOpen && (
        <SaveDialog
          busy={saveState.busy}
          error={saveState.error}
          details={saveState.details}
          canSave={parseGraph(hist.present.graph).ok}
          nextNumber={versionNumber + 1}
          onSave={(note) => void saveVersion(hist.present.graph, note)}
          onClose={() => setSaveOpen(false)}
        />
      )}
      {exportOpen && (
        <ExportDialog
          effectId={effectId}
          effectName={effectName}
          version={viewing ? viewing.version.number : versionNumber}
          unsaved={dirty && !viewing}
          onClose={() => setExportOpen(false)}
        />
      )}
      {tourOpen && <Tour steps={STUDIO_TOUR} onDone={endTour} />}
      {exemplarsOpen && (
        <ExemplarGallery
          projectId={projectId}
          mode="use"
          effect={{ id: effectId, name: effectName, characterId }}
          onClose={() => setExemplarsOpen(false)}
          onDone={(done) => {
            setExemplarsOpen(false);
            if (done.mode === 'use') openSaved(done.version, `Saved as version ${done.version.number}, from the exemplar.`);
          }}
        />
      )}
      {leaveTo && (
        <ConfirmDialog
          title="Leave without saving?"
          body="The changes since the last saved version will be lost."
          confirmLabel="Leave"
          danger
          onConfirm={() => {
            const to = leaveTo;
            setSavedDoc(hist.present); // nothing to guard any more
            setLeaveTo(null);
            navigate(to);
          }}
          onClose={() => setLeaveTo(null)}
        />
      )}
    </Shell>
    </EffectAssetsContext.Provider>
  );
}

function SaveDialog({
  busy,
  error,
  details,
  canSave,
  nextNumber,
  onSave,
  onClose,
}: {
  busy: boolean;
  error: string | null;
  details: string[];
  canSave: boolean;
  nextNumber: number;
  onSave: (note: string) => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  return (
    <Modal
      title={`Save version ${nextNumber}`}
      onClose={onClose}
      onSubmit={() => canSave && onSave(note.trim())}
      actions={
        <>
          <button type="button" className={ui.button} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={ui.primary} disabled={busy || !canSave}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      {canSave && (
        <div className={css.dialogField}>
          <label htmlFor="save-note" className={ui.label}>
            Note (optional)
          </label>
          <input
            id="save-note"
            className={ui.input}
            value={note}
            maxLength={500}
            autoFocus
            placeholder="What changed"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      )}
      {error && (
        <div className={ui.error} role="alert">
          {error}
          {details.length > 0 && (
            <ul>
              {details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}

function VersionMenu({
  effectId,
  current,
  onOpen,
  onClose,
}: {
  effectId: string;
  current: number;
  onOpen: (n: number) => void;
  onClose: () => void;
}) {
  const versions = useQuery({ queryKey: ['versions', effectId], queryFn: () => api.versions(effectId) });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <div className={css.versionMenu} ref={ref} role="menu" aria-label="Versions">
      {versions.isPending && <p className={css.menuNote}>Loading versions</p>}
      {versions.isError && <p className={css.menuNote}>{errorMessage(versions.error)}</p>}
      {versions.data?.map((v) => (
        <button
          key={v.id}
          type="button"
          role="menuitem"
          className={`${css.versionItem} ${v.number === current ? css.versionCurrent : ''}`}
          onClick={() => onOpen(v.number)}
        >
          <span className="mono">v{v.number}</span>
          <span className={css.versionNote}>
            {v.via === 'mcp' && (
              <span className={mcpCss.versionBadge} title="Made by an MCP client" data-testid="version-mcp">
                MCP
              </span>
            )}{' '}
            {v.note || '—'}
          </span>
          <span className={css.versionDate}>{formatDateTime(v.createdAt)}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * The time readout of the status line. It follows the player on its own: were the page to hold the time, the whole
 * studio would re-render 20 times a second while the effect plays, on the thread the player runs on.
 */
function StatusTime({ player, length }: { player: FxPlayer; length: number }) {
  const el = useRef<HTMLSpanElement>(null);
  useFollowPlay(
    player,
    length,
    (time) => {
      const text = `${time.toFixed(2)} s · frame ${Math.round(time * 60)} of ${Math.round(length * 60)}`;
      if (el.current && el.current.textContent !== text) el.current.textContent = text;
    },
    20,
  );
  return <span ref={el} data-testid="status-time" />;
}

/** The player's frame rate, re-rendered on its own (it changes on every poll of the player). */
function PlayerFps() {
  const fps = usePlayerFps();
  return <span>{fps === null ? '– fps' : `${fps} fps`}</span>;
}
