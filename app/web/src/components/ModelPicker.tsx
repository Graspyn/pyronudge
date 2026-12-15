import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ModelInfo } from '@fx/shared';
import { Popover } from './Popover';
import css from './ModelPicker.module.css';

const PROVIDER: Record<ModelInfo['provider'], string> = {
  fal: 'fal.ai',
  elevenlabs: 'ElevenLabs',
  gemini: 'Google Gemini',
  openai: 'OpenAI',
};

/** Why a model cannot be picked, or null. The spending guard needs a cost it can work out. */
export function unusableReason(m: ModelInfo): string | null {
  if (m.pricePending) return 'Price still loading';
  if (!m.estimate) return m.price ? 'Cost per generation unknown' : 'No published price';
  return null;
}

/**
 * A popover of generation models (spec 21): search on top, "Recommended" first, then "All models", each row with name,
 * provider, price and a line of description. The popover floats above the page, so it never moves the panel around it.
 * Arrow keys move, Enter picks, Escape closes and returns focus to the field.
 */
export function ModelPicker({
  models,
  value,
  onChange,
  disabled = false,
  label = 'Model',
}: {
  models: ModelInfo[];
  value: string | null;
  onChange: (id: string) => void;
  disabled?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const labelId = useId();
  const selected = models.find((m) => m.id === value) ?? null;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return models;
    return models.filter((m) =>
      `${m.name} ${m.id} ${PROVIDER[m.provider]} ${m.tags.join(' ')}`.toLowerCase().includes(q),
    );
  }, [models, query]);
  const groups = [
    { label: 'Recommended', items: shown.filter((m) => m.recommended) },
    { label: 'All models', items: shown.filter((m) => !m.recommended) },
  ].filter((g) => g.items.length > 0);
  const flat = groups.flatMap((g) => g.items).filter((m) => !unusableReason(m));

  useEffect(() => {
    if (open) search.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open || !active) return;
    list.current?.querySelector(`[data-id="${CSS.escape(active)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const dismiss = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);
  const close = () => {
    dismiss();
    button.current?.focus();
  };
  const pick = (m: ModelInfo) => {
    if (unusableReason(m)) return;
    onChange(m.id);
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = flat.findIndex((m) => m.id === active);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(flat[Math.min(flat.length - 1, i + 1)]?.id ?? null);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(flat[Math.max(0, i - 1)]?.id ?? null);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const m = flat.find((x) => x.id === active) ?? flat[0];
      if (m) pick(m);
    } else if (e.key === 'Tab') {
      dismiss();
    }
  };

  return (
    <div className={css.wrap}>
      <span id={labelId} className={css.label}>
        {label}
      </span>
      <button
        ref={button}
        type="button"
        className={css.trigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={labelId}
        aria-controls={open ? listId : undefined}
        disabled={disabled || models.length === 0}
        onClick={() => {
          setActive(value);
          setOpen((o) => !o);
        }}
        data-testid="model-picker"
      >
        {selected ? (
          <>
            <span className={css.name}>{selected.name}</span>
            <span className={css.meta}>
              {PROVIDER[selected.provider]} · {selected.priceText}
            </span>
          </>
        ) : (
          <span className={css.meta}>{models.length ? 'Choose a model' : 'No models available'}</span>
        )}
        <span className={css.caret} aria-hidden="true">
          ▾
        </span>
      </button>
      <Popover anchor={button} open={open} onClose={dismiss} width={360} maxHeight={420} data-testid="model-popover">
        <div className={css.pop} onKeyDown={onKeyDown}>
          <input
            ref={search}
            className={css.search}
            type="search"
            placeholder={`Search ${models.length} models`}
            aria-label="Search models"
            aria-controls={listId}
            aria-activedescendant={active ? `${listId}-${active}` : undefined}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(null);
            }}
          />
          <div
            ref={list}
            id={listId}
            role="listbox"
            aria-labelledby={labelId}
            tabIndex={-1}
            className={css.list}
            aria-activedescendant={active ? `${listId}-${active}` : undefined}
          >
            {groups.length === 0 && <div className={css.empty}>No model matches “{query}”.</div>}
            {groups.map((g) => (
              <div key={g.label} role="group" aria-label={g.label}>
                <div className={css.group} aria-hidden="true">
                  {g.label} <span className={css.count}>{g.items.length}</span>
                </div>
                {g.items.map((m) => {
                  const reason = unusableReason(m);
                  return (
                    <div
                      key={m.id}
                      id={`${listId}-${m.id}`}
                      data-id={m.id}
                      role="option"
                      aria-selected={m.id === value}
                      aria-disabled={reason ? true : undefined}
                      className={css.option}
                      data-active={m.id === active || undefined}
                      onPointerMove={() => !reason && setActive(m.id)}
                      onClick={() => pick(m)}
                      title={m.description || m.id}
                    >
                      <span className={css.optTop}>
                        <span className={css.name}>{m.name}</span>
                        <span className={css.price} data-testid="model-price">
                          {m.priceText}
                        </span>
                      </span>
                      <span className={css.optBottom}>
                        <span className={css.provider}>{PROVIDER[m.provider]}</span>
                        {m.needsImage && <span className={css.provider}>needs a start frame</span>}
                        {reason && <span className={css.reason}>{reason}</span>}
                        {m.description && <span className={css.desc}>{m.description}</span>}
                      </span>
                      {m.note && <span className={css.note}>{m.note}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </Popover>
    </div>
  );
}
