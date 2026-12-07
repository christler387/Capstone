import { apiRequest } from './apiClient';

// Printing for sales invoices, delivery receipts, payment receipts and customer statements.
// Each document is written as black-on-white HTML into a new window, which then opens the print dialog.

export type PaperSize = 'A4' | 'HALF' | 'RECEIPT80';
export type PrintKind = 'SI' | 'DR' | 'RECEIPT' | 'STATEMENT';

const PAPER_OPTIONS: Record<PrintKind, { value: PaperSize; label: string }[]> = {
  SI: [
    { value: 'A4', label: 'A4 (full page)' },
    { value: 'HALF', label: 'Half page (A5 landscape)' },
  ],
  DR: [
    { value: 'A4', label: 'A4 (full page)' },
    { value: 'HALF', label: 'Half page (A5 landscape)' },
  ],
  RECEIPT: [
    { value: 'RECEIPT80', label: '80 mm receipt' },
    { value: 'A4', label: 'A4 (full page)' },
  ],
  STATEMENT: [{ value: 'A4', label: 'A4 (full page)' }],
};

const DEFAULT_PAPER: Record<PrintKind, PaperSize> = { SI: 'A4', DR: 'A4', RECEIPT: 'RECEIPT80', STATEMENT: 'A4' };

export const paperOptions = (kind: PrintKind) => PAPER_OPTIONS[kind];

// The paper size last chosen for this kind of document, so the next print uses it.
export function getPaperSize(kind: PrintKind): PaperSize {
  try {
    const saved = localStorage.getItem(`skyrun_print_paper_${kind}`);
    if (saved && PAPER_OPTIONS[kind].some((option) => option.value === saved)) return saved as PaperSize;
  } catch {
    // Storage can be blocked. The default is used instead.
  }
  return DEFAULT_PAPER[kind];
}

export function setPaperSize(kind: PrintKind, size: PaperSize) {
  try {
    localStorage.setItem(`skyrun_print_paper_${kind}`, size);
  } catch {
    // The choice is then just not remembered.
  }
}

export const esc = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string);

export const money = (value: number) => `₱${Number(value).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const BASE_CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; font-size: 11pt; }
  .doc { position: relative; }
  .doc-head { display: flex; justify-content: space-between; gap: 16px; border-bottom: 2px solid #000; padding-bottom: 8px; }
  .doc-company { font-size: 15pt; font-weight: 700; }
  .doc-title { text-align: right; }
  .doc-kind { font-size: 13pt; font-weight: 700; letter-spacing: 0.04em; }
  .doc-bill { margin: 12px 0; padding: 8px; border: 1px solid #000; }
  .label { font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.06em; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border-bottom: 1px solid #000; padding: 5px 4px; text-align: left; vertical-align: top; }
  th { font-size: 9pt; text-transform: uppercase; }
  .num { text-align: right; white-space: nowrap; }
  tfoot td { border-bottom: none; font-weight: 700; }
  .doc-foot { margin-top: 14px; display: flex; justify-content: space-between; gap: 16px; font-size: 9.5pt; }
  .sign { border-top: 1px solid #000; min-width: 180px; padding-top: 4px; text-align: center; }
  .void { position: absolute; top: 40%; left: 10%; font-size: 64pt; font-weight: 700; color: rgba(0,0,0,0.12); transform: rotate(-20deg); }
  .muted { color: #333; }
  .nw { white-space: nowrap; }
  .stmt-title { font-size: 13pt; font-weight: 700; margin: 14px 0 6px; }
`;

const PAGE_CSS: Record<PaperSize, string> = {
  A4: '@page { size: A4; margin: 12mm; } .paper-a4 .doc { font-size: 11pt; }',
  HALF: '@page { size: A5 landscape; margin: 8mm; } .paper-half body { font-size: 9.5pt; } .paper-half .doc-company { font-size: 12pt; }',
  RECEIPT80:
    '@page { size: 80mm 200mm; margin: 3mm; } .paper-receipt80 body { font-size: 9pt; width: 74mm; } .paper-receipt80 .doc-head { flex-direction: column; } .paper-receipt80 .doc-title { text-align: left; } .paper-receipt80 th, .paper-receipt80 td { padding: 3px 2px; }',
};

// Opens the window straight away, so the browser lets it open even though the data loads afterwards.
export function openPrintWindow(): Window | null {
  return window.open('', '_blank', 'width=960,height=720');
}

export function writePrintDocument(win: Window, title: string, body: string, size: PaperSize) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${BASE_CSS}${PAGE_CSS[size]}</style></head><body class="paper-${size.toLowerCase()}">${body}</body></html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 250);
}

// Fetches the data for a document and prints it. The window opens first so pop-up blockers allow it.
export async function printFromApi<T>(
  kind: PrintKind,
  path: string,
  title: string,
  build: (data: T, size: PaperSize) => string,
  size?: PaperSize,
) {
  const win = openPrintWindow();
  if (!win) throw new Error('Allow pop-ups for this site to print.');
  try {
    const data = await apiRequest<T>(path);
    const chosen = size ?? getPaperSize(kind);
    writePrintDocument(win, title, build(data, chosen), chosen);
  } catch (err) {
    win.close();
    throw err;
  }
}

/* ---------- Sales invoice and delivery receipt ---------- */

export interface SalesDocument {
  company: { name: string; address: string; phone: string; tin: string };
  docType: 'SI' | 'DR';
  docNo: string;
  date: string;
  paymentType: 'CASH' | 'TERM';
  termsDays: number | null;
  dueDate: string | null;
  voided: boolean;
  preparedBy: string;
  customer: { id: string; name: string; contact: string; phone: string; address: string; tin: string } | null;
  lines: { code: string; description: string; qty: number; unitPrice: number; amount: number }[];
  total: number;
}

export function salesDocumentBody(doc: SalesDocument): string {
  const kindLabel = doc.docType === 'DR' ? 'DELIVERY RECEIPT' : 'SALES INVOICE';
  const payment = doc.paymentType === 'TERM'
    ? `Terms: ${esc(doc.termsDays ?? '')} day(s) · Due: ${esc(doc.dueDate ?? '')}`
    : 'Payment: Cash';
  const customer = doc.customer;
  const rows = doc.lines
    .map((line) => `<tr><td>${esc(line.code)}</td><td>${esc(line.description)}</td><td class="num">${esc(line.qty)}</td><td class="num">${money(line.unitPrice)}</td><td class="num">${money(line.amount)}</td></tr>`)
    .join('');
  return `<div class="doc">
    ${doc.voided ? '<div class="void">VOID</div>' : ''}
    <header class="doc-head">
      <div>
        <div class="doc-company">${esc(doc.company.name)}</div>
        ${doc.company.address ? `<div>${esc(doc.company.address)}</div>` : ''}
        ${doc.company.phone ? `<div>Tel. ${esc(doc.company.phone)}</div>` : ''}
        ${doc.company.tin ? `<div>TIN ${esc(doc.company.tin)}</div>` : ''}
      </div>
      <div class="doc-title">
        <div class="doc-kind">${kindLabel}</div>
        <div>No. ${esc(doc.docNo)}</div>
        <div>Date: ${esc(doc.date)}</div>
        <div>${payment}</div>
      </div>
    </header>
    <section class="doc-bill">
      <div class="label">Sold to</div>
      ${customer
        ? `<div><strong>${esc(customer.name)}</strong>${customer.id ? ` · <span class="nw">${esc(customer.id)}</span>` : ''}</div>
           ${customer.address ? `<div>${esc(customer.address)}</div>` : ''}
           ${customer.tin ? `<div>TIN ${esc(customer.tin)}</div>` : ''}
           ${customer.contact || customer.phone ? `<div>${esc(customer.contact)} ${esc(customer.phone)}</div>` : ''}`
        : '<div>Walk-in customer</div>'}
    </section>
    <table>
      <thead><tr><th>Code</th><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td colspan="4" class="num">Total</td><td class="num">${money(doc.total)}</td></tr></tfoot>
    </table>
    <footer class="doc-foot">
      <div class="muted">Prepared by: ${esc(doc.preparedBy)}</div>
      <div class="sign">Received by</div>
    </footer>
  </div>`;
}

/* ---------- Payment receipt (80 mm) ---------- */

export interface PaymentReceiptData {
  company: { name: string; address: string; phone: string; tin: string };
  paymentId: string;
  date: string;
  amount: number;
  method: string;
  referenceNo: string;
  voided: boolean;
  voidReason: string;
  recordedBy: string;
  customer: { id: string; name: string; address: string; tin: string };
  applied: { docNo: string; amount: number }[];
  balanceAfter: number;
}

const METHOD_LABEL: Record<string, string> = { CASH: 'Cash', BANK_TRANSFER: 'Bank transfer', GCASH: 'GCash', CHECK: 'Check', OTHER: 'Other' };

export function receiptBody(r: PaymentReceiptData): string {
  const applied = r.applied
    .map((a) => `<tr><td>${esc(a.docNo)}</td><td class="num">${money(a.amount)}</td></tr>`)
    .join('');
  return `<div class="doc">
    ${r.voided ? `<div class="void">VOID</div>` : ''}
    <header class="doc-head">
      <div>
        <div class="doc-company">${esc(r.company.name)}</div>
        ${r.company.address ? `<div>${esc(r.company.address)}</div>` : ''}
        ${r.company.phone ? `<div>Tel. ${esc(r.company.phone)}</div>` : ''}
        ${r.company.tin ? `<div>TIN ${esc(r.company.tin)}</div>` : ''}
      </div>
      <div class="doc-title">
        <div class="doc-kind">PAYMENT RECEIPT</div>
        <div>No. ${esc(r.paymentId)}</div>
        <div>Date: ${esc(r.date)}</div>
      </div>
    </header>
    <section class="doc-bill">
      <div><strong>${esc(r.customer.name)}</strong>${r.customer.id ? ` · <span class="nw">${esc(r.customer.id)}</span>` : ''}</div>
      ${r.customer.tin ? `<div>TIN ${esc(r.customer.tin)}</div>` : ''}
    </section>
    <table>
      <tbody>
        <tr><td>Amount received</td><td class="num"><strong>${money(r.amount)}</strong></td></tr>
        <tr><td>Method</td><td class="num">${esc(METHOD_LABEL[r.method] ?? r.method)}</td></tr>
        ${r.referenceNo ? `<tr><td>Reference</td><td class="num">${esc(r.referenceNo)}</td></tr>` : ''}
      </tbody>
    </table>
    ${applied ? `<table><thead><tr><th>Applied to</th><th class="num">Amount</th></tr></thead><tbody>${applied}</tbody></table>` : ''}
    <table><tbody><tr><td>Balance after this payment</td><td class="num"><strong>${money(r.balanceAfter)}</strong></td></tr></tbody></table>
    ${r.voided ? `<div class="muted">Voided: ${esc(r.voidReason)}</div>` : ''}
    <footer class="doc-foot"><div class="muted">Received by: ${esc(r.recordedBy)}</div></footer>
  </div>`;
}

/* ---------- Customer statement (A4) ---------- */

export interface StatementData {
  company: { name: string; address: string; phone: string; tin: string };
  customer: { id: string; name: string; address: string; tin: string };
  generatedOn: string;
  invoices: { docNo: string; invoiceDate: string; dueDate: string | null; total: number; paid: number; balance: number; status: string }[];
  payments: { id: string; date: string; amount: number; method: string; referenceNo: string; voided: boolean }[];
  balance: number;
  overdue: number;
}

const STATUS_TEXT: Record<string, string> = { PAID: 'Paid', OVERDUE: 'Overdue', DUE_SOON: 'Due soon', PARTIAL: 'Partly paid', UNPAID: 'Unpaid' };

export function statementBody(s: StatementData): string {
  const invoiceRows = s.invoices
    .map((i) => `<tr><td>${esc(i.docNo)}</td><td>${esc(i.invoiceDate)}</td><td>${esc(i.dueDate ?? '—')}</td><td class="num">${money(i.total)}</td><td class="num">${money(i.paid)}</td><td class="num">${money(i.balance)}</td><td>${esc(STATUS_TEXT[i.status] ?? i.status)}</td></tr>`)
    .join('');
  const paymentRows = s.payments
    .map((p) => `<tr><td>${esc(p.id)}</td><td>${esc(p.date)}</td><td>${esc(METHOD_LABEL[p.method] ?? p.method)}</td><td>${esc(p.referenceNo)}</td><td class="num">${p.voided ? 'Voided' : money(p.amount)}</td></tr>`)
    .join('');
  return `<div class="doc">
    <header class="doc-head">
      <div>
        <div class="doc-company">${esc(s.company.name)}</div>
        ${s.company.address ? `<div>${esc(s.company.address)}</div>` : ''}
        ${s.company.phone ? `<div>Tel. ${esc(s.company.phone)}</div>` : ''}
        ${s.company.tin ? `<div>TIN ${esc(s.company.tin)}</div>` : ''}
      </div>
      <div class="doc-title">
        <div class="doc-kind">STATEMENT OF ACCOUNT</div>
        <div>As of: ${esc(s.generatedOn)}</div>
      </div>
    </header>
    <section class="doc-bill">
      <div><strong>${esc(s.customer.name)}</strong>${s.customer.id ? ` · <span class="nw">${esc(s.customer.id)}</span>` : ''}</div>
      ${s.customer.address ? `<div>${esc(s.customer.address)}</div>` : ''}
      ${s.customer.tin ? `<div>TIN ${esc(s.customer.tin)}</div>` : ''}
    </section>
    <div class="stmt-title">Invoices</div>
    <table>
      <thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th><th>Status</th></tr></thead>
      <tbody>${invoiceRows || '<tr><td colspan="7" class="muted">No invoices.</td></tr>'}</tbody>
    </table>
    <div class="stmt-title">Payments</div>
    <table>
      <thead><tr><th>Payment</th><th>Date</th><th>Method</th><th>Reference</th><th class="num">Amount</th></tr></thead>
      <tbody>${paymentRows || '<tr><td colspan="5" class="muted">No payments.</td></tr>'}</tbody>
    </table>
    <table style="margin-top:12px">
      <tbody>
        <tr><td>Overdue</td><td class="num">${money(s.overdue)}</td></tr>
        <tr><td><strong>Balance due</strong></td><td class="num"><strong>${money(s.balance)}</strong></td></tr>
      </tbody>
    </table>
  </div>`;
}
