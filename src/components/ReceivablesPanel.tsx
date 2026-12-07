import React, { useEffect, useState } from 'react';
import { apiRequest } from '../apiClient';
import { isUrgentAlert, useReceivableAlerts } from '../useReceivableAlerts';
import { money } from '../printDocs';

interface ReceivablesSummary {
  outstanding: number;
  overdue: number;
  collectedThisMonth: number;
}

// Dashboard cards for money owed by customers, and the payments that are due or overdue.
export const ReceivablesPanel: React.FC<{ onGoToCustomers: () => void }> = ({ onGoToCustomers }) => {
  const [summary, setSummary] = useState<ReceivablesSummary | null>(null);
  const alerts = useReceivableAlerts();

  useEffect(() => {
    let active = true;
    const load = () => {
      apiRequest<ReceivablesSummary>('/receivables/summary')
        .then((data) => {
          if (active) setSummary(data);
        })
        .catch(() => {
          if (active) setSummary(null);
        });
    };
    load();
    window.addEventListener('data-changed', load);
    return () => {
      active = false;
      window.removeEventListener('data-changed', load);
    };
  }, []);

  const dueItems = alerts.filter((item) => isUrgentAlert(item));
  const overdueCount = dueItems.filter((item) => item.kind === 'INVOICE' && item.status === 'OVERDUE').length;

  return (
    <>
      <section className="dash2-kpis" aria-label="Receivables">
        <article className="dash2-kpi">
          <div className="dash2-kpi-head">
            <span className="dash2-kpi-label">Receivables outstanding</span>
          </div>
          <p className="dash2-kpi-value">{money(summary?.outstanding ?? 0)}</p>
          <p className="dash2-kpi-hint">Unpaid invoices across all customers</p>
        </article>
        <article className={`dash2-kpi${(summary?.overdue ?? 0) > 0 ? ' is-alert' : ''}`}>
          <div className="dash2-kpi-head">
            <span className="dash2-kpi-label">Overdue</span>
          </div>
          <p className="dash2-kpi-value">{money(summary?.overdue ?? 0)}</p>
          <p className="dash2-kpi-hint">{overdueCount} invoice{overdueCount === 1 ? '' : 's'} past the due date</p>
        </article>
      </section>

      {dueItems.length > 0 && (
        <section className="dash2-panel" aria-label="Payments due">
          <header className="dash2-panel-head">
            <div className="dash2-panel-titles">
              <h2 className="dash2-panel-title">
                Payments due <span className="dash2-count">{dueItems.length.toLocaleString()}</span>
              </h2>
              <p className="dash2-panel-meta">Overdue and due soon, plus customers at their credit limit</p>
            </div>
          </header>
          <div className="dash2-panel-body">
            <ul className="dash2-list dash2-list--scroll" aria-label="Payments due">
              {dueItems.map((item, index) => (
                <li key={`${item.kind}-${item.customerId}-${item.docNo ?? 'limit'}-${index}`}>
                  <button type="button" className="dash2-row-button" onClick={onGoToCustomers}>
                    <span className={`dash2-row-lead${item.kind === 'OVER_LIMIT' || item.status === 'OVERDUE' ? ' is-alert' : ''}`} aria-hidden="true">
                      <i className={`bx ${item.kind === 'OVER_LIMIT' ? 'bx-error' : 'bx-receipt'}`}></i>
                    </span>
                    <span className="dash2-row-main">
                      <span className="dash2-row-title">{item.customerName}</span>
                      <span className="dash2-row-sub">
                        {item.kind === 'INVOICE'
                          ? `${item.docNo} · ${item.status === 'OVERDUE' ? `overdue ${Math.abs(item.daysLeft ?? 0)} day(s)` : `due in ${item.daysLeft ?? 0} day(s)`}`
                          : `At or over the credit limit of ${money(item.creditLimit ?? 0)}`}
                      </span>
                    </span>
                    <span className="dash2-pill is-alert">{money(item.balance)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
    </>
  );
};
