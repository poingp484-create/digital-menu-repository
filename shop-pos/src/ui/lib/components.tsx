import { cloneElement, isValidElement, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { formatINR, parseRupees } from '../../shared/money';

// ---------------------------------------------------------------- toasts

interface Toast { id: number; kind: 'info' | 'ok' | 'error'; text: string; action?: { label: string; run: () => void }; ttl: number }
let toastList: Toast[] = [];
const toastSubs = new Set<() => void>();
let toastSeq = 1;
function toastEmit() { toastSubs.forEach((f) => f()); }

export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action'], ttl = kind === 'error' ? 8000 : 3500) {
  const t: Toast = { id: toastSeq++, kind, text, action, ttl };
  toastList = [...toastList, t].slice(-4);
  toastEmit();
  setTimeout(() => dismissToast(t.id), ttl);
}
function dismissToast(id: number) {
  toastList = toastList.filter((t) => t.id !== id);
  toastEmit();
}

export function Toasts() {
  const list = useSyncExternalStore((f) => { toastSubs.add(f); return () => toastSubs.delete(f); }, () => toastList);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <div className="grow">{t.text}</div>
          {t.action && <button className="btn sm" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}
          <button className="btn sm" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>✕</button>
        </div>
      ))}
    </div>
  );
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------------------------------------------------------- modal

export function Modal(props: { title: ReactNode; onClose?: () => void; children: ReactNode; footer?: ReactNode; size?: 'wide' | 'narrow' }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && props.onClose) { e.stopPropagation(); props.onClose(); } };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [props.onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && props.onClose) props.onClose(); }}>
      <div className={`modal ${props.size ?? ''}`} role="dialog" aria-modal="true">
        <div className="modal-h">
          <h2 className="grow">{props.title}</h2>
          {props.onClose && <button className="btn ghost sm" onClick={props.onClose} aria-label="Close">✕</button>}
        </div>
        <div className="modal-b">{props.children}</div>
        {props.footer && <div className="modal-f">{props.footer}</div>}
      </div>
    </div>
  );
}

export function Confirm(props: { title: string; text: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void | Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={props.title} onClose={props.onClose} size="narrow" footer={<>
      <button className="btn" onClick={props.onClose}>Cancel</button>
      <button className={`btn ${props.danger ? 'danger solid' : 'primary'}`} disabled={busy} onClick={async () => {
        setBusy(true);
        try { await props.onConfirm(); props.onClose(); } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
      }}>{props.confirmLabel ?? 'Confirm'}</button>
    </>}>
      <div>{props.text}</div>
    </Modal>
  );
}

// ---------------------------------------------------------------- fields

export function Field(props: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  // Link the label to a single form control so screen readers (and tests) can find it by name.
  const autoId = useId();
  let child = props.children;
  let target: string | undefined;
  if (isValidElement(child) && (typeof child.type !== 'string' || ['input', 'select', 'textarea'].includes(child.type))) {
    const el = child as ReactElement<{ id?: string }>;
    target = el.props.id ?? autoId;
    if (!el.props.id) child = cloneElement(el, { id: target });
  }
  return (
    <div className={`field ${props.className ?? ''}`}>
      <label htmlFor={target}>{props.label}</label>
      {child}
      {props.hint && <div className="hint">{props.hint}</div>}
    </div>
  );
}

/** Rupee input that reports integer paise (or null when empty/invalid). */
export function MoneyInput(props: { value: number | null; onChange: (paise: number | null) => void; big?: boolean; autoFocus?: boolean; placeholder?: string; inputRef?: React.Ref<HTMLInputElement>; onEnter?: () => void; id?: string; disabled?: boolean; ariaLabel?: string }) {
  const [text, setText] = useState(props.value === null ? '' : String(props.value / 100));
  const last = useRef(props.value);
  useEffect(() => {
    if (props.value !== last.current) {
      last.current = props.value;
      const cur = parseRupees(text);
      if (cur !== props.value) setText(props.value === null ? '' : (props.value / 100).toFixed(props.value % 100 ? 2 : 0));
    }
  }, [props.value]);
  const invalid = text.trim() !== '' && parseRupees(text) === null;
  return (
    <input
      id={props.id}
      ref={props.inputRef}
      aria-label={props.ariaLabel}
      className={`input ${props.big ? 'big' : ''} ${invalid ? 'invalid' : ''} num`}
      style={{ textAlign: 'left' }}
      inputMode="decimal"
      autoComplete="off"
      autoFocus={props.autoFocus}
      disabled={props.disabled}
      placeholder={props.placeholder ?? '0'}
      value={text}
      onChange={(e) => {
        const v = e.target.value.replace(/[^\d.,]/g, '');
        setText(v);
        const p = parseRupees(v);
        last.current = p;
        props.onChange(p);
      }}
      onKeyDown={(e) => { if (e.key === 'Enter' && props.onEnter) { e.preventDefault(); props.onEnter(); } }}
    />
  );
}

export function Money({ v, className }: { v: number | null | undefined; className?: string }) {
  return <span className={`num ${className ?? ''}`}>{v === null || v === undefined ? '—' : formatINR(v)}</span>;
}

export function Spinner() {
  return <div className="spinner" aria-label="Loading" />;
}

export function Brand({ sub }: { sub?: string }) {
  return (
    <div className="brand">
      <div className="brand-mark">S</div>
      <div>
        <div className="brand-name">ShopPOS</div>
        {sub && <div className="brand-sub">{sub}</div>}
      </div>
    </div>
  );
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: string | null; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fn().then((d) => { if (alive) { setData(d); setError(null); } }).catch((e) => { if (alive) setError(errMsg(e)); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [...deps, n]);
  return { data, error, loading, reload: () => setN((x) => x + 1) };
}
