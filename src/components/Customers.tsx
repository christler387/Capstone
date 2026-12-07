import { askConfirm, askText } from './AppDialog';
import React, { useEffect, useMemo, useState } from 'react';
import { Item, UserRole } from '../types';
import { apiRequest } from '../apiClient';
import { Modal } from './Modal';
import { PaymentReceiptData, SalesDocument, StatementData, printFromApi, receiptBody, salesDocumentBody, statementBody } from '../printDocs';

// Customers: who we sell to, their payment terms and credit limit, and the code each one uses for our items.
// The layout follows the Supplier page.

export interface CustomerRow {
  id: number;
  customerId: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  tin: string;
  notes: string;
  defaultTermsDays: number | null;
  creditLimit: number | null;
  isActive: boolean;
}

interface CustomerDetail extends CustomerRow {
  itemCodes: { itemId: string; itemName: string; customerItemCode: string }[];
  balance: number;
  overdue: number;
  availableCredit: number | null;
}

interface Invoice {
  batchId: string;
  docNo: string;
  invoiceDate: string;
  termsDays: number | null;
  dueDate: string | null;
  total: number;
  paid: number;
  balance: number;
  status: 'PAID' | 'OVERDUE' | 'DUE_SOON' | 'PARTIAL' | 'UNPAID';
}

interface Payment {
  id: string;
  paymentDate: string;
  amount: number;
  method: string;
  referenceNo: string;
  notes: string;
  recordedBy: string;
  voided: boolean;
  voidReason: string;
}

const STATUS_LABEL: Record<Invoice['status'], string> = {
  PAID: 'Paid', OVERDUE: 'Overdue', DUE_SOON: 'Due soon', PARTIAL: 'Partly paid', UNPAID: 'Unpaid',
};
const METHODS: Record<string, string> = { CASH: 'Cash', BANK_TRANSFER: 'Bank transfer', GCASH: 'GCash', CHECK: 'Check', OTHER: 'Other' };

interface SettingsForm {
  reminderDays: string;
  companyName: string;
  companyAddress: string;
  companyPhone: string;
  companyTin: string;
}

const EMPTY_SETTINGS: SettingsForm = { reminderDays: '7', companyName: '', companyAddress: '', companyPhone: '', companyTin: '' };

const EMPTY_FORM = { name: '', contactPerson: '', phone: '', email: '', address: '', tin: '', notes: '', defaultTermsDays: '', creditLimit: '' };
const money = (value: number) => `₱${value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const Customers: React.FC<{ inventory: Item[]; onOpenStockCard: (itemId: string) => void; userRole?: UserRole }> = ({
  inventory,
  onOpenStockCard,
  userRole,
}) => {
  const isAdmin = userRole === 'admin';
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [isPayOpen, setIsPayOpen] = useState(false);
  const [payForm, setPayForm] = useState({ amount: '', paymentDate: new Date().toLocaleDateString('en-CA'), method: 'CASH', referenceNo: '', notes: '' });
  const [payError, setPayError] = useState<string | null>(null);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [isCodeOpen, setIsCodeOpen] = useState(false);
  const [codeForm, setCodeForm] = useState({ itemId: '', customerItemCode: '' });
  const [itemSearch, setItemSearch] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsForm, setSettingsForm] = useState<SettingsForm>(EMPTY_SETTINGS);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);

  const loadList = () => apiRequest<CustomerRow[]>('/customers').then(setCustomers).catch((err: Error) => setError(err.message));
  const loadDetail = (id: number) => apiRequest<CustomerDetail>(`/customers/${id}`).then(setDetail).catch((err: Error) => setError(err.message));

  useEffect(() => {
    void loadList();
  }, []);

  const loadMoney = (id: number) =>
    Promise.all([apiRequest<Invoice[]>(`/customers/${id}/invoices`), apiRequest<Payment[]>(`/customers/${id}/payments`)])
      .then(([i, p]) => {
        setInvoices(i);
        setPayments(p);
      })
      .catch((err: Error) => setError(err.message));

  // Reloads the customer, the invoices and the payments together.
  const refresh = (id: number) => Promise.all([loadDetail(id), loadMoney(id), loadList()]);

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null);
      return;
    }
    void refresh(selectedId);
  }, [selectedId]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return customers.filter((c) => {
      const matchesStatus = status === 'all' || (status === 'active' ? c.isActive : !c.isActive);
      const matchesQuery = !query || `${c.customerId} ${c.name} ${c.contactPerson} ${c.phone} ${c.email}`.toLowerCase().includes(query);
      return matchesStatus && matchesQuery;
    });
  }, [customers, search, status]);

  const openAdd = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEdit = () => {
    if (!detail) return;
    setEditingId(detail.id);
    setForm({
      name: detail.name,
      contactPerson: detail.contactPerson,
      phone: detail.phone,
      email: detail.email,
      address: detail.address,
      tin: detail.tin,
      notes: detail.notes,
      defaultTermsDays: detail.defaultTermsDays?.toString() ?? '',
      creditLimit: detail.creditLimit?.toString() ?? '',
    });
    setFormError(null);
    setIsFormOpen(true);
  };

  const openSettings = async () => {
    setSettingsError(null);
    setIsSettingsOpen(true);
    try {
      const current = await apiRequest<Partial<Omit<SettingsForm, 'reminderDays'>> & { reminderDays: number }>('/settings');
      setSettingsForm({
        reminderDays: String(current.reminderDays),
        companyName: current.companyName ?? '',
        companyAddress: current.companyAddress ?? '',
        companyPhone: current.companyPhone ?? '',
        companyTin: current.companyTin ?? '',
      });
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Could not load the settings.');
    }
  };

  const saveSettings = async () => {
    setSettingsError(null);
    setSettingsSaving(true);
    try {
      await apiRequest<SettingsForm>('/settings', {
        method: 'PUT',
        body: JSON.stringify({ ...settingsForm, reminderDays: Number(settingsForm.reminderDays) }),
      });
      setIsSettingsOpen(false);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Could not save the settings.');
    } finally {
      setSettingsSaving(false);
    }
  };

  // Printing: the window opens at once and the document loads into it. Errors appear in the page banner.
  const runPrint = (task: Promise<void>) => task.catch((err: Error) => setError(err.message));

  const printInvoice = (invoice: Invoice) =>
    runPrint(printFromApi<SalesDocument>(
      invoice.docNo.startsWith('DR') ? 'DR' : 'SI',
      `/documents/sales/${encodeURIComponent(invoice.batchId)}`,
      invoice.docNo,
      (doc) => salesDocumentBody(doc),
    ));

  const printReceipt = (payment: Payment) =>
    runPrint(printFromApi<PaymentReceiptData>(
      'RECEIPT',
      `/payments/${encodeURIComponent(payment.id)}/receipt`,
      `Receipt ${payment.id}`,
      (data) => receiptBody(data),
    ));

  const printStatement = (customer: CustomerDetail) =>
    runPrint(printFromApi<StatementData>(
      'STATEMENT',
      `/customers/${customer.id}/statement`,
      `Statement ${customer.name}`,
      (data) => statementBody(data),
    ));

  const saveCustomer = async () => {
    setFormError(null);
    setSaving(true);
    try {
      const path = editingId === null ? '/customers' : `/customers/${editingId}`;
      const saved = await apiRequest<{ id: number }>(path, { method: editingId === null ? 'POST' : 'PUT', body: JSON.stringify(form) });
      await loadList();
      const id = editingId ?? saved.id;
      setSelectedId(id);
      await loadDetail(id);
      setIsFormOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save the customer.');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async () => {
    if (!detail) return;
    const next = !detail.isActive;
    if (!(await askConfirm(`${next ? 'Activate' : 'Deactivate'} ${detail.name}?${next ? '' : ' It stays in records but is not offered for new sales.'}`))) return;
    try {
      await apiRequest(`/customers/${detail.id}/status`, { method: 'PATCH', body: JSON.stringify({ isActive: next }) });
      await loadList();
      await loadDetail(detail.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the status.');
    }
  };

  const saveCode = async () => {
    if (!detail) return;
    setCodeError(null);
    if (!codeForm.itemId) return setCodeError('Choose an inventory item.');
    if (!codeForm.customerItemCode.trim()) return setCodeError("Enter the customer's item code.");
    try {
      await apiRequest(`/customers/${detail.id}/item-codes/${encodeURIComponent(codeForm.itemId)}`, {
        method: 'PUT',
        body: JSON.stringify({ customerItemCode: codeForm.customerItemCode }),
      });
      setIsCodeOpen(false);
      await loadDetail(detail.id);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : 'Could not save the code.');
    }
  };

  const removeCode = async (itemId: string, itemName: string) => {
    if (!detail) return;
    if (!(await askConfirm(`Remove the code for ${itemName}? The inventory item is not deleted.`))) return;
    await apiRequest(`/customers/${detail.id}/item-codes/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
    await loadDetail(detail.id);
  };

  const savePayment = async () => {
    if (!detail) return;
    setPayError(null);
    try {
      await apiRequest(`/customers/${detail.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({ ...payForm, amount: Number(payForm.amount) }),
      });
      setIsPayOpen(false);
      await refresh(detail.id);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Could not record the payment.');
    }
  };

  const voidPayment = async (payment: Payment) => {
    if (!detail) return;
    const reason = await askText(`Why is this payment of ₱${payment.amount.toFixed(2)} being voided?`, '', { title: 'Void payment', confirmLabel: 'Void', minLength: 3, multiline: true });
    if (!reason) return;
    try {
      await apiRequest(`/payments/${payment.id}/void`, { method: 'PATCH', body: JSON.stringify({ reason }) });
      await refresh(detail.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not void the payment.');
    }
  };

  const pickableItems = useMemo(() => {
    const query = itemSearch.trim().toLowerCase();
    return inventory
      .filter((i) => !query || `${i.id} ${i.name}`.toLowerCase().includes(query))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 50);
  }, [inventory, itemSearch]);

  return (
    <div className="content-section sup">
      <header className="sup-page-head">
        <div>
          <h2 className="sup-title">Customers</h2>
          <p className="sup-subtitle">Who you sell to, their payment terms and credit limit, and the code each one uses for your items.</p>
        </div>
        <div className="sup-page-actions">
          <button type="button" className="sup-btn is-ghost" onClick={openSettings}>
            <i className="bx bx-cog" aria-hidden="true"></i> Settings
          </button>
          <button type="button" className="sup-btn is-primary" onClick={openAdd}>
            <i className="bx bx-plus" aria-hidden="true"></i> Add customer
          </button>
        </div>
      </header>

      {error && <div className="sup-alert" role="alert">{error}</div>}

      <div className="sup-layout">
        <section className="sup-card sup-list">
          <div className="sup-list-tools">
            <div className="sup-search">
              <i className="bx bx-search" aria-hidden="true"></i>
              <input type="search" placeholder="Search by name, ID, contact or email" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="sup-segment" role="group" aria-label="Filter by status">
              {(['all', 'active', 'inactive'] as const).map((value) => (
                <button key={value} type="button" className={status === value ? 'is-active' : ''} onClick={() => setStatus(value)}>
                  {value === 'all' ? 'All' : value === 'active' ? 'Active' : 'Inactive'}
                </button>
              ))}
            </div>
          </div>
          <div className="sup-table-wrap">
            <table className="sup-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Contact</th>
                  <th className="num">Credit limit</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={4} className="sup-empty-cell">
                      {customers.length === 0 ? 'No customers yet. Add your first customer.' : 'No customers match your search.'}
                    </td>
                  </tr>
                )}
                {visible.map((c) => (
                  <tr
                    key={c.id}
                    className={selectedId === c.id ? 'is-selected' : ''}
                    onClick={() => setSelectedId(c.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter') setSelectedId(c.id); }}
                    tabIndex={0}
                  >
                    <td>
                      <span className="sup-strong">{c.name}</span>
                      <span className="sup-muted sup-small">{c.customerId}</span>
                    </td>
                    <td>
                      <span>{c.contactPerson || '—'}</span>
                      <span className="sup-muted sup-small">{c.phone || c.email || ''}</span>
                    </td>
                    <td className="num">{c.creditLimit === null ? 'No limit' : money(c.creditLimit)}</td>
                    <td><span className={`sup-status ${c.isActive ? 'is-active' : 'is-inactive'}`}>{c.isActive ? 'Active' : 'Inactive'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="sup-card sup-detail">
          {!detail && <div className="sup-placeholder">Select a customer to see its terms, credit limit and item codes.</div>}
          {detail && (
            <>
              <div className="sup-detail-head">
                <div>
                  <h3 className="sup-detail-name">{detail.name}</h3>
                  <span className="sup-muted sup-small">{detail.customerId}</span>
                </div>
                <div className="sup-detail-actions">
                  <span className={`sup-status ${detail.isActive ? 'is-active' : 'is-inactive'}`}>{detail.isActive ? 'Active' : 'Inactive'}</span>
                  <button type="button" className="sup-btn is-ghost" onClick={openEdit}>
                    <i className="bx bx-edit-alt" aria-hidden="true"></i> Edit
                  </button>
                  <button type="button" className="sup-btn is-ghost" onClick={toggleStatus}>
                    {detail.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                </div>
              </div>

              <dl className="sup-facts">
                <div><dt>Contact person</dt><dd>{detail.contactPerson || '—'}</dd></div>
                <div><dt>Phone</dt><dd>{detail.phone || '—'}</dd></div>
                <div><dt>Email</dt><dd>{detail.email || '—'}</dd></div>
                <div><dt>Address</dt><dd>{detail.address || '—'}</dd></div>
                <div><dt>TIN</dt><dd>{detail.tin || '—'}</dd></div>
                <div><dt>Payment terms</dt><dd>{detail.defaultTermsDays ? `${detail.defaultTermsDays} days` : 'Cash'}</dd></div>
                <div><dt>Credit limit</dt><dd>{detail.creditLimit === null ? 'No limit' : money(detail.creditLimit)}</dd></div>
                <div><dt>Notes</dt><dd>{detail.notes || '—'}</dd></div>
              </dl>

              <div className="cus-money">
                <div className="cus-stats">
                  <div><span>Outstanding</span><strong>{money(detail.balance)}</strong></div>
                  <div className={detail.overdue > 0 ? 'is-over' : ''}><span>Overdue</span><strong>{money(detail.overdue)}</strong></div>
                  <div><span>Available credit</span><strong>{detail.availableCredit === null ? 'No limit' : money(detail.availableCredit)}</strong></div>
                </div>
                {detail.creditLimit !== null && detail.creditLimit > 0 && (
                  <div className="cus-bar" role="progressbar" aria-valuenow={Math.round((detail.balance / detail.creditLimit) * 100)} aria-valuemin={0} aria-valuemax={100}>
                    <div
                      className={`cus-bar-fill ${detail.balance >= detail.creditLimit ? 'is-over' : detail.balance >= detail.creditLimit * 0.8 ? 'is-warn' : ''}`}
                      style={{ width: `${Math.min(100, (detail.balance / detail.creditLimit) * 100)}%` }}
                    />
                  </div>
                )}
              </div>

              <div className="sup-items-head">
                <h4>Invoices <span className="sup-muted">({invoices.length})</span></h4>
                <div className="sup-items-head-actions">
                  <button type="button" className="sup-btn is-ghost" onClick={() => printStatement(detail)}>
                    <i className="bx bx-printer" aria-hidden="true"></i> Statement
                  </button>
                  <button type="button" className="sup-btn is-primary" onClick={() => { setPayError(null); setIsPayOpen(true); }} disabled={detail.balance <= 0}>
                    <i className="bx bx-money" aria-hidden="true"></i> Record payment
                  </button>
                </div>
              </div>
              {invoices.length === 0 ? (
                <p className="sup-muted sup-pad">No invoices on terms yet.</p>
              ) : (
                <div className="sup-table-wrap">
                  <table className="sup-table">
                    <thead>
                      <tr><th>Invoice</th><th>Date</th><th>Due</th><th className="num">Total</th><th className="num">Balance</th><th>Status</th><th aria-label="Actions" /></tr>
                    </thead>
                    <tbody>
                      {invoices.map((i) => (
                        <tr key={i.batchId}>
                          <td><span className="sup-code">{i.docNo}</span></td>
                          <td>{i.invoiceDate}</td>
                          <td>{i.dueDate ?? '—'}</td>
                          <td className="num">{money(i.total)}</td>
                          <td className="num">{money(i.balance)}</td>
                          <td><span className={`sup-status cus-status-${i.status.toLowerCase()}`}>{STATUS_LABEL[i.status]}</span></td>
                          <td className="sup-actions">
                            <button type="button" className="sup-icon" aria-label={`Print ${i.docNo}`} title="Print" onClick={() => printInvoice(i)}>
                              <i className="bx bx-printer" aria-hidden="true"></i>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="sup-items-head">
                <h4>Payments <span className="sup-muted">({payments.length})</span></h4>
              </div>
              {payments.length === 0 ? (
                <p className="sup-muted sup-pad">No payments yet.</p>
              ) : (
                <div className="sup-table-wrap">
                  <table className="sup-table">
                    <thead>
                      <tr><th>Date</th><th className="num">Amount</th><th>Method</th><th>Reference</th><th aria-label="Actions" /></tr>
                    </thead>
                    <tbody>
                      {payments.map((p) => (
                        <tr key={p.id} className={p.voided ? 'is-void' : undefined}>
                          <td>{p.paymentDate}</td>
                          <td className="num">{money(p.amount)}</td>
                          <td>{METHODS[p.method] ?? p.method}</td>
                          <td><span className="sup-muted sup-small">{p.referenceNo || '—'}</span></td>
                          <td className="sup-actions">
                            <button type="button" className="sup-icon" aria-label="Print receipt" title="Print receipt" onClick={() => printReceipt(p)}>
                              <i className="bx bx-printer" aria-hidden="true"></i>
                            </button>
                            {p.voided ? <span className="sup-muted sup-small">Voided: {p.voidReason}</span> : isAdmin && (
                              <button type="button" className="sup-icon is-danger" aria-label="Void payment" onClick={() => voidPayment(p)}>
                                <i className="bx bx-block" aria-hidden="true"></i>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="sup-items-head">
                <h4>Their item codes <span className="sup-muted">({detail.itemCodes.length})</span></h4>
                <div className="sup-items-head-actions">
                  <button type="button" className="sup-btn is-ghost" onClick={() => { setCodeForm({ itemId: '', customerItemCode: '' }); setItemSearch(''); setCodeError(null); setIsCodeOpen(true); }}>
                    <i className="bx bx-link" aria-hidden="true"></i> Add code
                  </button>
                </div>
              </div>
              {detail.itemCodes.length === 0 ? (
                <p className="sup-muted sup-pad">No item codes yet. Add the code this customer uses for each of your items.</p>
              ) : (
                <div className="sup-table-wrap sup-items-scroll">
                  <table className="sup-table">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Customer code</th>
                        <th aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {detail.itemCodes.map((c) => (
                        <tr key={c.itemId}>
                          <td>
                            <button type="button" className="sup-linkbtn" onClick={() => onOpenStockCard(c.itemId)}>{c.itemName}</button>
                            <span className="sup-muted sup-small">{c.itemId}</span>
                          </td>
                          <td><span className="sup-code">{c.customerItemCode}</span></td>
                          <td className="sup-actions">
                            <button type="button" className="sup-icon is-danger" aria-label={`Remove code for ${c.itemName}`} onClick={() => removeCode(c.itemId, c.itemName)}>
                              <i className="bx bx-unlink" aria-hidden="true"></i>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <Modal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        title="Receivables settings"
        footer={
          <div className="sup-modal-actions">
            <button type="button" className="sup-btn is-ghost" onClick={() => setIsSettingsOpen(false)} disabled={settingsSaving}>Close</button>
            {isAdmin && (
              <button type="button" className="sup-btn is-primary" onClick={saveSettings} disabled={settingsSaving}>
                {settingsSaving ? 'Saving…' : 'Save settings'}
              </button>
            )}
          </div>
        }
      >
        <div className="sup-form">
          {settingsError && <div className="sup-alert" role="alert">{settingsError}</div>}
          {!isAdmin && <p className="sup-muted sup-small">Only an admin can change these settings.</p>}
          <label className="sup-field">
            <span>Payment reminder window (days before due, 0 to 60)</span>
            <input
              type="number"
              min={0}
              max={60}
              inputMode="numeric"
              disabled={!isAdmin}
              value={settingsForm.reminderDays}
              onChange={(e) => setSettingsForm((f) => ({ ...f, reminderDays: e.target.value }))}
            />
          </label>
          <label className="sup-field">
            <span>Company name (printed on invoices)</span>
            <input disabled={!isAdmin} value={settingsForm.companyName} onChange={(e) => setSettingsForm((f) => ({ ...f, companyName: e.target.value }))} />
          </label>
          <label className="sup-field">
            <span>Company address</span>
            <input disabled={!isAdmin} value={settingsForm.companyAddress} onChange={(e) => setSettingsForm((f) => ({ ...f, companyAddress: e.target.value }))} />
          </label>
          <div className="sup-field-row">
            <label className="sup-field">
              <span>Company phone</span>
              <input disabled={!isAdmin} inputMode="tel" value={settingsForm.companyPhone} onChange={(e) => setSettingsForm((f) => ({ ...f, companyPhone: e.target.value }))} />
            </label>
            <label className="sup-field">
              <span>Company TIN</span>
              <input disabled={!isAdmin} value={settingsForm.companyTin} onChange={(e) => setSettingsForm((f) => ({ ...f, companyTin: e.target.value }))} />
            </label>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isFormOpen}
        onClose={() => setIsFormOpen(false)}
        title={editingId === null ? 'Add customer' : 'Edit customer'}
        footer={
          <div className="sup-modal-actions">
            <button type="button" className="sup-btn is-ghost" onClick={() => setIsFormOpen(false)} disabled={saving}>Cancel</button>
            <button type="button" className="sup-btn is-primary" onClick={saveCustomer} disabled={saving}>
              {saving ? 'Saving…' : editingId === null ? 'Add customer' : 'Save changes'}
            </button>
          </div>
        }
      >
        <div className="sup-form">
          {formError && <div className="sup-alert" role="alert">{formError}</div>}
          <label className="sup-field">
            <span>Customer name *</span>
            <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </label>
          <div className="sup-field-row">
            <label className="sup-field">
              <span>Contact person</span>
              <input value={form.contactPerson} onChange={(e) => setForm((f) => ({ ...f, contactPerson: e.target.value }))} />
            </label>
            <label className="sup-field">
              <span>Phone</span>
              <input inputMode="tel" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
            </label>
          </div>
          <label className="sup-field">
            <span>Email address</span>
            <input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
          </label>
          <label className="sup-field">
            <span>Address</span>
            <textarea rows={2} value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
          </label>
          <div className="sup-field-row">
            <label className="sup-field">
              <span>TIN (optional)</span>
              <input value={form.tin} onChange={(e) => setForm((f) => ({ ...f, tin: e.target.value }))} />
            </label>
            <label className="sup-field">
              <span>Payment terms (days)</span>
              <input inputMode="numeric" placeholder="Blank = cash" value={form.defaultTermsDays} onChange={(e) => setForm((f) => ({ ...f, defaultTermsDays: e.target.value }))} />
            </label>
          </div>
          <label className="sup-field">
            <span>Credit limit (₱)</span>
            <input inputMode="decimal" placeholder="Blank = no limit" value={form.creditLimit} onChange={(e) => setForm((f) => ({ ...f, creditLimit: e.target.value }))} />
          </label>
          <label className="sup-field">
            <span>Notes</span>
            <textarea rows={2} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          </label>
        </div>
      </Modal>

      <Modal
        isOpen={isPayOpen}
        onClose={() => setIsPayOpen(false)}
        title={`Record payment from ${detail?.name ?? 'customer'}`}
        footer={
          <div className="sup-modal-actions">
            <button type="button" className="sup-btn is-ghost" onClick={() => setIsPayOpen(false)}>Cancel</button>
            <button type="button" className="sup-btn is-primary" onClick={savePayment}>Save payment</button>
          </div>
        }
      >
        <div className="sup-form">
          {payError && <div className="sup-alert" role="alert">{payError}</div>}
          <p className="sup-muted sup-small">Applied to the oldest due invoices first. Balance: {money(detail?.balance ?? 0)}.</p>
          <div className="sup-field-row">
            <label className="sup-field">
              <span>Amount received (₱) *</span>
              <input inputMode="decimal" value={payForm.amount} onChange={(e) => setPayForm((f) => ({ ...f, amount: e.target.value }))} />
            </label>
            <label className="sup-field">
              <span>Payment date</span>
              <input type="date" value={payForm.paymentDate} onChange={(e) => setPayForm((f) => ({ ...f, paymentDate: e.target.value }))} />
            </label>
          </div>
          <div className="sup-field-row">
            <label className="sup-field">
              <span>Method</span>
              <select value={payForm.method} onChange={(e) => setPayForm((f) => ({ ...f, method: e.target.value }))}>
                {Object.entries(METHODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="sup-field">
              <span>Reference / check no.</span>
              <input value={payForm.referenceNo} onChange={(e) => setPayForm((f) => ({ ...f, referenceNo: e.target.value }))} />
            </label>
          </div>
          <label className="sup-field">
            <span>Notes</span>
            <textarea rows={2} value={payForm.notes} onChange={(e) => setPayForm((f) => ({ ...f, notes: e.target.value }))} />
          </label>
        </div>
      </Modal>

      <Modal
        isOpen={isCodeOpen}
        onClose={() => setIsCodeOpen(false)}
        title={`Customer code for ${detail?.name ?? 'customer'}`}
        footer={
          <div className="sup-modal-actions">
            <button type="button" className="sup-btn is-ghost" onClick={() => setIsCodeOpen(false)}>Cancel</button>
            <button type="button" className="sup-btn is-primary" onClick={saveCode}>Save code</button>
          </div>
        }
      >
        <div className="sup-form">
          {codeError && <div className="sup-alert" role="alert">{codeError}</div>}
          <div className="sup-field">
            <span>Inventory item</span>
            <input type="search" placeholder="Search item by ID or name" value={itemSearch} onChange={(e) => setItemSearch(e.target.value)} />
            <div className="sup-pick-list" role="listbox" aria-label="Inventory items">
              {pickableItems.map((i) => (
                <button
                  type="button"
                  key={i.id}
                  role="option"
                  aria-selected={codeForm.itemId === i.id}
                  className={`sup-pick-row ${codeForm.itemId === i.id ? 'is-selected' : ''}`}
                  onClick={() => setCodeForm((f) => ({ ...f, itemId: i.id }))}
                >
                  <span className="sup-code">{i.id}</span>
                  <span>{i.name}</span>
                </button>
              ))}
            </div>
          </div>
          <label className="sup-field">
            <span>This customer's code for it *</span>
            <input value={codeForm.customerItemCode} onChange={(e) => setCodeForm((f) => ({ ...f, customerItemCode: e.target.value.toUpperCase() }))} placeholder="e.g. ABC-123" />
          </label>
        </div>
      </Modal>
    </div>
  );
};
