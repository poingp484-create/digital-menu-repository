import { useEffect, useState } from 'react';
import { usePos } from './context';
import { Itemized } from './Itemized';
import { Confirm, toast } from '../lib/components';
import { formatINR } from '../../shared/money';
import { MAX_BILLS, closeBill, newBill, nextBill, showBill, useOpenBills, type OpenBill } from './openBills';

const label = (b: OpenBill) => b.customer.name.trim() || b.pay.creditor?.name || `Bill ${b.no}`;

/** Itemised billing with one tab per customer: a bill can wait while the next customer is served. */
export function BillTabs({ lastSale }: { lastSale: any }) {
  const { boot } = usePos();
  const uid = boot.user.id;
  const { bills, active } = useOpenBills(uid);
  const [closing, setClosing] = useState<OpenBill | null>(null);
  const current = bills.find((b) => b.id === active) ?? bills[0];
  const add = () => { if (!newBill(uid)) toast(`${MAX_BILLS} bills are open already. Complete or close one first.`, 'error'); };
  const close = (b: OpenBill) => {
    if (b.saving.current) return;
    if (b.lines.length) setClosing(b); else closeBill(uid, b.id);
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (document.querySelector('.overlay')) return;
      if (e.key === 'F6') { e.preventDefault(); add(); }
      else if (e.key === 'F7') { e.preventDefault(); nextBill(uid); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  return (
    <div className="bills">
      <div className="bill-tabs" role="tablist" aria-label="Open bills">
        {bills.map((b) => (
          <div key={b.id} className={`bill-tab ${b.id === current.id ? 'on' : ''}`}>
            <button role="tab" aria-selected={b.id === current.id} onClick={() => showBill(uid, b.id)} ref={(el) => { if (el && b.id === current.id) el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }}>
              <span className="name">{label(b)}</span>
              <span className="sum">{b.lines.length ? `${b.lines.length} item${b.lines.length > 1 ? 's' : ''}${b.total ? ` · ${formatINR(b.total)}` : ''}` : 'Empty'}</span>
            </button>
            {(bills.length > 1 || b.lines.length > 0) && <button className="x" aria-label={`Close ${label(b)}`} title="Close this bill" onClick={() => close(b)}>✕</button>}
          </div>
        ))}
        <button className="bill-new" onClick={add}>+ New bill<kbd>F6</kbd></button>
        {bills.length > 1 && <span className="small faint" style={{ alignSelf: 'center', whiteSpace: 'nowrap' }}>F7 next bill</span>}
      </div>
      <Itemized key={current.id} bill0={current} lastSale={lastSale} />
      {closing && <Confirm title={`Close ${label(closing)}?`} text={`It has ${closing.lines.length} item${closing.lines.length > 1 ? 's' : ''}${closing.total ? ` worth ${formatINR(closing.total)}` : ''} and has not been sold. The items will be removed from the screen; stock is not affected.`}
        confirmLabel="Close bill" danger onClose={() => setClosing(null)} onConfirm={() => closeBill(uid, closing.id)} />}
    </div>
  );
}
