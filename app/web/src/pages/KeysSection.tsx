import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { KEY_LABELS, type KeysStatus, type KeyStatus, type KeyTestResult } from '@fx/shared';
import { api, errorMessage } from '../api';
import ui from '../components/ui.module.css';
import page from './Page.module.css';
import css from './KeysSection.module.css';

const SOURCE_TEXT: Record<KeyStatus['source'], string> = {
  'env-file': 'from .env',
  environment: 'from the environment',
  settings: 'saved here',
  none: 'not set',
};

/**
 * Settings > Keys (spec 95a): the user's own keys, entered here and kept on this computer only (encrypted under the
 * data folder). The page never gets a key back: whether one is set, where it comes from, its last four characters.
 */
export function KeysSection() {
  const qc = useQueryClient();
  const keys = useQuery({ queryKey: ['keys'], queryFn: api.keys, retry: false });
  const put = (s: KeysStatus) => {
    qc.setQueryData(['keys'], s);
    // generation, the agent and the MCP setup read the keys: ask them again
    void qc.invalidateQueries({ queryKey: ['models'] });
    void qc.invalidateQueries({ queryKey: ['agent'] });
  };
  return (
    <section className={page.settings} aria-labelledby="keys-settings" data-testid="keys-settings">
      <h2 id="keys-settings">Keys</h2>
      <p className={page.headerMeta}>
        Your own keys for the providers the studio can use. They stay on this computer: saved encrypted in the studio's
        data folder, never shown again, never sent to this page. A key in .env or the environment wins over one saved
        here.
      </p>
      {keys.isPending ? (
        <p className={page.headerMeta}>Loading keys</p>
      ) : keys.isError || !keys.data ? (
        <div className={ui.error} role="alert">
          {errorMessage(keys.error)}
        </div>
      ) : (
        <>
          {keys.data.unreadable && (
            <div className={ui.error} role="alert" data-testid="keys-unreadable">
              Keys saved earlier cannot be read on this computer (its machine key changed). Enter them again.
            </div>
          )}
          <ul className={css.list}>
            {keys.data.keys.map((k) => (
              <KeyRow key={k.name} k={k} onStatus={put} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function KeyRow({ k, onStatus }: { k: KeyStatus; onStatus: (s: KeysStatus) => void }) {
  const label = KEY_LABELS[k.name];
  const fieldId = useId();
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState(false);
  const [test, setTest] = useState<KeyTestResult | null>(null);
  const [shownToken, setShownToken] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.setKey(k.name, value.trim()),
    onSuccess: (s) => {
      setValue('');
      setEditing(false);
      setTest(null);
      onStatus(s);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.removeKey(k.name),
    onSuccess: (s) => {
      setTest(null);
      setShownToken(null);
      onStatus(s);
    },
  });
  const check = useMutation({ mutationFn: () => api.checkKey(k.name), onSuccess: setTest });
  const make = useMutation({
    mutationFn: api.makeMcpToken,
    onSuccess: (r) => {
      setShownToken(r.token);
      onStatus(r.status);
    },
  });
  const error = save.error ?? remove.error ?? check.error ?? make.error;
  const fromOutside = k.source === 'env-file' || k.source === 'environment';
  return (
    <li className={css.row} data-testid={`key-${k.name}`} data-set={k.set ? 'true' : 'false'} data-source={k.source}>
      <div className={css.head}>
        <strong>{label.title}</strong>
        <span className={css.state} data-testid={`key-${k.name}-state`}>
          {k.set ? (
            <>
              Set, {SOURCE_TEXT[k.source]}
              {k.envName && fromOutside ? <span className="mono"> ({k.envName})</span> : null}
              {k.last4 && <span className="mono"> · ends in {k.last4}</span>}
            </>
          ) : (
            'Not set'
          )}
        </span>
      </div>
      <p className={css.what}>{label.what}</p>
      {k.savedButOverridden && (
        <p className={css.note} data-testid={`key-${k.name}-overridden`}>
          A key is saved here too, but {k.envName} wins. Remove it from .env to use the saved one.
        </p>
      )}
      {(editing || !k.set) && !fromOutside ? (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) save.mutate();
          }}
        >
          <label htmlFor={fieldId} className="visually-hidden">
            {label.title} key
          </label>
          <input
            id={fieldId}
            className={ui.input}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={k.name === 'mcpToken' ? 'Paste a token, or make one' : 'Paste the key'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            data-testid={`key-${k.name}-input`}
          />
          <button type="submit" className={`${ui.button} ${ui.primary}`} disabled={!value.trim() || save.isPending} data-testid={`key-${k.name}-save`}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
          {k.name === 'mcpToken' && (
            <button type="button" className={ui.button} disabled={make.isPending} onClick={() => make.mutate()} data-testid="key-mcpToken-make">
              Make one
            </button>
          )}
          {editing && (
            <button type="button" className={ui.button} onClick={() => setEditing(false)}>
              Cancel
            </button>
          )}
        </form>
      ) : (
        <div className={css.actions}>
          <button type="button" className={ui.button} disabled={!k.set || check.isPending} onClick={() => check.mutate()} data-testid={`key-${k.name}-test`}>
            {check.isPending ? 'Testing…' : 'Test'}
          </button>
          {!fromOutside && (
            <>
              <button type="button" className={ui.button} onClick={() => setEditing(true)} data-testid={`key-${k.name}-replace`}>
                Replace
              </button>
              <button
                type="button"
                className={`${ui.button} ${ui.danger}`}
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
                data-testid={`key-${k.name}-remove`}
              >
                Remove
              </button>
            </>
          )}
        </div>
      )}
      {shownToken && (
        <div className={css.token} role="status" data-testid="key-mcpToken-shown">
          <span>Copy this token into your AI's MCP settings now. It is not shown again.</span>
          <code className="mono">{shownToken}</code>
          <button
            type="button"
            className={ui.button}
            onClick={() => {
              void navigator.clipboard?.writeText(shownToken).catch(() => undefined);
            }}
          >
            Copy
          </button>
          <button type="button" className={ui.button} onClick={() => setShownToken(null)}>
            Done
          </button>
          <ConnectCommands token={shownToken} />
        </div>
      )}
      {test && (
        <p className={test.ok ? css.good : css.bad} role="status" data-testid={`key-${k.name}-test-result`}>
          {test.message}
        </p>
      )}
      {error && (
        <div className={ui.error} role="alert">
          {errorMessage(error)}
        </div>
      )}
    </li>
  );
}

/** The MCP endpoint of the local server (the API's port, PORT in .env, 3001 by default). */
export const MCP_URL = 'http://127.0.0.1:3001/mcp';

/** Ready-to-paste connect commands with the new token filled in: one click, one paste. */
export function connectCommands(token: string) {
  return {
    claudeCode: `claude mcp add --transport http pyronudge ${MCP_URL} --header "Authorization: Bearer ${token}"`,
    json: JSON.stringify({ mcpServers: { pyronudge: { serverUrl: MCP_URL, url: MCP_URL, headers: { Authorization: `Bearer ${token}` } } } }, null, 2),
  };
}

function ConnectCommands({ token }: { token: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  const c = connectCommands(token);
  const copy = (what: string, text: string) => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(what);
        setTimeout(() => setCopied(null), 1500);
      })
      .catch(() => undefined);
  };
  return (
    <div className={css.connect} data-testid="mcp-connect-commands">
      <span>Or copy the whole connect step, token included:</span>
      <button type="button" className={ui.button} onClick={() => copy('code', c.claudeCode)} data-testid="copy-connect-claude-code">
        {copied === 'code' ? 'Copied' : 'Copy Claude Code command'}
      </button>
      <button type="button" className={ui.button} onClick={() => copy('json', c.json)} data-testid="copy-connect-json">
        {copied === 'json' ? 'Copied' : 'Copy JSON config (Antigravity, Cursor, others)'}
      </button>
    </div>
  );
}
