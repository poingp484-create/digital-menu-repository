import { useEffect, useMemo, useState } from 'react';
import { adminApi, useAdmin } from './common';
import { Confirm, Field, Modal, MoneyInput, errMsg, toast, useAsync } from '../lib/components';
import { PrinterSetup } from '../lib/PrinterSetup';
import { downloadFile, fmtDateTime } from '../lib/api';
import { buildReceiptLines, receiptToText, type ReceiptData } from '../../shared/receipt';
import { qrSvg, upiPayUrl, validUpiId } from '../../shared/upi';
import { formatRate } from '../../shared/money';

const TABS: [string, string][] = [
  ['shop', 'Shop & GST'], ['billing', 'Billing'], ['receipt', 'Receipt'], ['printer', 'Printer (this computer)'], ['payments', 'Payment methods'], ['upi', 'UPI QR'],
  ['devices', 'Counters & devices'], ['backups', 'Backups'], ['security', 'Security'], ['network', 'Network & about'],
];

export function SettingsPage({ initialTab }: { initialTab?: string }) {
  const [tab, setTab] = useState(typeof initialTab === 'string' ? initialTab : 'shop');
  const s = useAsync(() => adminApi.get('/api/admin/settings'), []);
  return (
    <div className="page">
      <div className="page-h"><h1>Settings</h1></div>
      <div className="tabs" style={{ flexWrap: 'wrap' }}>{TABS.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {s.data && tab === 'shop' && <ShopTab v={s.data.shop} reload={s.reload} />}
      {s.data && tab === 'billing' && <BillingTab v={s.data.billing} gst={s.data.shop.gstRegistered} reload={s.reload} />}
      {s.data && tab === 'receipt' && <ReceiptTab v={s.data.receipt} shop={s.data.shop} reload={s.reload} />}
      {tab === 'printer' && <div style={{ maxWidth: 820 }}><PrinterSetup /></div>}
      {tab === 'payments' && <PaymentsTab />}
      {s.data && tab === 'upi' && <UpiTab v={s.data.upi} shopName={s.data.shop.name} reload={s.reload} />}
      {tab === 'devices' && <DevicesTab />}
      {s.data && tab === 'backups' && <BackupsTab v={s.data.backup} reload={s.reload} />}
      {s.data && tab === 'security' && <SecurityTab v={s.data.security} reload={s.reload} />}
      {tab === 'network' && <NetworkTab />}
    </div>
  );
}

async function saveSection(key: string, body: unknown, reload: () => void) {
  try { await adminApi.put(`/api/admin/settings/${key}`, body); toast('Saved', 'ok'); reload(); } catch (e) { toast(errMsg(e), 'error'); }
}

function ShopTab({ v, reload }: { v: any; reload: () => void }) {
  const [f, setF] = useState(v);
  const set = (k: any) => setF({ ...f, ...k });
  return (
    <div className="panel panel-b col" style={{ maxWidth: 820, gap: 14 }}>
      <div className="settings-grid">
        <Field label="Shop name"><input className="input" value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Phone"><input className="input" value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
        <Field label="Email"><input className="input" value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
        <Field label="State"><input className="input" value={f.state} onChange={(e) => set({ state: e.target.value })} /></Field>
      </div>
      <Field label="Address (each line prints on a separate line)"><textarea className="textarea" value={f.address} onChange={(e) => set({ address: e.target.value })} /></Field>
      <label className="check"><input type="checkbox" checked={f.gstRegistered} onChange={(e) => set({ gstRegistered: e.target.checked })} /> GST registered (print tax invoices with GSTIN, CGST/SGST/IGST)</label>
      {f.gstRegistered && <Field label="GSTIN"><input className="input mono" maxLength={15} value={f.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} style={{ maxWidth: 260 }} /></Field>}
      {!f.gstRegistered && <p className="small muted">When not GST registered, bills are printed as plain receipts and no GST is calculated.</p>}
      <div><button className="btn primary" onClick={() => saveSection('shop', f, reload)}>Save</button></div>
    </div>
  );
}

const RATES = [0, 25, 100, 150, 300, 500, 1200, 1800, 2800];

function BillingTab({ v, gst, reload }: { v: any; gst: boolean; reload: () => void }) {
  const [f, setF] = useState(v);
  const set = (k: any) => setF({ ...f, ...k });
  return (
    <div className="panel panel-b col" style={{ maxWidth: 820, gap: 14 }}>
      <div className="settings-grid">
        <Field label="Bill number prefix" hint="Bills are numbered PREFIX/26-27/00001 and restart each financial year"><input className="input mono" value={f.billPrefix} onChange={(e) => set({ billPrefix: e.target.value.toUpperCase() })} /></Field>
        <Field label="Maximum discount a cashier may give" hint="Percent of the bill; owner and administrators are not limited"><input className="input" type="number" min={0} max={100} value={f.maxCashierDiscountPct} onChange={(e) => set({ maxCashierDiscountPct: Number(e.target.value) })} /></Field>
        <Field label="Name printed for quick bills"><input className="input" value={f.quickItemName} onChange={(e) => set({ quickItemName: e.target.value })} /></Field>
        {gst && <Field label="GST rate included in quick bills" hint="Quick-bill amounts are treated as GST-inclusive"><select className="select" value={f.quickTaxRateBp} onChange={(e) => set({ quickTaxRateBp: Number(e.target.value) })}>{RATES.map((r) => <option key={r} value={r}>{r ? formatRate(r) : 'No GST'}</option>)}</select></Field>}
        {gst && <Field label="HSN/SAC for quick bills (optional)"><input className="input mono" value={f.quickHsn} onChange={(e) => set({ quickHsn: e.target.value })} /></Field>}
      </div>
      <label className="check"><input type="checkbox" checked={f.roundToRupee} onChange={(e) => set({ roundToRupee: e.target.checked })} /> Round itemised bills to the nearest rupee (round-off shown on receipt)</label>
      <div><button className="btn primary" onClick={() => saveSection('billing', f, reload)}>Save</button></div>
    </div>
  );
}

function ReceiptTab({ v, shop, reload }: { v: any; shop: any; reload: () => void }) {
  const [f, setF] = useState(v);
  const [width, setWidth] = useState<58 | 80>(58);
  const preview = useMemo(() => {
    const sample: ReceiptData = {
      shop: { name: shop.name, address: shop.address, phone: shop.phone, gstin: shop.gstRegistered ? shop.gstin : '', header: f.header, footer: f.footer },
      invoiceType: shop.gstRegistered ? 'tax_invoice' : 'receipt', billNo: 'INV/26-27/00001', createdAt: new Date().toISOString(), employeeCode: 'E001', employeeName: 'Ravi', register: 'Counter 1',
      mode: 'quick', items: [{ name: 'Sale', qtyMilli: 1000, unitPrice: 155000, discount: 0, taxRateBp: 0, total: 155000 }], subtotal: 155000, discountTotal: 0, taxableTotal: 155000,
      cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 155000, payments: [{ name: 'Cash', amount: 155000, tendered: 160000, change: 5000 }], amountReceived: 160000, change: 5000,
    };
    return receiptToText(buildReceiptLines(sample, width), width);
  }, [f, shop, width]);
  return (
    <div className="two" style={{ maxWidth: 1100 }}>
      <div className="panel panel-b col" style={{ gap: 14 }}>
        <p className="small muted">The shop name, address, phone and GSTIN come from Shop & GST.</p>
        <Field label="Extra header line (optional)" hint="e.g. Wholesale & Retail"><input className="input" value={f.header} onChange={(e) => setF({ ...f, header: e.target.value })} /></Field>
        <Field label="Footer message"><textarea className="textarea" value={f.footer} onChange={(e) => setF({ ...f, footer: e.target.value })} /></Field>
        <div><button className="btn primary" onClick={() => saveSection('receipt', f, reload)}>Save</button></div>
      </div>
      <div className="panel">
        <div className="panel-h"><h3>Preview</h3><div className="seg right">{[58, 80].map((w) => <button key={w} className={width === w ? 'on' : ''} onClick={() => setWidth(w as 58 | 80)}>{w} mm</button>)}</div></div>
        <pre className="panel-b mono" style={{ margin: 0, fontSize: 12, lineHeight: 1.35, background: '#fcfcfa', overflow: 'auto' }}>{preview}</pre>
      </div>
    </div>
  );
}

function UpiTab({ v, shopName, reload }: { v: any; shopName: string; reload: () => void }) {
  const { user } = useAdmin();
  const [f, setF] = useState(v);
  const owner = user.role === 'owner';
  const ok = validUpiId(f.upiId);
  const sample = ok ? upiPayUrl({ upiId: f.upiId, payeeName: f.payeeName || shopName, amount: 100 }) : null;
  return (
    <div className="two" style={{ maxWidth: 1100 }}>
      <div className="panel panel-b col" style={{ gap: 14 }}>
        <p className="small muted">Customers scan a QR code that already contains the bill amount. It works with Google Pay, PhonePe, Paytm, BHIM and bank apps. Find your UPI ID in your UPI app under your profile (for example <span className="mono">myshop@okhdfcbank</span>).</p>
        {!owner && <div className="alert info">Only the owner can change the UPI ID, because it decides which bank account customers pay into.</div>}
        <Field label="Shop UPI ID"><input className="input mono" value={f.upiId} disabled={!owner} placeholder="myshop@okhdfcbank" onChange={(e) => setF({ ...f, upiId: e.target.value.trim() })} /></Field>
        <Field label="Name shown to customers" hint={`Leave empty to use "${shopName}". Use the name on the bank account if your UPI app shows a warning.`}><input className="input" value={f.payeeName} disabled={!owner} onChange={(e) => setF({ ...f, payeeName: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={f.qrOnScreen} disabled={!owner} onChange={(e) => setF({ ...f, qrOnScreen: e.target.checked })} /> Show the QR code on the billing screen when UPI is selected</label>
        <label className="check"><input type="checkbox" checked={f.qrOnBill} disabled={!owner} onChange={(e) => setF({ ...f, qrOnBill: e.target.checked })} /> Allow "Print bill with UPI QR" before the customer pays</label>
        <label className="check"><input type="checkbox" checked={f.printReceiptAfterQrBill} disabled={!owner} onChange={(e) => setF({ ...f, printReceiptAfterQrBill: e.target.checked })} /> After payment, also print the paid receipt (turn on if customers need the bill number on paper, e.g. for a GST tax invoice)</label>
        <div className="alert warn">ShopPOS cannot see whether a UPI payment arrived; that needs a paid bank service. Cashiers must check the shop's UPI app or soundbox before pressing Complete.</div>
        {owner && <div><button className="btn primary" disabled={!!f.upiId && !ok} onClick={() => saveSection('upi', f, reload)}>Save</button></div>}
        {f.upiId && !ok && <span className="small" style={{ color: 'var(--red)' }}>This does not look like a UPI ID. It should look like name@bank.</span>}
      </div>
      <div className="panel">
        <div className="panel-h"><h3>Test with ₹1</h3></div>
        <div className="panel-b col" style={{ gap: 10, alignItems: 'center' }}>
          {sample ? <>
            <div dangerouslySetInnerHTML={{ __html: qrSvg(sample, 220) }} />
            <p className="small muted" style={{ textAlign: 'center' }}>Before saving, scan this with your own phone. Your UPI app should show <b>₹1.00</b> to <b>{f.payeeName || shopName}</b>. You don't have to complete the payment.</p>
          </> : <p className="small muted">Enter the UPI ID to see a test QR code.</p>}
        </div>
      </div>
    </div>
  );
}

function PaymentsTab() {
  const list = useAsync(() => adminApi.get('/api/admin/payment-methods'), []);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('other');
  return (
    <div className="panel" style={{ maxWidth: 820 }}>
      <table className="t">
        <thead><tr><th>Method</th><th>Type</th><th>Status</th><th /></tr></thead>
        <tbody>{(list.data ?? []).map((m: any) => (
          <tr key={m.id}><td>{m.name}</td><td>{m.kind === 'cash' ? 'Cash (counts in drawer)' : m.kind.toUpperCase()}</td><td>{m.active ? <span className="badge green">Active</span> : <span className="badge grey">Hidden</span>}</td>
            <td>{m.code !== 'cash' && <button className="btn sm ghost" onClick={async () => { try { await adminApi.put(`/api/admin/payment-methods/${m.id}`, { name: m.name, active: !m.active }); list.reload(); } catch (e) { toast(errMsg(e), 'error'); } }}>{m.active ? 'Hide' : 'Show'}</button>}</td></tr>
        ))}</tbody>
      </table>
      <div className="panel-b row" style={{ borderTop: '1px solid var(--line)' }}>
        <input className="input" placeholder="New method, e.g. Credit / Paytm wallet / Cheque" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="select" style={{ width: 160 }} value={kind} onChange={(e) => setKind(e.target.value)}><option value="other">Other</option><option value="upi">UPI</option><option value="card">Card</option></select>
        <button className="btn primary" disabled={!name.trim()} onClick={async () => { try { await adminApi.post('/api/admin/payment-methods', { name, kind }); setName(''); list.reload(); } catch (e) { toast(errMsg(e), 'error'); } }}>Add</button>
      </div>
    </div>
  );
}

function DevicesTab() {
  const regs = useAsync(() => adminApi.get('/api/admin/registers'), []);
  const devs = useAsync(() => adminApi.get('/api/admin/devices'), []);
  const info = useAsync(() => adminApi.get('/api/admin/server-info'), []);
  const [newReg, setNewReg] = useState('');
  const [pair, setPair] = useState<any>(null);
  const [pairReg, setPairReg] = useState('');
  const [revoke, setRevoke] = useState<any>(null);
  const [rename, setRename] = useState<any>(null);
  useEffect(() => { if (!pairReg && regs.data?.[0]) setPairReg(String(regs.data[0].id)); }, [regs.data]);
  return (
    <div className="col" style={{ gap: 18, maxWidth: 980 }}>
      <div className="panel">
        <div className="panel-h"><h3>Counters</h3><span className="small muted">Each counter has its own cash drawer.</span></div>
        <table className="t">
          <tbody>{(regs.data ?? []).map((r: any) => (
            <tr key={r.id}><td>{r.name}</td><td>{r.openSession ? <span className="badge green">Drawer open</span> : <span className="badge grey">Drawer closed</span>}</td><td>{r.active ? '' : <span className="badge grey">Disabled</span>}</td>
              <td className="num"><button className="btn sm ghost" onClick={() => setRename({ ...r })}>Rename</button>
                <button className="btn sm ghost" onClick={async () => { try { await adminApi.put(`/api/admin/registers/${r.id}`, { name: r.name, active: !r.active }); regs.reload(); } catch (e) { toast(errMsg(e), 'error'); } }}>{r.active ? 'Disable' : 'Enable'}</button></td></tr>
          ))}</tbody>
        </table>
        <div className="panel-b row" style={{ borderTop: '1px solid var(--line)' }}>
          <input className="input" placeholder="New counter name, e.g. Counter 2" value={newReg} onChange={(e) => setNewReg(e.target.value)} style={{ maxWidth: 320 }} />
          <button className="btn" disabled={!newReg.trim()} onClick={async () => { try { await adminApi.post('/api/admin/registers', { name: newReg }); setNewReg(''); regs.reload(); } catch (e) { toast(errMsg(e), 'error'); } }}>Add counter</button>
        </div>
      </div>

      <div className="panel">
        <div className="panel-h"><h3>Billing computers</h3><span className="spacer" />
          <select className="select" style={{ width: 180 }} value={pairReg} onChange={(e) => setPairReg(e.target.value)} aria-label="Counter for new device">{(regs.data ?? []).filter((r: any) => r.active).map((r: any) => <option key={r.id} value={r.id}>for {r.name}</option>)}</select>
          <button className="btn primary" onClick={async () => { try { setPair(await adminApi.post('/api/admin/devices/pairing-code', { registerId: Number(pairReg) })); } catch (e) { toast(errMsg(e), 'error'); } }}>Connect a new computer</button>
        </div>
        <table className="t">
          <thead><tr><th>Computer</th><th>Counter</th><th>Last seen</th><th>Address</th><th /></tr></thead>
          <tbody>{(devs.data ?? []).map((d: any) => (
            <tr key={d.id} style={{ opacity: d.revoked ? 0.45 : 1 }}>
              <td>{d.name}{d.is_local ? <span className="badge" style={{ marginLeft: 6 }}>Server</span> : null}{d.revoked ? <span className="badge grey" style={{ marginLeft: 6 }}>Removed</span> : null}</td>
              <td>{d.revoked ? '—' : (
                <select className="select" style={{ width: 160, height: 30 }} value={d.register_id ?? ''} onChange={async (e) => { await adminApi.put(`/api/admin/devices/${d.id}`, { name: d.name, registerId: e.target.value ? Number(e.target.value) : null }); devs.reload(); }}>
                  <option value="">No counter</option>{(regs.data ?? []).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              )}</td>
              <td>{fmtDateTime(d.last_seen_at)}</td>
              <td className="mono small">{d.last_ip}</td>
              <td>{!d.is_local && !d.revoked && <button className="btn sm danger" onClick={() => setRevoke(d)}>Remove</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>

      {pair && (
        <Modal title="Connect a billing computer" size="narrow" onClose={() => { setPair(null); devs.reload(); }} footer={<button className="btn primary" onClick={() => { setPair(null); devs.reload(); }}>Done</button>}>
          <p>On the other computer, install and open <b>ShopPOS Terminal</b>. It searches the network automatically. If it does not find the shop, enter this server address:</p>
          <div className="mono" style={{ fontSize: 15 }}>{(info.data?.addresses ?? []).map((a: string) => `http://${a}:${info.data.port}`).join('  or  ') || 'unknown'}</div>
          <p>Then enter this one-time pairing code:</p>
          <div className="code-big" data-testid="pairing-code">{pair.code}</div>
          <p className="small muted">The code works once and expires at {fmtDateTime(pair.expiresAt)}.</p>
        </Modal>
      )}
      {rename && (
        <Modal title="Rename counter" size="narrow" onClose={() => setRename(null)} footer={<>
          <button className="btn" onClick={() => setRename(null)}>Cancel</button>
          <button className="btn primary" disabled={!rename.name.trim()} onClick={async () => { try { await adminApi.put(`/api/admin/registers/${rename.id}`, { name: rename.name, active: rename.active }); setRename(null); regs.reload(); } catch (e) { toast(errMsg(e), 'error'); } }}>Save</button>
        </>}>
          <Field label="Counter name"><input className="input" autoFocus value={rename.name} onChange={(e) => setRename({ ...rename, name: e.target.value })} /></Field>
        </Modal>
      )}
      {revoke && <Confirm title="Remove this computer?" danger confirmLabel="Remove" text={<>“{revoke.name}” will be logged out immediately and cannot bill until it is paired again.</>} onClose={() => setRevoke(null)} onConfirm={async () => { await adminApi.post(`/api/admin/devices/${revoke.id}/revoke`); devs.reload(); }} />}
    </div>
  );
}

function BackupsTab({ v, reload }: { v: any; reload: () => void }) {
  const { user } = useAdmin();
  const list = useAsync(() => adminApi.get('/api/admin/backups'), []);
  const [f, setF] = useState(v);
  const [restore, setRestore] = useState<any>(null);
  const [upload, setUpload] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const owner = user.role === 'owner';
  const doRestore = async (fn: () => Promise<any>) => {
    const r = await fn();
    toast(`Restored. A safety copy of the previous data was saved as ${r.safetyBackup}.`, 'ok', undefined, 12000);
    list.reload();
  };
  return (
    <div className="col" style={{ gap: 18, maxWidth: 980 }}>
      <div className="panel panel-b col" style={{ gap: 12 }}>
        <div className="row"><h3>Backups</h3><span className="spacer" />
          <button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); try { const b = await adminApi.post('/api/admin/backups'); toast(`Backup created: ${b.name}`, 'ok'); list.reload(); } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); } }}>Back up now</button>
        </div>
        <p className="small muted">Backups are saved on this computer in <span className="mono">{list.data?.dir}</span>. Also download one regularly to a USB drive or another computer: a backup on the same disk does not protect against a disk failure or theft.</p>
        {owner && (
          <div className="row">
            <Field label="Automatic backup every (hours)"><input className="input" type="number" min={1} max={168} value={f.autoBackupHours} onChange={(e) => setF({ ...f, autoBackupHours: Number(e.target.value) })} style={{ width: 120 }} /></Field>
            <Field label="Keep automatic backups"><input className="input" type="number" min={3} max={365} value={f.keep} onChange={(e) => setF({ ...f, keep: Number(e.target.value) })} style={{ width: 120 }} /></Field>
            <button className="btn" style={{ alignSelf: 'flex-end' }} onClick={() => saveSection('backup', f, reload)}>Save</button>
          </div>
        )}
      </div>
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>Backup</th><th>Type</th><th>Created</th><th className="num">Size</th><th /></tr></thead>
          <tbody>{(list.data?.backups ?? []).map((b: any) => (
            <tr key={b.name}>
              <td className="mono small">{b.name}</td>
              <td>{{ auto: 'Automatic', startup: 'At startup', manual: 'Manual', 'pre-restore': 'Before restore', 'pre-migration': 'Before upgrade' }[b.reason as string] ?? b.reason}</td>
              <td>{fmtDateTime(b.createdAt)}</td>
              <td className="num">{(b.size / 1024 / 1024).toFixed(2)} MB</td>
              <td><div className="row" style={{ justifyContent: 'flex-end' }}>
                <button className="btn sm" onClick={() => downloadFile(adminApi, `/api/admin/backups/${b.name}/download`, b.name).catch((e) => toast(errMsg(e), 'error'))}>Download</button>
                {owner && <button className="btn sm danger" onClick={() => setRestore(b)}>Restore…</button>}
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {owner && (
        <div className="panel panel-b col">
          <h3>Restore from a file</h3>
          <p className="small muted">Use this to move to a new computer or recover from a backup kept on a USB drive.</p>
          <div className="row"><input type="file" accept=".db" onChange={(e) => setUpload(e.target.files?.[0] ?? null)} /><button className="btn danger" disabled={!upload} onClick={() => setRestore({ upload })}>Restore this file…</button></div>
        </div>
      )}
      {restore && (
        <Confirm title="Restore backup?" danger confirmLabel="Restore now" onClose={() => setRestore(null)}
          text={<><p>The shop's current data will be replaced by {restore.upload ? <b>{restore.upload.name}</b> : <>the backup from <b>{fmtDateTime(restore.createdAt)}</b></>}. Bills made after that backup will disappear from the system.</p><p className="small muted" style={{ marginTop: 8 }}>A safety copy of the current data is saved first, so you can undo this. All terminals should stop billing while you restore.</p></>}
          onConfirm={() => doRestore(() => (restore.upload ? adminApi.request('POST', '/api/admin/backups/upload-restore', restore.upload) : adminApi.post(`/api/admin/backups/${restore.name}/restore`)))} />
      )}
    </div>
  );
}

function RecoveryKeyPanel() {
  const [pw, setPw] = useState('');
  const [key, setKey] = useState('');
  return (
    <div className="panel panel-b col" style={{ gap: 14 }}>
      <h3>Owner recovery key</h3>
      <p className="small muted">The recovery key resets the owner password if it is forgotten (on the server computer only). Create a new one if the old key was lost or seen by someone else — the old key stops working immediately.</p>
      {key ? (
        <>
          <div className="mono" style={{ fontSize: 22, padding: '14px 16px', border: '1px dashed var(--line)', borderRadius: 10, textAlign: 'center', userSelect: 'all' }}>{key}</div>
          <p className="small">Write this down now and keep it somewhere safe. It will not be shown again.</p>
          <div><button className="btn" onClick={() => setKey('')}>I have written it down</button></div>
        </>
      ) : (
        <div className="row">
          <Field label="Your password" className="grow"><input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <button className="btn" style={{ alignSelf: 'flex-end' }} disabled={!pw} onClick={async () => {
            try { setKey((await adminApi.post('/api/admin/recovery-key', { password: pw })).recoveryKey); setPw(''); } catch (e) { toast(errMsg(e), 'error'); }
          }}>Create new recovery key</button>
        </div>
      )}
    </div>
  );
}

function SecurityTab({ v, reload }: { v: any; reload: () => void }) {
  const { user } = useAdmin();
  const [f, setF] = useState(v);
  const [pw, setPw] = useState({ current: '', next: '', next2: '' });
  const owner = user.role === 'owner';
  return (
    <div className="col" style={{ gap: 18, maxWidth: 820 }}>
      <div className="panel panel-b col" style={{ gap: 14 }}>
        <h3>Sessions and alerts</h3>
        {!owner && <p className="small muted">Only the owner can change these.</p>}
        <div className="settings-grid">
          <Field label="Lock billing screen after inactivity (minutes, PIN resumes)"><input className="input" type="number" disabled={!owner} value={f.posIdleMinutes} onChange={(e) => setF({ ...f, posIdleMinutes: Number(e.target.value) })} /></Field>
          <Field label="Sign out of dashboard after inactivity (minutes)"><input className="input" type="number" disabled={!owner} value={f.adminIdleMinutes} onChange={(e) => setF({ ...f, adminIdleMinutes: Number(e.target.value) })} /></Field>
          <Field label="Login expires after (hours, even when in use)"><input className="input" type="number" disabled={!owner} value={f.sessionMaxHours} onChange={(e) => setF({ ...f, sessionMaxHours: Number(e.target.value) })} /></Field>
          <Field label="Raise an alert when cash differs by at least"><MoneyInput value={f.discrepancyAlertPaise} onChange={(x) => setF({ ...f, discrepancyAlertPaise: x ?? 0 })} disabled={!owner} /></Field>
        </div>
        {owner && <div><button className="btn primary" onClick={() => saveSection('security', f, reload)}>Save</button></div>}
      </div>
      <div className="panel panel-b col" style={{ gap: 14 }}>
        <h3>Change my password</h3>
        <div className="grid3">
          <Field label="Current password"><input className="input" type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New password"><input className="input" type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" /></Field>
          <Field label="Repeat new password"><input className="input" type="password" value={pw.next2} onChange={(e) => setPw({ ...pw, next2: e.target.value })} autoComplete="new-password" /></Field>
        </div>
        <div><button className="btn" disabled={!pw.current || !pw.next} onClick={async () => {
          if (pw.next !== pw.next2) { toast('The new passwords do not match', 'error'); return; }
          try { await adminApi.post('/api/auth/change-password', { current: pw.current, next: pw.next }); setPw({ current: '', next: '', next2: '' }); toast('Password changed', 'ok'); } catch (e) { toast(errMsg(e), 'error'); }
        }}>Change password</button></div>
      </div>
      {owner && <RecoveryKeyPanel />}
    </div>
  );
}

function NetworkTab() {
  const info = useAsync(() => adminApi.get('/api/admin/server-info'), []);
  const d = info.data;
  return (
    <div className="col" style={{ gap: 18, maxWidth: 820 }}>
      {d && (
        <div className="panel panel-b kv">
          <div><span>Server addresses on the shop network</span><span className="mono">{d.addresses.map((a: string) => `http://${a}:${d.port}`).join(', ') || 'Not connected to a network'}</span></div>
          <div><span>Data folder</span><span className="mono small">{d.dataDir}</span></div>
          <div><span>Database file</span><span className="mono small">{d.dbFile}</span></div>
          <div><span>Last backup</span><span>{d.lastBackup ? fmtDateTime(d.lastBackup.createdAt) : 'None yet'}</span></div>
          <div><span>Version</span><span>ShopPOS {d.version} · database schema v{d.schemaVersion}</span></div>
          <div><span>Running for</span><span>{Math.floor(d.uptimeSeconds / 3600)} h {Math.floor((d.uptimeSeconds % 3600) / 60)} min</span></div>
          {window.shoppos?.server && <div><span>Open data folder</span><button className="btn sm" onClick={() => window.shoppos!.server!.openDataFolder()}>Open</button></div>}
        </div>
      )}
      <div className="alert warn">
        <b>If the server computer is switched off or ShopPOS Server is closed, no counter can bill.</b> Terminals show "Shop server not reachable" and reconnect automatically when it is back. No bill is lost: a bill is either fully saved on the server or not saved at all. Keep the server computer on during business hours, ideally on a UPS (battery backup).
      </div>
      <div className="alert info">
        ShopPOS works only on your shop's local network. It is not reachable from the internet, and no remote access has been set up. To check the dashboard from home you would need to set up a secure VPN (for example, WireGuard or Tailscale). Ask a technician to do this; never expose port {d?.port ?? 5080} directly to the internet.
      </div>
    </div>
  );
}
