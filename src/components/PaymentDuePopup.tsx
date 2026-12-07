import React, { useEffect, useState } from 'react';
import { apiRequest } from '../apiClient';
import { Modal } from './Modal';

// Shows the invoices that are overdue or due soon, and customers over their credit limit, when the app opens.
// "Remind me later" hides it for one hour; "Dismiss for today" hides it until local midnight.
const SNOOZE_KEY = 'skyrun_payment_popup_snooze';
const HOUR_MS = 60 * 60 * 1000;

interface AlertItem {
  kind: 'INVOICE' | 'OVER_LIMIT';
  customerId: number;
  customerName: string;
  docNo?: string;
  dueDate?: string;
  daysLeft?: number;
  balance: number;
  status?: 'OVERDUE' | 'DUE_SOON';
  creditLimit?: number;
}

interface AlertsResponse {
  reminderDays: number;
  items: AlertItem[];
}

const money = (value: number) => `₱${value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function readSnoozeUntil(): number {
  try {
    const value = JSON.parse(localStorage.getItem(SNOOZE_KEY) || '{}') as { until?: number };
    return typeof value.until === 'number' ? value.until : 0;
  } catch {
    return 0;
  }
}

function snooze(until: number) {
  try {
    localStorage.setItem(SNOOZE_KEY, JSON.stringify({ until }));
  } catch {
    // Storage can be blocked. The pop-up then returns on the next open, which is harmless.
  }
}

function endOfToday(): number {
  const end = new Date();
  end.setHours(24, 0, 0, 0);
  return end.getTime();
}

export const PaymentDuePopup: React.FC<{ enabled: boolean; onOpenCustomers: () => void }> = ({ enabled, onOpenCustomers }) => {
  const [items, setItems] = useState<AlertItem[]>([]);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    if (Date.now() < readSnoozeUntil()) return;
    let active = true;
    apiRequest<AlertsResponse>('/receivables/alerts')
      .then((data) => {
        if (!active) return;
        const relevant = data.items.filter(
          (item) => item.kind === 'OVER_LIMIT' || (item.kind === 'INVOICE' && (item.status === 'OVERDUE' || item.status === 'DUE_SOON')),
        );
        setItems(relevant);
        setIsOpen(relevant.length > 0);
      })
      .catch(() => {
        // The alerts are a reminder, not a requirement. If they cannot be loaded the app still works.
      });
    return () => {
      active = false;
    };
  }, [enabled]);

  const remindLater = () => {
    snooze(Date.now() + HOUR_MS);
    setIsOpen(false);
  };

  const dismissToday = () => {
    snooze(endOfToday());
    setIsOpen(false);
  };

  const openCustomers = () => {
    setIsOpen(false);
    onOpenCustomers();
  };

  const overdueCount = items.filter((item) => item.kind === 'INVOICE' && item.status === 'OVERDUE').length;

  return (
    <Modal
      isOpen={isOpen}
      onClose={remindLater}
      title="Payments due"
      footer={
        <div className="sup-modal-actions">
          <button type="button" className="sup-btn is-ghost" onClick={dismissToday}>Dismiss for today</button>
          <button type="button" className="sup-btn is-ghost" onClick={remindLater}>Remind me later</button>
          <button type="button" className="sup-btn is-primary" onClick={openCustomers}>Open Customers</button>
        </div>
      }
    >
      <p className="sup-subtitle">
        {overdueCount > 0 ? `${overdueCount} invoice${overdueCount === 1 ? ' is' : 's are'} overdue. ` : ''}
        Invoices due soon and customers at their credit limit are listed below.
      </p>
      <ul className="cus-due-list">
        {items.map((item, index) => (
          <li key={`${item.kind}-${item.customerId}-${item.docNo ?? 'limit'}-${index}`} className="cus-due-item">
            {item.kind === 'INVOICE' ? (
              <>
                <span>
                  <strong>{item.customerName}</strong> · {item.docNo}
                  <span className="sup-muted sup-small"> due {item.dueDate}</span>
                </span>
                <span className="cus-due-meta">
                  <span className={`sup-status cus-status-${item.status?.toLowerCase()}`}>
                    {item.status === 'OVERDUE' ? `Overdue ${Math.abs(item.daysLeft ?? 0)} day(s)` : `Due in ${item.daysLeft ?? 0} day(s)`}
                  </span>
                  <strong>{money(item.balance)}</strong>
                </span>
              </>
            ) : (
              <>
                <span>
                  <strong>{item.customerName}</strong>
                  <span className="sup-muted sup-small"> at or over the credit limit of {money(item.creditLimit ?? 0)}</span>
                </span>
                <span className="cus-due-meta">
                  <span className="sup-status cus-status-overdue">Over limit</span>
                  <strong>{money(item.balance)}</strong>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </Modal>
  );
};
