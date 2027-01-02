import { useEffect, useRef, useState } from 'react';
import { adminApi, useAdmin } from './common';
import { errMsg } from '../lib/components';
import type { Action, Reply, Step } from '../../shared/assistant';

interface Msg { id: number; who: 'me' | 'bot'; text: string; reply?: Reply; undo?: Action['undo']; failed?: boolean }

const HELLO: Msg = {
  id: 0, who: 'bot', text: 'Hello! Tell me what you need, in plain words.',
  reply: { text: '', choices: ['Check my SKU codes', 'Sales today', 'Who owes me money?', 'What is low on stock?', 'What can you do?'].map((t) => ({ label: t, text: t })) },
};

/** Sends the steps in order. "$prev" is the id returned by the step before. */
async function runSteps(steps: Step[], prev = ''): Promise<string> {
  for (const s of steps) {
    const body = Object.fromEntries(Object.entries(s.body).map(([k, v]) => [k, v === '$prev' ? Number(prev) : v]));
    const r = await adminApi.request(s.method, s.path.replace('$prev', prev), body);
    if (r?.id !== undefined) prev = String(r.id);
  }
  return prev;
}

/** Chat window available on every dashboard page. Changes go through the same requests as the normal buttons. */
export function Assistant({ onChanged }: { onChanged: () => void }) {
  const { go } = useAdmin();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([HELLO]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const seq = useRef(1);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sent = useRef<string[]>([]);
  const back = useRef(0);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [msgs, busy, open]);
  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.ctrlKey && e.key.toLowerCase() === 'j') { e.preventDefault(); setOpen((o) => !o); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const add = (m: Omit<Msg, 'id'>) => setMsgs((l) => [...l, { ...m, id: seq.current++ }].slice(-60));
  const guard = async (f: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await f(); } catch (e) { add({ who: 'bot', text: errMsg(e), failed: true }); } finally { busyRef.current = false; setBusy(false); setTimeout(() => inputRef.current?.focus(), 0); }
  };
  const perform = async (a: Pick<Action, 'steps' | 'done' | 'undo'>) => {
    const id = await runSteps(a.steps);
    add({ who: 'bot', text: a.done, undo: a.undo && { ...a.undo, steps: a.undo.steps.map((s) => ({ ...s, path: s.path.replace('$prev', id) })) } });
    onChanged();
  };

  const last = msgs[msgs.length - 1];
  const send = (t: string, context?: unknown) => guard(async () => {
    const q = t.trim();
    if (!q) return;
    setText('');
    sent.current.push(q);
    back.current = 0;
    add({ who: 'me', text: q });
    const pending = last.reply?.actions;
    if (pending?.length && /^(?:yes|yeah|yep|ok|okay|sure|do it|go ahead|confirm|haan?|correct|right)(?:\s+please)?\W*$/i.test(q)) {
      if (pending.length === 1) { await perform(pending[0]); return; }
      add({ who: 'bot', text: 'Please choose one of the buttons.', reply: last.reply });
      return;
    }
    if (pending?.length && /^(?:no|nope|cancel|stop|don'?t|leave it|never ?mind)\W*$/i.test(q)) { add({ who: 'bot', text: 'Okay, nothing was changed.' }); return; }
    const r = await adminApi.post<Reply>('/api/admin/assistant', { text: q, context: context ?? last.reply?.context ?? null });
    if (r.run) await perform(r.run);
    else add({ who: 'bot', text: r.text, reply: r });
    if ((r.context as any)?.kind === 'opened' && r.go) go(r.go.page, r.go.arg);
  });

  if (!open) return <button className="asst-fab" onClick={() => setOpen(true)} title="Open the assistant (Ctrl+J)">Ask Jarvis</button>;
  return (
    <section className="asst" aria-label="Assistant">
      <div className="asst-h"><div className="grow"><b>Jarvis</b><div className="small">Your shop assistant. Works without internet.</div></div><button className="btn sm ghost" onClick={() => setOpen(false)} aria-label="Close assistant">✕</button></div>
      <div className="asst-b" role="log" aria-live="polite">
        {msgs.map((m) => {
          const live = m === last && !busy;
          const r = m.reply;
          return (
            <div key={m.id} className={`asst-m ${m.who} ${m.failed ? 'failed' : ''}`} data-testid={m.who === 'bot' ? 'assistant-reply' : undefined}>
              {m.text && <div className="asst-t">{m.text}</div>}
              {r?.table && (
                <div className="asst-table"><table className="t">
                  <thead><tr>{r.table.columns.map((c) => <th key={c.key} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
                  <tbody>{r.table.rows.map((row, i) => <tr key={i}>{r.table!.columns.map((c) => <td key={c.key} className={`${c.num ? 'num' : ''} ${c.key === 'note' ? 'note' : ''}`}>{row[c.key]}</td>)}</tr>)}</tbody>
                </table></div>
              )}
              {live && r?.actions && <div className="asst-btns">{r.actions.map((a) => <button key={a.label} className={`btn sm ${a.danger ? 'danger solid' : 'primary'}`} onClick={() => guard(() => perform(a))}>{a.label}</button>)}<button className="btn sm" onClick={() => add({ who: 'bot', text: 'Okay, nothing was changed.' })}>Cancel</button></div>}
              {live && r?.choices && <div className="asst-btns">{r.choices.map((c) => <button key={c.label} className="btn sm" onClick={() => send(c.text, c.context ?? undefined)}>{c.label}</button>)}</div>}
              {r?.go && (r.context as any)?.kind !== 'opened' && <div className="asst-btns"><button className="btn sm ghost" onClick={() => go(r.go!.page, r.go!.arg)}>{r.go.label} →</button></div>}
              {m.undo && live && <div className="asst-btns"><button className="btn sm" onClick={() => guard(() => perform(m.undo!))}>{m.undo.label}</button></div>}
            </div>
          );
        })}
        {busy && <div className="asst-m bot"><div className="asst-t muted">…</div></div>}
        <div ref={endRef} />
      </div>
      <form className="asst-f" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <input ref={inputRef} className="input" value={text} maxLength={500} placeholder="e.g. Add product Blue Pen price 10 stock 50" aria-label="Message to the assistant" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'ArrowUp' && sent.current.length) { e.preventDefault(); back.current = Math.min(back.current + 1, sent.current.length); setText(sent.current[sent.current.length - back.current]); } else if (e.key === 'Escape') setOpen(false); }} />
        <button className="btn primary" disabled={busy || !text.trim()}>Send</button>
      </form>
    </section>
  );
}
