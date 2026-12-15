import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import '../styles/base.css';
import { Brand, Field, Toasts } from '../lib/components';

// First-run screen of ShopPOS Terminal: find the shop server and pair this computer with it.
function Setup() {
  const t = window.shoppos?.terminal;
  const [found, setFound] = useState<{ url: string; shop: string }[] | null>(null);
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('Counter computer');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<string | null>(null);

  const scan = async () => {
    setFound(null);
    const r = (await t?.discover()) ?? [];
    setFound(r);
    if (r.length === 1 && !url) setUrl(r[0].url);
  };
  useEffect(() => { void scan(); }, []);

  const test = async () => {
    setErr('');
    const r = await t!.test(normal(url));
    if (r.ok) setChecked(r.shop ?? 'Shop server'); else { setChecked(null); setErr(r.error ?? 'Not reachable'); }
  };

  const pair = async () => {
    setBusy(true);
    setErr('');
    const r = await t!.pair(normal(url), code.trim(), name.trim());
    setBusy(false);
    if (r.ok) t!.openPos(); else setErr(r.error ?? 'Pairing failed');
  };

  if (!t) return <div className="auth-wrap"><div className="auth-card">This page only works inside ShopPOS Terminal.</div></div>;
  return (
    <div className="auth-wrap">
      <div className="auth-card wide">
        <Brand sub="Terminal setup" />
        <div><h2>Connect this computer to your shop</h2><p className="small muted">The server computer must be on, with ShopPOS Server running, on the same Wi-Fi or network as this computer.</p></div>
        {err && <div className="alert error">{err}</div>}
        <div className="col">
          <div className="row"><b>1. Choose the shop server</b><button className="btn sm ghost right" onClick={scan}>Search again</button></div>
          {found === null ? <div className="row muted"><div className="spinner" /> Searching the network…</div>
            : found.length === 0 ? <div className="alert warn">No server found automatically. Type its address below. You can see it in the owner dashboard → Settings → Network & about.</div>
            : found.map((f) => <label key={f.url} className="check"><input type="radio" checked={url === f.url} onChange={() => setUrl(f.url)} /> {f.shop} <span className="mono muted small">{f.url}</span></label>)}
          <Field label="Server address"><div className="row"><input className="input mono" placeholder="http://192.168.1.10:5080" value={url} onChange={(e) => { setUrl(e.target.value); setChecked(null); }} /><button className="btn" disabled={!url} onClick={test}>Test</button></div></Field>
          {checked && <div className="alert ok">Connected to {checked}.</div>}
        </div>
        <div className="col">
          <b>2. Pair this computer</b>
          <p className="small muted">In the owner dashboard, open Settings → Counters & devices → Connect a new computer. Type the 6-digit code shown there.</p>
          <div className="grid2">
            <Field label="Pairing code"><input className="input mono" style={{ fontSize: 22, letterSpacing: '0.2em' }} maxLength={6} inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
            <Field label="Name for this computer"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          </div>
        </div>
        <button className="btn primary lg" disabled={busy || !url || code.length !== 6 || !name.trim()} onClick={pair}>{busy ? 'Pairing…' : 'Pair and start billing'}</button>
      </div>
      <Toasts />
    </div>
  );
}

function normal(u: string): string {
  let s = u.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(s)) s = 'http://' + s;
  if (!/:\d+$/.test(s.replace(/^https?:\/\//, ''))) s += ':5080';
  return s;
}

createRoot(document.getElementById('root')!).render(<Setup />);
