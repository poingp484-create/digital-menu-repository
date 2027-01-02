import { useEffect, useRef, useState } from 'react';
import { MoneyInput, toast } from '../lib/components';
import { DiscountField, PaymentFields, SplitDialog, singlePayment, skipReceiptAfterQrBill, useBillDiscount, usePaymentState, useSubmitSale, type PaymentLine } from './payment';
import { posApi, printSale, usePos } from './context';
import { formatINR } from '../../shared/money';
import { fmtTime } from '../lib/api';

/** Fast billing: type the bill amount, what the customer paid, and the change is shown instantly. */
export function QuickBill({ lastSale, onOpenBill }: { lastSale: any; onOpenBill: () => void }) {
  const { boot, can } = usePos();
  const [amount, setAmount] = useState<number | null>(null);
  const disc = useBillDiscount();
  const discount = disc.paise(amount);
  // What the customer pays: the bill amount less any discount.
  const toPay = amount && discount < amount ? amount - discount : amount && discount === 0 ? amount : null;
  const [split, setSplit] = useState(false);
  const [recent, setRecent] = useState<any[]>([]);
  const pay = usePaymentState();
  const amountRef = useRef<HTMLInputElement>(null);
  const paidRef = useRef<HTMLInputElement>(null);
  const { submit, busy } = useSubmitSale();

  const loadRecent = () => posApi.get('/api/pos/sales/mine').then((r) => setRecent(r.slice(0, 6))).catch(() => {});
  useEffect(() => { loadRecent(); }, [lastSale]);
  useEffect(() => { amountRef.current?.focus(); }, []);

  const finish = async (payments: PaymentLine[], creditorId?: number) => {
    const sale = await submit({ mode: 'quick', amount, billDiscount: discount || undefined, payments, creditorId }, { skipAutoPrint: payments.length === 1 && skipReceiptAfterQrBill(pay, toPay, boot.upi.printReceiptAfterQrBill) });
    if (sale) {
      setAmount(null);
      disc.reset();
      pay.reset();
      setSplit(false);
      setTimeout(() => amountRef.current?.focus(), 0);
    }
  };

  const complete = () => {
    if (amount && discount >= amount) { toast('The discount must be less than the bill', 'error'); return; }
    const r = singlePayment(toPay, pay);
    if (r.error) { toast(r.error, 'error'); return; }
    void finish(r.payments!, pay.credit ? pay.creditor?.id : undefined);
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !split) { setAmount(null); disc.reset(); pay.reset(); amountRef.current?.focus(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  return (
    <div className="quick">
      <div className="qcard">
        <div className="col">
          <label className="qlabel" htmlFor="bill-amount">Bill amount</label>
          <div className="qbig">
            <MoneyInput id="bill-amount" inputRef={amountRef} value={amount} onChange={setAmount} big ariaLabel="Bill amount"
              onEnter={() => { if (!amount) return; if (pay.kind === 'cash') paidRef.current?.focus(); else complete(); }} />
          </div>
          {boot.billing.quickTaxRateBp > 0 && <span className="small muted">Includes GST at {boot.billing.quickTaxRateBp / 100}%.</span>}
        </div>
        {can('pos.discount') && <DiscountField d={disc} base={amount} />}
        {discount > 0 && toPay !== null && (
          <div className="row" data-testid="quick-to-pay" style={{ fontSize: 15 }}><span className="muted">To pay after discount</span><b className="right num" style={{ fontSize: 22 }}>{formatINR(toPay)}</b></div>
        )}
        <PaymentFields total={toPay} s={pay} paidRef={paidRef} onEnter={complete} onSplit={() => toPay && setSplit(true)} billBody={() => (toPay ? { mode: 'quick', amount, billDiscount: discount || undefined } : null)} />
        <button className="btn primary complete" disabled={busy || !toPay} onClick={complete}>{busy ? 'Saving…' : `Complete sale${toPay ? ' · ' + formatINR(toPay) : ''}`} <span className="small" style={{ opacity: 0.6, marginLeft: 6 }}>Enter</span></button>
        <p className="small faint">Enter moves from bill amount to customer paid, then completes. Esc clears. Alt+1…9 picks a payment method.</p>
      </div>
      <div className="side-list">
        {lastSale ? <LastBill sale={lastSale} /> : (
          <div className="panel panel-b muted small">Completed bills appear here with the change to return.</div>
        )}
        <div className="row"><h3>My recent bills</h3><button className="btn ghost sm right" onClick={onOpenBill}>All (F4)</button></div>
        <div>
          {recent.length === 0 && <div className="small muted">No bills yet today.</div>}
          {recent.map((s) => (
            <div key={s.id} className="mini-bill" onClick={onOpenBill}>
              <span><span className="mono small">{s.bill_no.split('/').pop()}</span> <span className="muted small">{fmtTime(s.created_at)} · {s.methods}</span></span>
              <span className="num">{formatINR(s.total)}</span>
            </div>
          ))}
        </div>
      </div>
      {split && toPay && <SplitDialog total={toPay} methods={boot.paymentMethods} onClose={() => setSplit(false)} onConfirm={finish} />}
    </div>
  );
}

/** The bill just completed: number, totals and the change to hand back, with a print button. */
export function LastBill({ sale }: { sale: any }) {
  return (
    <div className="last-bill" data-testid="last-bill">
      <span className="small" style={{ color: '#9fb0c9' }}>Last bill · {sale.bill_no}</span>
      <span className="small" style={{ color: '#c7d2e3' }}>Total {formatINR(sale.total)} · received {formatINR(sale.amount_received)}</span>
      {sale.credit && <span className="small" style={{ color: '#ffd479' }}>{sale.credit.creditor_name}: {formatINR(sale.credit.credit)} on credit</span>}
      <span className="small" style={{ color: '#9fb0c9', marginTop: 4 }}>Change returned</span>
      <span className="big">{formatINR(sale.change_returned ?? 0)}</span>
      <div className="row" style={{ marginTop: 6 }}>
        <button className="btn sm" onClick={() => printSale(sale.id)}>Print receipt</button>
      </div>
    </div>
  );
}
