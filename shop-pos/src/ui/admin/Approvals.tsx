import { useState } from 'react';
import { adminApi, useAdmin } from './common';
import { Modal, errMsg, toast, useAsync } from '../lib/components';
import { formatINR } from '../../shared/money';
import { fmtDateTime } from '../lib/api';

export function Approvals() {
  const { refreshBadges } = useAdmin();
  const [status, setStatus] = useState('pending');
  const list = useAsync(() => adminApi.get(`/api/admin/refunds?status=${status}`), [status]);
  const [deciding, setDeciding] = useState<{ r: any; approve: boolean } | null>(null);
  const [note, setNote] = useState('');
  return (
    <div className="page">
      <div className="page-h">
        <h1>Approvals</h1>
        <div className="seg">
          {[['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['', 'All']].map(([k, l]) => <button key={k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>)}
        </div>
      </div>
      <p className="muted">Refunds and cancellations requested at the counters wait here. Nothing changes in the cash or sales figures until you approve.</p>
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>Requested</th><th>Bill</th><th>Type</th><th className="num">Amount</th><th>Pay back by</th><th>Reason</th><th>Requested by</th><th>Status</th><th /></tr></thead>
          <tbody>
            {(list.data ?? []).map((r: any) => (
              <tr key={r.id}>
                <td>{fmtDateTime(r.requested_at)}</td>
                <td><span className="mono">{r.bill_no}</span><div className="small muted">bill {formatINR(r.sale_total)}</div></td>
                <td>{r.type}</td>
                <td className="num">{formatINR(r.amount)}</td>
                <td>{r.method_code}{r.kind === 'cash' && r.register_name ? <div className="small muted">from {r.register_name}</div> : null}</td>
                <td style={{ maxWidth: 240 }}>{r.reason}</td>
                <td>{r.requested_by_name}</td>
                <td>
                  <span className={`badge ${r.status === 'approved' ? 'green' : r.status === 'rejected' ? 'grey' : 'amber'}`}>{r.status}</span>
                  {r.decided_by_name && <div className="small muted">{r.decided_by_name}{r.refund_no ? ` · ${r.refund_no}` : ''}</div>}
                </td>
                <td>{r.status === 'pending' && (
                  <div className="row">
                    <button className="btn sm primary" onClick={() => { setNote(''); setDeciding({ r, approve: true }); }}>Approve</button>
                    <button className="btn sm danger" onClick={() => { setNote(''); setDeciding({ r, approve: false }); }}>Reject</button>
                  </div>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data?.length === 0 && <div className="empty">{status === 'pending' ? 'Nothing waiting for approval.' : 'No records.'}</div>}
      </div>
      {deciding && (
        <Modal title={deciding.approve ? 'Approve request' : 'Reject request'} size="narrow" onClose={() => setDeciding(null)} footer={<>
          <button className="btn" onClick={() => setDeciding(null)}>Cancel</button>
          <button className={`btn ${deciding.approve ? 'primary' : 'danger solid'}`} onClick={async () => {
            try {
              await adminApi.post(`/api/admin/refunds/${deciding.r.id}/decide`, { approve: deciding.approve, note });
              toast(deciding.approve ? 'Approved' : 'Rejected', 'ok');
              setDeciding(null);
              list.reload();
              refreshBadges();
            } catch (e) { toast(errMsg(e), 'error'); }
          }}>{deciding.approve ? `Approve ${formatINR(deciding.r.amount)}` : 'Reject'}</button>
        </>}>
          <p>{deciding.r.type === 'cancellation' ? 'Cancel' : 'Refund'} <b>{formatINR(deciding.r.amount)}</b> on bill <span className="mono">{deciding.r.bill_no}</span>, paid back by {deciding.r.method_code}.</p>
          {deciding.approve && deciding.r.kind === 'cash' && <div className="alert warn">This cash is taken from the {deciding.r.register_name ?? 'counter'} drawer, which must be open.</div>}
          <input className="input" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        </Modal>
      )}
    </div>
  );
}
