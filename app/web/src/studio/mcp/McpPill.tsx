import type { McpPingResult, McpSetup, McpStatus } from '@fx/shared';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api';
import { Popover } from '../../components/Popover';
import ui from '../../components/ui.module.css';
import { imagesWords, imageStepText, minutes, paintingPill, pillOf, toolWords, transportWords } from './label';
import { refreshMcpStatus, useLatestMcpImage, useMcpStatusAt } from './mcpStore';
import css from './Mcp.module.css';

/** A clock that ticks every 15 seconds, for times counted on between status updates. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** The quiet time of the status, counted on between updates (the server sends only changes). */
function quietOf(status: McpStatus | null, at: number, now: number): number | null {
  if (status?.quietMs === null || status?.quietMs === undefined) return null;
  return status.quietMs + Math.max(0, now - at);
}

/**
 * The MCP pill in the studio's top bar (spec 94a): not set up, connected (client), working on this effect (tool),
 * idle. A click opens the details: the clients, Test connection, and the setup steps.
 */
export function McpPill({ effectId }: { effectId: string }) {
  const { status, at } = useMcpStatusAt();
  const now = useNow();
  const quiet = quietOf(status, at, now);
  const base = pillOf(status, effectId, quiet);
  // a picture on its way (spec 95b): the pill says which step it is at
  const latest = useLatestMcpImage();
  const painting = paintingPill(latest, now);
  const pill = painting && latest ? { text: painting, tone: 'busy' as const, tooltip: imageStepText(latest) } : base;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={css.pill}
        data-tone={pill.tone}
        data-state={status?.state ?? 'loading'}
        data-images={status?.images ?? 'unknown'}
        data-painting={painting ? 'true' : 'false'}
        data-testid="mcp-pill"
        title={pill.tooltip}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={css.dot} aria-hidden="true" />
        <span className={css.pillText}>{pill.text}</span>
      </button>
      <Popover open={open} anchor={anchor} onClose={() => setOpen(false)} width={440} maxHeight={560} data-testid="mcp-panel">
        <McpPanel status={status} effectId={effectId} quiet={quiet} now={now} onClose={() => setOpen(false)} />
      </Popover>
    </>
  );
}

function McpPanel({
  status,
  effectId,
  quiet,
  now,
  onClose,
}: {
  status: McpStatus | null;
  effectId: string;
  quiet: number | null;
  now: number;
  onClose: () => void;
}) {
  const [ping, setPing] = useState<{ busy: boolean; result: McpPingResult | null; error: string | null }>({ busy: false, result: null, error: null });
  const [rechecking, setRechecking] = useState(false);
  const recheck = async () => {
    setRechecking(true);
    try {
      await api.mcpRecheckImages();
    } catch {
      // the status stays as it was
    }
    setRechecking(false);
    void refreshMcpStatus();
  };
  const connected = Boolean(status && status.state !== 'not_set_up');
  const pill = pillOf(status, effectId, quiet);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  const test = async () => {
    setPing({ busy: true, result: null, error: null });
    try {
      const result = await api.mcpPing();
      setPing({ busy: false, result, error: null });
    } catch (err) {
      setPing({ busy: false, result: null, error: errorMessage(err) });
    }
    void refreshMcpStatus();
  };
  return (
    <div className={css.panel} role="dialog" aria-label="MCP connection">
      <div className={css.panelHead}>
        <span className={css.dot} data-tone={pill.tone} aria-hidden="true" />
        <strong>{pill.text}</strong>
      </div>
      <p className={css.panelText}>{pill.tooltip}</p>
      {connected && status && (
        <div className={css.row} data-testid="mcp-images">
          <span className={css.imagesLine} data-images={status.images}>
            {imagesWords(status.images)}
          </span>
          <button type="button" className={ui.button} onClick={() => void recheck()} disabled={rechecking} data-testid="mcp-images-recheck">
            {rechecking ? 'Asking…' : 'Check again'}
          </button>
        </div>
      )}
      {status && status.clients.length > 0 && (
        <ul className={css.clients} data-testid="mcp-clients">
          {status.clients.map((c) => (
            <li key={c.id}>
              <div className={css.clientName}>
                {c.name}
                {c.version && <span className={css.muted}> {c.version}</span>}
              </div>
              <div className={css.muted}>
                {transportWords(c)}
                {' · '}
                {c.sampling === 'tools' && c.reachable ? 'runs requests hands-free (sampling)' : 'takes requests when you say go'}
              </div>
              <div className={css.muted} data-testid="mcp-client-images">
                {imagesWords(c.images)}. {c.imagesNote}
              </div>
              {c.lastTool && (
                <div className={css.muted}>
                  Last: {toolWords(c.lastTool)}
                  {c.effectId === effectId ? ' on this effect' : ''}
                  {c.lastCallAt ? `, ${minutesAgo(c.lastCallAt, now)}` : ''}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className={css.row}>
        <button type="button" className={ui.button} onClick={() => void test()} disabled={ping.busy} data-testid="mcp-test">
          {ping.busy ? 'Testing…' : 'Test connection'}
        </button>
        {ping.result && (
          <span className={ping.result.ok ? css.good : css.bad} role="status" data-testid="mcp-test-result">
            {ping.result.message}
          </span>
        )}
        {ping.error && (
          <span className={css.bad} role="alert">
            {ping.error}
          </span>
        )}
      </div>
      {ping.result && ping.result.clients.some((c) => !c.ok || c.ms === null) && (
        <ul className={css.pingList}>
          {ping.result.clients.map((c) => (
            <li key={c.id}>
              <strong>{c.name}:</strong> {c.detail}
            </li>
          ))}
        </ul>
      )}
      {status && <SetupSteps setup={status.setup} open={!connected} />}
    </div>
  );
}

function minutesAgo(iso: string, now: number): string {
  const ms = now - Date.parse(iso);
  if (ms < 60_000) return 'just now';
  return `${minutes(ms)} ago`;
}

type Tab = 'code' | 'desktop' | 'other';

/** Copy-paste steps for Claude Code, Claude Desktop and any other MCP client. */
function SetupSteps({ setup, open }: { setup: McpSetup; open: boolean }) {
  const [tab, setTab] = useState<Tab>('code');
  const dir = setup.appDir;
  const desktop = JSON.stringify(
    { mcpServers: { 'pyronudge': { command: 'npm', args: ['run', 'mcp', '--silent', '--prefix', dir] } } },
    null,
    2,
  );
  return (
    <details className={css.setup} open={open} data-testid="mcp-setup">
      <summary>Set up an MCP client</summary>
      <div className={ui.segmented} role="group" aria-label="Client">
        <button type="button" aria-pressed={tab === 'code'} onClick={() => setTab('code')}>
          Claude Code
        </button>
        <button type="button" aria-pressed={tab === 'desktop'} onClick={() => setTab('desktop')}>
          Claude Desktop
        </button>
        <button type="button" aria-pressed={tab === 'other'} onClick={() => setTab('other')}>
          Others
        </button>
      </div>
      {tab === 'code' && (
        <ol className={css.steps}>
          <li>
            In a terminal, run:
            <Code text={`claude mcp add pyronudge -- npm run mcp --silent --prefix "${dir}"`} />
          </li>
          <li>Start Claude Code (or type /mcp in a running session). This pill turns green when it connects.</li>
          <li>
            For hands-free work, run its prompt <span className="mono">/mcp__pyronudge__studio_requests</span>: it waits for what you type in the AI box below
            and does it.
          </li>
        </ol>
      )}
      {tab === 'desktop' && (
        <ol className={css.steps}>
          <li>Settings, Developer, Edit Config opens claude_desktop_config.json. Add:</li>
          <li className={css.plain}>
            <Code text={desktop} block />
          </li>
          <li>Restart Claude Desktop. On Windows use npm.cmd as the command.</li>
        </ol>
      )}
      {tab === 'other' && (
        <ol className={css.steps}>
          <li>
            Any MCP client over stdio: the command
            <Code text={`npm run mcp --silent --prefix "${dir}"`} />
          </li>
          {setup.httpUrl ? (
            <li>
              Over HTTP: <Code text={setup.httpUrl} /> with the header <span className="mono">Authorization: Bearer</span> and your MCP token (Settings, Keys).
            </li>
          ) : (
            <li>Over HTTP: make a token in Settings, Keys (or set MCP_HTTP_TOKEN in .env), then connect to the API's /mcp with that token.</li>
          )}
        </ol>
      )}
      <p className={css.muted}>
        {setup.localLink
          ? 'Keep npm run dev running: npm run mcp passes through to it, so this studio sees your client and its work shows up here at once.'
          : 'The local link is off (MCP_LINK=off): npm run mcp then opens the data itself, and this pill only sees clients over HTTP.'}{' '}
        Your client uses your own Claude, so it costs this app nothing.
      </p>
    </details>
  );
}

function Code({ text, block = false }: { text: string; block?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // no clipboard (insecure context): the text can still be selected
    }
  };
  return (
    <span className={block ? css.codeBlock : css.code}>
      <code>{text}</code>
      <button type="button" className={css.copy} onClick={() => void copy()} aria-label="Copy">
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}
