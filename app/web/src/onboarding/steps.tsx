// The steps of the first run (spec 94d.1). Each step is one entry of ONBOARDING_STEPS; the welcome page shows them in
// order (stepsFor: the contribution question of spec 94c only when this install can send and it was not answered).

import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ComponentType } from 'react';
import type { OnboardingAiMode, OnboardingState, SampleProject } from '@fx/shared';
import { api, errorMessage } from '../api';
import { ErrorState, LoadingState } from '../components/States';
import ui from '../components/ui.module.css';
import { ConsentStep } from '../contribute/ConsentDialog';
import { PRODUCT_NAME } from '../product';
import css from './Welcome.module.css';

export type StepProps = {
  state: OnboardingState;
  /** the AI choice made on this run of the welcome (saved when the welcome finishes) */
  aiMode: OnboardingAiMode | null;
  setAiMode: (m: OnboardingAiMode) => void;
  sample: SampleProject | null;
  setSample: (s: SampleProject) => void;
  /** lets the step say whether Next may be pressed yet */
  setCanGoOn: (ok: boolean) => void;
};

export type OnboardingStep = { id: string; title: string; Component: ComponentType<StepProps> };

export const ONBOARDING_STEPS: OnboardingStep[] = [
  { id: 'welcome', title: 'Welcome', Component: WelcomeStep },
  { id: 'how', title: 'How it works', Component: HowStep },
  { id: 'ai', title: 'Your AI', Component: AiStep },
  { id: 'sample', title: 'Sample project', Component: SampleStep },
  { id: 'improve', title: 'Help improve', Component: ImproveStep },
  { id: 'ready', title: 'Ready', Component: ReadyStep },
];

/** The steps of this run of the welcome: the contribution question only when it is to be asked. */
export function stepsFor({ askConsent }: { askConsent: boolean }): OnboardingStep[] {
  return ONBOARDING_STEPS.filter((s) => s.id !== 'improve' || askConsent);
}

// ---- 1. welcome ------------------------------------------------------------------------------------------------------

/** The machine checks of `npm run doctor`: shown only when something the studio needs is missing. */
function MachineCheck() {
  const setup = useQuery({ queryKey: ['setup-check'], queryFn: api.setupCheck, staleTime: 60_000, retry: false });
  if (setup.isPending) return <LoadingState inline label="Checking this machine" />;
  if (setup.isError) return null; // an older server without /api/setup: nothing to say
  const missing = (setup.data.checks ?? []).filter((c) => c.required && !c.ok);
  if (!missing.length) {
    return (
      <p className={css.ok} data-testid="machine-ok">
        <span className={css.dotOk} aria-hidden /> This machine has everything the studio needs.
      </p>
    );
  }
  return (
    <div className={css.warnBox} role="status" data-testid="machine-missing">
      <strong>Before the preview can play, this machine needs:</strong>
      <ul>
        {missing.map((c) => (
          <li key={c.id}>
            <b>{c.title}</b>: {c.detail}
          </li>
        ))}
      </ul>
      <span>
        Run <code>npm run setup</code> in the app folder; it fixes what it can and says what is left. You can go on with
        the welcome meanwhile.
      </span>
    </div>
  );
}

function WelcomeStep() {
  return (
    <div className={css.step}>
      <h1 className={css.h1}>Welcome to {PRODUCT_NAME}</h1>
      <p className={css.lead}>
        A studio for real-time game effects. Say what you want, in words or with pictures, and an AI builds the effect.
        You see it play live in the game engine, change it in words or by hand, and export it into your game.
      </p>
      <ul className={css.points}>
        <li>
          <strong>Made for games.</strong> Hits, spells, projectiles, auras and places, in stylized, anime or realistic
          looks, on a character that moves.
        </li>
        <li>
          <strong>Yours to change.</strong> Every effect is a stack of layers with a timeline. Every change is a version
          you can go back to.
        </li>
        <li>
          <strong>Free to run.</strong> Use your own Claude through MCP, or your own API key. Nothing is sent anywhere
          else unless you choose to share.
        </li>
      </ul>
      <MachineCheck />
      <p className={css.small}>
        Setup takes about three minutes. Skip setup (bottom left) is there on every step, and Settings brings the welcome
        back.
      </p>
    </div>
  );
}

// ---- 2. how it works ---------------------------------------------------------------------------------------------------

/** The loop a first user goes through, in order. */
const FLOW: { title: string; body: string }[] = [
  {
    title: 'Say what you want',
    body: 'Describe the effect in a few words, like "a fireball that leaves a trail of embers". Pictures, a video or keyframes show the look and timing better than words. Or start from an exemplar, a finished effect of the same kind.',
  },
  {
    title: 'The AI builds it',
    body: 'Generate effect turns that into a stack of layers: a core, a glow, sparks, smoke. You watch it appear in the preview.',
  },
  {
    title: 'Watch it in the game engine',
    body: 'The preview plays the effect in a loop on a character that moves, from the game camera or any angle, at the frame rate a game would get.',
  },
  {
    title: 'Make it yours',
    body: 'Ask for changes in words ("more sparks at the base"), mark what is off with feedback chips, or change it by hand: retime layers on the timeline and tune colors, sizes and speeds in the inspector.',
  },
  {
    title: 'Keep and export',
    body: 'Every change is a version you can go back to. When it looks right, export it as a Godot scene, a web player page or the graph file.',
  },
];

/** The words the studio uses, so the tour and the user guide read easily. */
const WORDS: { word: string; meaning: string }[] = [
  { word: 'Project', meaning: 'A folder of effects for one game, with the pictures and sounds they share.' },
  { word: 'Effect', meaning: 'One hit, spell, projectile, aura or place.' },
  { word: 'Layer', meaning: 'One part of an effect, with its own timing and settings.' },
  { word: 'Exemplar', meaning: 'A finished effect to start from.' },
  { word: 'Reference', meaning: 'A picture or video that shows what you want.' },
  { word: 'Stage', meaning: 'The characters, move and backdrop the effect plays on.' },
  { word: 'Version', meaning: 'A saved state of an effect; nothing is ever overwritten.' },
];

function HowStep() {
  return (
    <div className={css.step} data-testid="welcome-how">
      <h1 className={css.h1}>How making an effect works</h1>
      <p className={css.lead}>Five steps, and you can go back and forth between them as often as you like.</p>
      <ol className={css.flow}>
        {FLOW.map((f, n) => (
          <li key={f.title}>
            <span className={css.flowNum} aria-hidden>
              {n + 1}
            </span>
            <span>
              <strong>{f.title}</strong>
              <span>{f.body}</span>
            </span>
          </li>
        ))}
      </ol>
      <details className={css.words}>
        <summary>Words you will see</summary>
        <dl>
          {WORDS.map((w) => (
            <div key={w.word}>
              <dt>{w.word}</dt>
              <dd>{w.meaning}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

// ---- 3. the AI -------------------------------------------------------------------------------------------------------

/** What GET /api/mcp/status answers (spec 94a); only the parts read here. */
type McpStatus = {
  state?: 'not_set_up' | 'connected' | 'working' | 'idle';
  primary?: { name?: string } | null;
  clients?: { name?: string }[];
};

function useMcpStatus() {
  return useQuery({
    queryKey: ['mcp-status', 'welcome'],
    queryFn: async (): Promise<McpStatus | null> => {
      const res = await fetch('/api/mcp/status');
      if (res.status === 404) return null; // a server without the status yet
      if (!res.ok) throw new Error(`status ${res.status}`);
      return (await res.json()) as McpStatus;
    },
    refetchInterval: 3000,
    retry: false,
  });
}

function CopyLine({ text, testId }: { text: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={css.copyLine}>
      <code data-testid={testId}>{text}</code>
      <button
        type="button"
        className={ui.button}
        onClick={() => {
          void navigator.clipboard
            ?.writeText(text)
            .then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
            .catch(() => undefined);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function McpCard({ selected, onSelect }: { selected: boolean; onSelect: () => void }) {
  const version = useQuery({ queryKey: ['app-version'], queryFn: api.appVersion, staleTime: Infinity, retry: false });
  const status = useMcpStatus();
  const dir = version.data?.appDir ?? '/path/to/pyronudge';
  const s = status.data;
  const live = s?.state && s.state !== 'not_set_up';
  const client = s?.primary?.name ?? s?.clients?.[0]?.name;
  return (
    <label className={css.choice} data-selected={selected} data-testid="choice-mcp">
      <input type="radio" name="ai" checked={selected} onChange={onSelect} />
      <span className={css.choiceBody}>
        <strong>My own Claude, through MCP</strong>
        <span>
          Free with a Claude subscription. Claude (Claude Code, Claude Desktop or another MCP app) works on your effects
          through the studio's tools, and you watch the result here.
        </span>
        {selected && (
          <span className={css.choiceMore}>
            <span>In a terminal, add the studio to Claude Code:</span>
            <CopyLine text={`claude mcp add pyronudge -- npm run mcp --silent --prefix "${dir}"`} testId="mcp-command" />
            <span className={css.small}>
              Other apps and the HTTP connection: see "Connect your Claude" in the user guide (Help menu, top right).
            </span>
            <span className={css.status} data-testid="mcp-live">
              {status.isPending ? (
                <LoadingState inline label="Checking for a connection" />
              ) : s === null ? (
                <>
                  <span className={css.dotIdle} aria-hidden /> Live status comes with a newer server. After adding it, ask
                  Claude: "list my PyroNudge projects".
                </>
              ) : live ? (
                <>
                  <span className={css.dotOk} aria-hidden /> Connected{client ? `: ${client}` : ''}.
                </>
              ) : (
                <>
                  <span className={css.dotIdle} aria-hidden /> Not connected yet. This updates by itself once Claude
                  connects.
                </>
              )}
            </span>
          </span>
        )}
      </span>
    </label>
  );
}

function KeyCard({ selected, onSelect }: { selected: boolean; onSelect: () => void }) {
  const agent = useQuery({ queryKey: ['agent'], queryFn: api.agent, staleTime: 10_000 });
  const test = useMutation({ mutationFn: api.testKey });
  const hasKey = agent.data?.available;
  return (
    <label className={css.choice} data-selected={selected} data-testid="choice-key">
      <input type="radio" name="ai" checked={selected} onChange={onSelect} />
      <span className={css.choiceBody}>
        <strong>An Anthropic API key</strong>
        <span>
          The AI inside the app builds effects on its own. You pay Anthropic for what it uses; each run stops at a spending
          limit you can set.
        </span>
        {selected && (
          <span className={css.choiceMore}>
            {hasKey ? (
              <span className={css.status}>
                <span className={css.dotOk} aria-hidden /> A key is set.
              </span>
            ) : (
              <>
                <span>
                  Paste your key from the Claude Console in Settings &gt; Keys (no restart needed). Or add this line to the{' '}
                  <code>.env</code> file in the app folder and restart the app (<code>npm run dev</code>):
                </span>
                <CopyLine text="ANTHROPIC_API_KEY=sk-ant-..." />
              </>
            )}
            <span className={css.row}>
              <button type="button" className={ui.button} onClick={() => test.mutate()} disabled={test.isPending} data-testid="test-key">
                {test.isPending ? 'Testing…' : 'Test the key'}
              </button>
              <button type="button" className={ui.button} onClick={() => void agent.refetch()}>
                Check again
              </button>
            </span>
            {test.data && (
              <span className={css.status} role="status" data-testid="key-result">
                <span className={test.data.ok ? css.dotOk : css.dotBad} aria-hidden /> {test.data.detail}
              </span>
            )}
            {test.isError && <span className={css.bad}>{errorMessage(test.error)}</span>}
          </span>
        )}
      </span>
    </label>
  );
}

function AiStep({ aiMode, setAiMode }: StepProps) {
  return (
    <div className={css.step}>
      <h1 className={css.h1}>How should the AI work for you?</h1>
      <p className={css.lead}>Both ways cost this app nothing. You can switch any time in the studio.</p>
      <div className={css.choices} role="radiogroup" aria-label="How the AI works">
        <McpCard selected={aiMode === 'mcp'} onSelect={() => setAiMode('mcp')} />
        <KeyCard selected={aiMode === 'api_key'} onSelect={() => setAiMode('api_key')} />
        <label className={css.choice} data-selected={aiMode === 'later'} data-testid="choice-later">
          <input type="radio" name="ai" checked={aiMode === 'later'} onChange={() => setAiMode('later')} />
          <span className={css.choiceBody}>
            <strong>Decide later</strong>
            <span>Start from the exemplars and edit by hand. Everything except the AI works without either.</span>
          </span>
        </label>
      </div>
    </div>
  );
}

// ---- 4. the sample project ---------------------------------------------------------------------------------------------

function SampleStep({ sample, setSample, setCanGoOn }: StepProps) {
  const make = useMutation({ mutationFn: api.sampleProject, onSuccess: setSample });
  useEffect(() => setCanGoOn(!make.isPending), [make.isPending, setCanGoOn]);
  return (
    <div className={css.step}>
      <h1 className={css.h1}>Start with a sample project</h1>
      <p className={css.lead}>
        Three finished effects to open, play and take apart: a stylized fireball, an anime lightning strike and a
        realistic campfire. You can change or delete them freely.
      </p>
      {sample ? (
        <ul className={css.sampleList} data-testid="sample-effects">
          {sample.effects.map((e) => (
            <li key={e.id}>
              <strong>{e.name}</strong>
              <span>{e.description}</span>
            </li>
          ))}
        </ul>
      ) : make.isError ? (
        <ErrorState compact error={make.error} what="sample project" onRetry={() => make.mutate()} />
      ) : (
        <div>
          <button type="button" className={ui.primary} onClick={() => make.mutate()} disabled={make.isPending} data-testid="make-sample">
            {make.isPending ? 'Making the sample project…' : 'Make the sample project'}
          </button>
        </div>
      )}
      {!sample && <p className={css.small}>Or skip this step and start an empty project of your own.</p>}
    </div>
  );
}

// ---- 5. help improve the tool (spec 94c) -----------------------------------------------------------------------------

/** The contribution question, asked once: a clear yes or no before Next. */
function ImproveStep({ setCanGoOn }: StepProps) {
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  useEffect(() => setCanGoOn(answer !== null), [answer, setCanGoOn]);
  return (
    <div className={css.step} data-testid="welcome-improve">
      <h1 className={css.h1}>Help the tool get better?</h1>
      {answer === null ? (
        <ConsentStep onDone={(s) => setAnswer(s.consent === 'yes' ? 'yes' : 'no')} />
      ) : (
        <p className={css.lead} role="status">
          {answer === 'yes'
            ? 'Thank you. What you make will help the next version. You can stop any time in Settings.'
            : 'Everything stays on this computer. You can change this any time in Settings.'}
        </p>
      )}
    </div>
  );
}

// ---- 6. ready ----------------------------------------------------------------------------------------------------------

function ReadyStep({ sample, aiMode }: StepProps) {
  return (
    <div className={css.step}>
      <h1 className={css.h1}>You are set</h1>
      <p className={css.lead}>
        {sample
          ? 'Open the fireball for a short tour of the studio, or go to your projects. The tour comes in four parts, and you can skip any part or all of it.'
          : 'Go to your projects and make the first one.'}
      </p>
      <ul className={css.points}>
        {aiMode === 'mcp' && (
          <li>
            In Claude, say what effect you want and that it should use PyroNudge. The studio shows what Claude is doing.
          </li>
        )}
        {aiMode === 'api_key' && <li>In the studio, describe the effect on the left and press Generate effect.</li>}
        {(!aiMode || aiMode === 'later') && (
          <li>Start from an exemplar (Exemplars, at the top of the studio) and change it by hand. Connect an AI later in Settings.</li>
        )}
        <li>
          A good first try: hold the preview with Space, click a bar in the timeline and change its color in the inspector.
          Ctrl+Z undoes anything.
        </li>
        <li>Press ? at any time for the keyboard shortcuts. The Help menu (top right) has the user guide and the tour.</li>
        <li>Settings has the first run again, and what the app may share.</li>
      </ul>
    </div>
  );
}
