import { useEffect, useState } from 'react';
import { apiRequest } from './apiClient';

// One receivables alert as the server returns it: an invoice that is overdue or due soon, or a customer at their credit limit.
export interface ReceivableAlert {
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

// The alerts that need attention now. Paid invoices and invoices outside the reminder window are left out.
export const isUrgentAlert = (item: ReceivableAlert) =>
  item.kind === 'OVER_LIMIT' || (item.kind === 'INVOICE' && (item.status === 'OVERDUE' || item.status === 'DUE_SOON'));

// Loads the urgent receivables alerts, and loads them again whenever the data changes elsewhere in the app.
export function useReceivableAlerts(): ReceivableAlert[] {
  const [items, setItems] = useState<ReceivableAlert[]>([]);

  useEffect(() => {
    let active = true;
    const load = () => {
      apiRequest<{ items: ReceivableAlert[] }>('/receivables/alerts')
        .then((data) => {
          if (active) setItems(data.items.filter(isUrgentAlert));
        })
        .catch(() => {
          if (active) setItems([]);
        });
    };
    load();
    window.addEventListener('data-changed', load);
    return () => {
      active = false;
      window.removeEventListener('data-changed', load);
    };
  }, []);

  return items;
}
