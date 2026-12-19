// UPI payment QR codes.
// A UPI QR code holds a standard "upi://pay" link (NPCI UPI linking specification). Every UPI app
// (Google Pay, PhonePe, Paytm, BHIM, bank apps) reads it and pre-fills the payee and the amount.
// No payment company or internet service is involved in making the code.
import QRCode from 'qrcode';

export interface UpiSettings {
  upiId: string; // e.g. myshop@okhdfcbank
  payeeName: string; // name shown in the customer's app
  qrOnScreen: boolean; // show the QR on the billing screen when UPI is selected
  qrOnBill: boolean; // allow printing the bill with the QR before payment
  printReceiptAfterQrBill: boolean; // also print the paid receipt after a QR bill was printed
}

export const DEFAULT_UPI: UpiSettings = { upiId: '', payeeName: '', qrOnScreen: true, qrOnBill: true, printReceiptAfterQrBill: false };

const UPI_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,254}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;

export function validUpiId(id: string): boolean {
  return UPI_ID_RE.test(id.trim());
}

/** Builds the upi://pay link for an amount in paise. */
export function upiPayUrl(o: { upiId: string; payeeName: string; amount: number; note?: string }): string {
  if (!validUpiId(o.upiId)) throw new Error('UPI ID is not valid');
  if (!Number.isSafeInteger(o.amount) || o.amount <= 0) throw new Error('Amount must be positive');
  const rupees = `${Math.floor(o.amount / 100)}.${String(o.amount % 100).padStart(2, '0')}`;
  // Kept as short as possible: every extra character makes the printed QR denser and harder to scan.
  // "@" needs no escaping in a link's query (NPCI's own examples use pa=name@bank); the payee name is
  // only shown in the customer's app (the bank shows the account's registered name anyway).
  const enc = (v: string) => encodeURIComponent(v).replace(/%40/g, '@');
  const parts = [
    `pa=${enc(o.upiId.trim())}`,
    `pn=${enc((o.payeeName.trim() || o.upiId.trim()).slice(0, 30).trim())}`,
    `am=${rupees}`,
    'cu=INR',
  ];
  if (o.note) parts.push(`tn=${enc(o.note.slice(0, 50))}`);
  return `upi://pay?${parts.join('&')}`;
}

/** QR code modules (true = dark), without the quiet zone. */
export function qrMatrix(text: string): boolean[][] {
  const q = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = q.modules.size;
  const rows: boolean[][] = [];
  for (let y = 0; y < n; y++) {
    const row: boolean[] = [];
    for (let x = 0; x < n; x++) row.push(!!q.modules.get(y, x));
    rows.push(row);
  }
  return rows;
}

/** QR code as an SVG string (used on screen and for printers installed in Windows). */
export function qrSvg(text: string, sizePx?: number): string {
  const m = qrMatrix(text);
  const n = m.length + 8; // 4-module quiet zone each side
  let d = '';
  m.forEach((row, y) => row.forEach((on, x) => { if (on) d += `M${x + 4} ${y + 4}h1v1h-1z`; }));
  const size = sizePx ? ` width="${sizePx}" height="${sizePx}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}"${size} shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
