import { createContext, useContext, useState } from 'react';
import { Api, addDays, downloadFile, todayStr } from '../lib/api';
import { errMsg, toast } from '../lib/components';

export const adminApi = new Api('shoppos.admin.token');

export interface AdminUser { id: number; fullName: string; username: string; role: 'owner' | 'admin'; employeeCode: string }
export interface AdminCtx { user: AdminUser; go: (page: string, arg?: any) => void; refreshBadges: () => void }
export const AdminContext = createContext<AdminCtx>(null as any);
export const useAdmin = () => useContext(AdminContext);

export interface Range { from: string; to: string; preset: string }

export function presetRange(preset: string): Range {
  const t = todayStr();
  const d = new Date();
  switch (preset) {
    case 'yesterday': { const y = addDays(t, -1); return { from: y, to: y, preset }; }
    case '7d': return { from: addDays(t, -6), to: t, preset };
    case '30d': return { from: addDays(t, -29), to: t, preset };
    case 'month': return { from: todayStr(new Date(d.getFullYear(), d.getMonth(), 1)), to: t, preset };
    case 'lastmonth': return { from: todayStr(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: todayStr(new Date(d.getFullYear(), d.getMonth(), 0)), preset };
    case 'year': return { from: todayStr(new Date(d.getFullYear(), 0, 1)), to: t, preset };
    case 'fy': { const s = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return { from: `${s}-04-01`, to: t, preset }; }
    default: return { from: t, to: t, preset: 'today' };
  }
}

export function useRange(initial = 'today') {
  return useState<Range>(() => presetRange(initial));
}

const PRESETS: [string, string][] = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'],
  ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year'], ['fy', 'Financial year'],
];

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <div className="filters">
      <select className="select" value={value.preset} onChange={(e) => onChange(e.target.value === 'custom' ? { ...value, preset: 'custom' } : presetRange(e.target.value))} aria-label="Date range">
        {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        <option value="custom">Custom range…</option>
      </select>
      {value.preset === 'custom' && (
        <>
          <input type="date" className="input" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} aria-label="From" />
          <span className="muted">to</span>
          <input type="date" className="input" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} aria-label="To" />
        </>
      )}
    </div>
  );
}

export function rangeQuery(r: Range): string {
  return `from=${r.from}&to=${r.to}`;
}

export async function exportReport(type: string, r: Range, format: 'csv' | 'xlsx' | 'pdf' | 'html', extra = ''): Promise<void> {
  const q = `${rangeQuery(r)}${extra ? '&' + extra : ''}&format=${format}`;
  try {
    if (format === 'html') {
      // Prints a formatted version of the report through a hidden frame (the print dialog lets you pick a printer or "Save as PDF").
      const blob = await adminApi.request<Blob>('GET', `/api/admin/reports/${type}/export?${q}`, undefined, { raw: true });
      printHtml(await blob.text());
      return;
    }
    await downloadFile(adminApi, `/api/admin/reports/${type}/export?${q}`, `${type}-${r.from}${r.to !== r.from ? '_' + r.to : ''}.${format}`);
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

export function ExportButtons({ type, range, extra }: { type: string; range: Range; extra?: string }) {
  return (
    <div className="row">
      <button className="btn sm" onClick={() => exportReport(type, range, 'pdf', extra)}>PDF</button>
      <button className="btn sm" onClick={() => exportReport(type, range, 'xlsx', extra)}>Excel</button>
      <button className="btn sm" onClick={() => exportReport(type, range, 'csv', extra)}>CSV</button>
      <button className="btn sm" onClick={() => exportReport(type, range, 'html', extra)}>Print</button>
    </div>
  );
}

export function printHtml(html: string): void {
  const frame = document.createElement('iframe');
  Object.assign(frame.style, { position: 'fixed', width: '0', height: '0', border: '0', right: '0', bottom: '0' });
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 60_000);
  }, 200);
}
