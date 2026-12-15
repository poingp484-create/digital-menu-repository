import { useState } from 'react';
import { ExportButtons, RangePicker, adminApi, rangeQuery, useRange } from './common';
import { Field, Modal, MoneyInput, errMsg, toast, useAsync } from '../lib/components';
import { formatINR } from '../../shared/money';
import { fmtDate, todayStr } from '../lib/api';

export function Expenses() {
  const [range, setRange] = useRange('month');
  const list = useAsync(() => adminApi.get(`/api/admin/expenses?${rangeQuery(range)}`), [range.from, range.to]);
  const cats = useAsync(() => adminApi.get('/api/admin/expense-categories'), []);
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<any>(null);
  const [catMgr, setCatMgr] = useState(false);
  const active = (list.data ?? []).filter((e: any) => !e.voided);
  const total = active.reduce((a: number, e: any) => a + e.amount, 0);
  const byCat = Object.entries(active.reduce((m: Record<string, number>, e: any) => ({ ...m, [e.category]: (m[e.category] ?? 0) + e.amount }), {})).sort((a, b) => (b[1] as number) - (a[1] as number));
  return (
    <div className="page">
      <div className="page-h">
        <h1>Expenses</h1>
        <ExportButtons type="expenses" range={range} />
        <button className="btn" onClick={() => setCatMgr(true)}>Categories</button>
        <button className="btn primary" onClick={() => setAdding(true)}>Add expense</button>
      </div>
      <div className="filters"><RangePicker value={range} onChange={setRange} /><span className="right">Total <b>{formatINR(total)}</b></span></div>
      {byCat.length > 0 && (
        <div className="row wrap">{byCat.map(([c, v]) => <span key={c} className="badge grey" style={{ height: 26, fontSize: 12.5 }}>{c}: {formatINR(v as number)}</span>)}</div>
      )}
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Paid by</th><th>Responsible</th><th>Recorded by</th><th className="num">Amount</th><th>Receipt</th><th /></tr></thead>
          <tbody>
            {(list.data ?? []).map((e: any) => (
              <tr key={e.id} style={{ opacity: e.voided ? 0.55 : 1 }}>
                <td>{fmtDate(e.expense_date)}</td>
                <td>{e.category}</td>
                <td>{e.description}{e.voided ? <div className="small" style={{ color: 'var(--red)' }}>Voided by {e.voided_by_name}: {e.void_reason}</div> : null}</td>
                <td>{e.method_code}{e.register_name ? <div className="small muted">from {e.register_name} drawer</div> : null}</td>
                <td>{e.responsible}</td>
                <td>{e.recorded_by_name}</td>
                <td className="num" style={{ textDecoration: e.voided ? 'line-through' : undefined }}>{formatINR(e.amount)}</td>
                <td>{e.receipt_file ? <button className="btn sm ghost" onClick={() => openReceipt(e.id)}>View</button> : <span className="faint">—</span>}</td>
                <td>{!e.voided && <button className="btn sm ghost danger" onClick={() => setVoiding(e)}>Void</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data?.length === 0 && <div className="empty">No expenses recorded in this period.</div>}
      </div>
      {adding && <AddExpense cats={(cats.data ?? []).filter((c: any) => c.active)} onClose={() => setAdding(false)} onDone={() => { setAdding(false); list.reload(); }} />}
      {voiding && <VoidExpense e={voiding} onClose={() => setVoiding(null)} onDone={() => { setVoiding(null); list.reload(); }} />}
      {catMgr && <CategoryManager cats={cats.data ?? []} onClose={() => setCatMgr(false)} reload={cats.reload} />}
    </div>
  );
}

async function openReceipt(id: number) {
  try {
    const blob = await adminApi.request<Blob>('GET', `/api/admin/expenses/${id}/receipt`, undefined, { raw: true });
    window.open(URL.createObjectURL(blob), '_blank');
  } catch (e) { toast(errMsg(e), 'error'); }
}

function AddExpense({ cats, onClose, onDone }: { cats: any[]; onClose: () => void; onDone: () => void }) {
  const methods = useAsync(() => adminApi.get('/api/admin/payment-methods'), []);
  const regs = useAsync(() => adminApi.get('/api/admin/registers'), []);
  const [f, setF] = useState({ amount: null as number | null, categoryId: '', description: '', method: 'cash', date: todayStr(), responsible: '', fromDrawer: '' });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: Partial<typeof f>) => setF({ ...f, ...k });
  const kind = (methods.data ?? []).find((m: any) => m.code === f.method)?.kind;
  const openRegs = (regs.data ?? []).filter((r: any) => r.openSession);
  const save = async () => {
    setBusy(true);
    try {
      let receipt;
      if (file) {
        if (file.size > 8 * 1024 * 1024) throw new Error('Receipt file must be under 8 MB');
        const buf = new Uint8Array(await file.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        receipt = { filename: file.name, dataBase64: btoa(bin) };
      }
      await adminApi.post('/api/admin/expenses', { ...f, categoryId: Number(f.categoryId), fromDrawerRegisterId: kind === 'cash' && f.fromDrawer ? Number(f.fromDrawer) : undefined, receipt });
      toast('Expense recorded', 'ok');
      onDone();
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add expense" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !f.amount || !f.categoryId || !f.description.trim()} onClick={save}>Save expense</button>
    </>}>
      <div className="grid2">
        <Field label="Amount"><MoneyInput value={f.amount} onChange={(v) => set({ amount: v })} autoFocus /></Field>
        <Field label="Date"><input type="date" className="input" value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        <Field label="Category"><select className="select" value={f.categoryId} onChange={(e) => set({ categoryId: e.target.value })}><option value="">Choose…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Paid by"><select className="select" value={f.method} onChange={(e) => set({ method: e.target.value })}>{(methods.data ?? []).filter((m: any) => m.active).map((m: any) => <option key={m.code} value={m.code}>{m.name}</option>)}</select></Field>
      </div>
      <Field label="Description"><input className="input" value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
      <Field label="Responsible person"><input className="input" value={f.responsible} onChange={(e) => set({ responsible: e.target.value })} placeholder="Who paid / approved it" /></Field>
      {kind === 'cash' && (
        <Field label="Was the cash taken from a counter drawer?" hint="If yes, it is deducted from that drawer's expected cash.">
          <select className="select" value={f.fromDrawer} onChange={(e) => set({ fromDrawer: e.target.value })}>
            <option value="">No, paid from elsewhere</option>
            {openRegs.map((r: any) => <option key={r.id} value={r.id}>Yes, from {r.name}</option>)}
          </select>
        </Field>
      )}
      <Field label="Receipt / bill photo (optional)"><input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
    </Modal>
  );
}

function VoidExpense({ e, onClose, onDone }: { e: any; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  return (
    <Modal title="Void expense" size="narrow" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn danger solid" disabled={reason.trim().length < 3} onClick={async () => {
        try { await adminApi.post(`/api/admin/expenses/${e.id}/void`, { reason }); toast('Expense voided', 'ok'); onDone(); } catch (x) { toast(errMsg(x), 'error'); }
      }}>Void</button>
    </>}>
      <p>{e.description} · <b>{formatINR(e.amount)}</b>. The record is kept and marked void, never deleted.</p>
      <Field label="Reason"><input className="input" value={reason} onChange={(x) => setReason(x.target.value)} autoFocus /></Field>
    </Modal>
  );
}

function CategoryManager({ cats, onClose, reload }: { cats: any[]; onClose: () => void; reload: () => void }) {
  const [name, setName] = useState('');
  return (
    <Modal title="Expense categories" size="narrow" onClose={onClose}>
      <div className="row"><input className="input" placeholder="New category" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn primary" disabled={!name.trim()} onClick={async () => {
        try { await adminApi.post('/api/admin/expense-categories', { name }); setName(''); reload(); } catch (e) { toast(errMsg(e), 'error'); }
      }}>Add</button></div>
      {cats.map((c) => (
        <div key={c.id} className="row"><span className="grow" style={{ opacity: c.active ? 1 : 0.5 }}>{c.name}</span>
          <button className="btn sm ghost" onClick={async () => { await adminApi.put(`/api/admin/expense-categories/${c.id}`, { name: c.name, active: !c.active }); reload(); }}>{c.active ? 'Hide' : 'Show'}</button>
        </div>
      ))}
    </Modal>
  );
}
