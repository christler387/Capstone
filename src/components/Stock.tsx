import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Item, Movement, UserRole } from '../types';

// The camera scanner loads only when it is opened.
const BarcodeScanner = lazy(() => import('./BarcodeScanner').then((m) => ({ default: m.BarcodeScanner })));
import { apiRequest } from '../apiClient';
import { Modal } from './Modal';
import { getLocalCost } from '../inventoryMetrics';
import { PaperSize, getPaperSize, paperOptions, printFromApi, salesDocumentBody, setPaperSize, SalesDocument } from '../printDocs';

// What the success dialog needs after a stock-out sale is recorded.
interface RecordedSale {
  batchId: string;
  docType: 'SI' | 'DR';
  docNo: string;
  customerId: string;
  balanceAfter: number | null;
}

// The due date for a number of days from today, as YYYY-MM-DD in local time.
const dueFromTerms = (days: string) => {
  const date = new Date();
  date.setDate(date.getDate() + (Number(days) || 0));
  return date.toLocaleDateString('en-CA');
};

const formatPeso = (value: number) =>
  `₱${value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface StockProps {
  inventory: Item[];
  onAddMovement: (movement: Movement) => Promise<void> | void;
  onAddItem: (rack?: string) => void;
  stockInPrefill?: { invoice: string; supplierId: string } | null;
  onPrefillUsed?: () => void;
  selectedItemId?: string;
  // The item just saved as new: it goes on the sheet below straight away.
  newItemId?: string;
  userRole?: UserRole;
  userName?: string;
  // Every rack code in the warehouse layout. Not used by this screen; kept so the app can pass it.
  rackLocations?: string[];
}

type Tab = 'in' | 'out';
interface Line {
  itemId: string;
  qty: number;
  // Purchase price and discount typed on the stock-in sheet. They are saved with the invoice when it is recorded.
  price?: number;
  discount?: number;
}

const MAX_SUGGESTIONS = 8;

const addLine = (lines: Line[], itemId: string): Line[] =>
  lines.some((line) => line.itemId === itemId) ? lines : [...lines, { itemId, qty: 0 }];

export const Stock: React.FC<StockProps> = ({
  stockInPrefill,
  onPrefillUsed,
  inventory,
  onAddMovement,
  onAddItem,
  selectedItemId,
  newItemId,
  userName,
  userRole,
}) => {
  const [tab, setTab] = useState<Tab>('in');
  // Each tab keeps its own list, so switching tabs does not lose a half-finished sheet.
  const [sheets, setSheets] = useState<Record<Tab, Line[]>>({ in: [], out: [] });
  const [search, setSearch] = useState('');
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  useEffect(() => {
    if (!stockInPrefill) return;
    setTab('in');
    setStockInInvoice(stockInPrefill.invoice);
    setAddToExisting(true);
    setStockInSupplierId(stockInPrefill.supplierId);
    onPrefillUsed?.();
  }, [stockInPrefill]);

  // kind 'in' is the next stock-in invoice; kind 'sale' is the next stock-out reference. Two separate series.
  const loadSaleNumber = (docType: 'SI' | 'DR') =>
    apiRequest<{ invoice: string }>(`/sales/next-number?docType=${docType}`)
      .then(({ invoice }) => {
        setSuggestedSale(invoice);
        setSaleReference(invoice);
      })
      .catch(() => undefined);

  const loadSuggestedInvoice = async (kind: 'in' | 'sale', supplier = '') => {
    try {
      const query = new URLSearchParams(kind === 'sale' ? { kind: 'sale' } : supplier ? { supplier } : {});
      const { invoice } = await apiRequest<{ invoice: string }>(`/stock-in/next-invoice?${query}`);
      if (kind === 'sale') setSuggestedSale(invoice);
      else setSuggestedInvoice(invoice);
      return invoice;
    } catch {
      return '';
    }
  };

  // Fill each number with its next free one when the screen opens, unless one is already there.
  useEffect(() => {
    void loadSuggestedInvoice('in').then((invoice) => setStockInInvoice((current) => current || invoice));
    apiRequest<{ id: number; name: string; customerId: string; defaultTermsDays: number | null; isActive: boolean }[]>('/customers')
      .then((list) => setCustomers(list.filter((c) => c.isActive)))
      .catch(() => undefined);
  }, []);
  // Stock-out details: the invoice number, the customer, and each item's selling price.
  const [saleReference, setSaleReference] = useState('');
  const [stockInInvoice, setStockInInvoice] = useState('');
  // True when the sheet adds lines to an invoice from the history; a typed number is always a new invoice.
  const [addToExisting, setAddToExisting] = useState(false);
  // The next free invoice number, from the server.
  const [suggestedInvoice, setSuggestedInvoice] = useState('');
  // The next free sale reference, from its own number series.
  const [suggestedSale, setSuggestedSale] = useState('');
  // Stock out to a customer: who, which document, and on what terms.
  const [customers, setCustomers] = useState<{ id: number; customerId: string; name: string; defaultTermsDays: number | null }[]>([]);
  const [saleCustomer, setSaleCustomer] = useState('');
  // Every stock-out is a delivery receipt. It is printed on carbon paper, so it doubles as the sales invoice.
  const saleDocType = 'DR' as const;
  // The customer's saved code for each item, and what is typed on this sale for each line.
  const [customerCodes, setCustomerCodes] = useState<Record<string, string>>({});
  const [lineCodes, setLineCodes] = useState<Record<string, string>>({});
  const [salePayment, setSalePayment] = useState<'CASH' | 'TERM'>('CASH');
  const [saleTerms, setSaleTerms] = useState('');
  const [saleDue, setSaleDue] = useState('');
  const [creditWarning, setCreditWarning] = useState<string | null>(null);
  const [recordedSale, setRecordedSale] = useState<RecordedSale | null>(null);
  const [printSize, setPrintSize] = useState<PaperSize>('A4');
  const [printError, setPrintError] = useState<string | null>(null);
  useEffect(() => {
    void loadSaleNumber(saleDocType);
  }, [saleDocType]);

  // The customer's saved codes pre-fill the code boxes. Each one can still be typed over on the sale.
  useEffect(() => {
    if (!saleCustomer) {
      setCustomerCodes({});
      return;
    }
    let active = true;
    apiRequest<{ itemCodes: { itemId: string; customerItemCode: string }[] }>(`/customers/${saleCustomer}`)
      .then((detail) => {
        if (active) setCustomerCodes(Object.fromEntries(detail.itemCodes.map((c) => [c.itemId, c.customerItemCode])));
      })
      .catch(() => {
        if (active) setCustomerCodes({});
      });
    return () => {
      active = false;
    };
  }, [saleCustomer]);

  const [stockInSupplierId, setStockInSupplierId] = useState('');
  // The supplier's own invoice number for this receiving report. Optional.
  const [stockInSupplierInvoice, setStockInSupplierInvoice] = useState('');
  // Who processed the receiving report. Empty means the signed-in user.
  const [stockInProcessedBy, setStockInProcessedBy] = useState('');
  // Lines already recorded on the invoice number typed above, so the sheet reads as the whole invoice.
  const [invoiceLines, setInvoiceLines] = useState<Array<{ id: string; itemId: string; itemName: string; qty: number; unit: string }>>([]);
  // The line being dragged to a new position.
  const [dragItemId, setDragItemId] = useState<string | null>(null);
  // The item just added or chosen on stock in. It stays in the details while its quantity is empty.
  const [focusItemId, setFocusItemId] = useState<string | null>(null);
  // The order of the rows the user has dragged into. Rows not in it keep their place at the end.
  const [rowOrder, setRowOrder] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<{ id: number; name: string; supplierId: string; isActive: boolean }[]>([]);
  useEffect(() => {
    apiRequest<{ id: number; name: string; supplierId: string; isActive: boolean }[]>('/suppliers')
      .then(setSuppliers)
      .catch(() => setSuppliers([]));
  }, []);
  const [sellPrices, setSellPrices] = useState<Record<string, string>>({});
  // Discount on the selling price, in percent, typed per item.
  const [saleDiscounts, setSaleDiscounts] = useState<Record<string, string>>({});
  // The item whose selling price box has the cursor; its box shows the digits as typed.
  const [sellFocus, setSellFocus] = useState<string | null>(null);
  // Shows a selling price with thousands separators, e.g. 1234.5 becomes 1,234.5.
  const formatSellInput = (text: string | undefined): string => {
    if (!text) return '';
    const [whole, decimals] = text.split('.');
    const grouped = whole ? Number(whole).toLocaleString('en-US') : '0';
    return decimals !== undefined ? `${grouped}.${decimals}` : grouped;
  };
  // The selling price after the item's discount: the list price less its percent.
  const netSellPrice = (itemId: string): number => {
    const list = Number(sellPrices[itemId]) || 0;
    const percent = Math.min(100, Math.max(0, Number(saleDiscounts[itemId]) || 0));
    return Math.round(list * (1 - percent / 100) * 100) / 100;
  };
  // One ID per sale, so a retried save cannot record the same sale twice.
  const saleBatchId = useRef<string | null>(null);
  // Prices typed in the Cost column, by item, until they are saved on blur or Enter.
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  // Staff have the same features as admins.
  const isAdmin = true;

  // Purchase prices and discounts typed on the stock-in sheet, by item, until they are kept on the sheet line.
  // They are saved with the invoice when it is recorded, so the item's price always matches the receiving report.
  const [discountDrafts, setDiscountDrafts] = useState<Record<string, string>>({});

  const sheetLineFor = (itemId: string) => sheets.in.find((line) => line.itemId === itemId);

  const priceText = (item: Item): string => {
    if (priceDrafts[item.id] !== undefined) return priceDrafts[item.id];
    return String(sheetLineFor(item.id)?.price ?? item.price);
  };
  const discountText = (item: Item): string => {
    if (discountDrafts[item.id] !== undefined) return discountDrafts[item.id];
    const discount = sheetLineFor(item.id)?.discount ?? (Number(item.discount) || 0);
    return discount ? `${discount}%` : '';
  };

  // Keeps a purchase price typed on the sheet with its line. The item's price changes when the invoice is recorded.
  const savePrice = (item: Item) => {
    const draft = priceDrafts[item.id];
    if (draft === undefined) return;
    setPriceDrafts((prev) => { const next = { ...prev }; delete next[item.id]; return next; });
    const price = draft.trim() === '' ? 0 : Number(draft);
    if (!Number.isFinite(price) || price < 0) {
      setError('Enter a price of zero or more.');
      return;
    }
    setSheets((prev) => ({
      ...prev,
      in: prev.in.map((line) => (line.itemId === item.id ? { ...line, price: price === item.price ? undefined : price } : line)),
    }));
  };

  // Keeps a supplier discount (0 to 100 percent) typed on the sheet with its line.
  const saveDiscount = (item: Item) => {
    const draft = discountDrafts[item.id];
    if (draft === undefined) return;
    setDiscountDrafts((prev) => { const next = { ...prev }; delete next[item.id]; return next; });
    const text = draft.replace('%', '').trim();
    const discount = text === '' ? 0 : Number(text);
    if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
      setError('Enter a discount from 0 to 100.');
      return;
    }
    const current = Number(item.discount) || 0;
    setSheets((prev) => ({
      ...prev,
      in: prev.in.map((line) => (line.itemId === item.id ? { ...line, discount: discount === current ? undefined : discount } : line)),
    }));
  };
const [isRecording, setIsRecording] = useState(false);

  const isIn = tab === 'in';
  const lines = sheets[tab];
  const itemById = useMemo(() => new Map(inventory.map((item) => [item.id, item])), [inventory]);

  // Looks up the invoice number typed: the lines already on it are shown above the sheet.
  useEffect(() => {
    const invoice = stockInInvoice.trim();
    if (!isIn || !invoice) {
      setInvoiceLines([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      apiRequest<{ lines: Array<{ id: string; itemId: string; itemName: string; qty: number; unit: string }> }>(
        `/stock-in/invoice?ref=${encodeURIComponent(invoice)}`,
      )
        .then((data) => {
          if (!cancelled) setInvoiceLines(data.lines ?? []);
        })
        .catch(() => {
          if (!cancelled) setInvoiceLines([]);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [stockInInvoice, isIn]);

  // Opened from the inventory list with an item: put it on the sheet.
  useEffect(() => {
    if (!selectedItemId || !itemById.has(selectedItemId)) return;
    setSheets((prev) => ({ ...prev, [tab]: addLine(prev[tab], selectedItemId) }));
  }, [selectedItemId, tab]);

  // A new item saved from this screen goes on the current sheet. The value present when the screen opens is skipped.
  const seenNewItemId = useRef(newItemId);
  useEffect(() => {
    // Waits until the new item is in the inventory list, which can be a moment after it is saved.
    if (!newItemId || newItemId === seenNewItemId.current) return;
    if (!itemById.has(newItemId)) return;
    seenNewItemId.current = newItemId;
    // A new item goes onto the stock-in sheet, and the screen opens on stock in.
    setTab('in');
    setFocusItemId(newItemId);
    setSheets((prev) => ({ ...prev, in: addLine(prev.in, newItemId) }));
  }, [newItemId, itemById]);

  const changeTab = (next: Tab) => {
    setTab(next);
    setSearch('');
    setError(null);
    setIsScannerOpen(false);
  };

  const updateSheet = (update: (current: Line[]) => Line[]) => {
    setError(null);
    setSheets((prev) => ({ ...prev, [tab]: update(prev[tab]) }));
  };

  const addItemToSheet = (itemId: string) => {
    setFocusItemId(itemId);
    updateSheet((current) => addLine(current, itemId));
    setSearch('');
  };

  // Several items can share a barcode, so a scan or a barcode search can add more than one.
  const addItemsToSheet = (itemIds: string[]) => {
    updateSheet((current) => itemIds.reduce((list, id) => addLine(list, id), current));
    setSearch('');
  };

  const setQty = (itemId: string, value: string) => {
    const parsed = value === '' ? 0 : Math.max(0, parseInt(value, 10) || 0);
    updateSheet((current) => current.map((line) => (line.itemId === itemId ? { ...line, qty: parsed } : line)));
  };

  // Moves a dragged row to the position of the row it is dropped on. Works for new and recorded rows.
  const moveRow = (fromKey: string, toKey: string) => {
    if (fromKey === toKey) return;
    const keys = orderedRows.map((entry) => entry.key);
    const from = keys.indexOf(fromKey);
    const to = keys.indexOf(toKey);
    if (from < 0 || to < 0) return;
    const next = [...keys];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setRowOrder(next);
  };

  const removeLine = (itemId: string) => {
    updateSheet((current) => current.filter((line) => line.itemId !== itemId));
  };

  const suggestions = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return [];
    const onSheet = new Set(lines.map((line) => line.itemId));
    return inventory
      .filter((item) => !onSheet.has(item.id) && `${item.id} ${item.name} ${item.barcode ?? ''} ${item.supplier ?? ''}`.toLowerCase().includes(query))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_SUGGESTIONS);
  }, [search, inventory, lines]);

  // Every item whose ID or barcode is exactly this code. Barcodes can be shared, so this can return several.
  const codeMatches = (value: string) => {
    const query = value.trim().toLowerCase();
    if (!query) return [];
    return inventory.filter((item) => item.id.toLowerCase() === query || (item.barcode ?? '').trim().toLowerCase() === query);
  };

  const handleSearchKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const matches = codeMatches(search);
    if (matches.length > 0) {
      addItemsToSheet(matches.map((item) => item.id));
    } else if (suggestions.length === 1) {
      addItemToSheet(suggestions[0].id);
    }
  };

  const handleScan = (value: string) => {
    const code = value.trim();
    const matches = codeMatches(code);
    if (matches.length === 0) {
      setError(`No item matches the code ${code}.`);
      return;
    }
    addItemsToSheet(matches.map((item) => item.id));
    setIsScannerOpen(false);
  };

  const rows = lines.map((line) => {
    const item = itemById.get(line.itemId);
    const onHand = item?.quantity ?? 0;
    const after = isIn ? onHand + line.qty : onHand - line.qty;
    const short = !isIn && line.qty > onHand;
    const localCost = item ? getLocalCost(item) : 0;
    const lineTotal = localCost * line.qty;
    const sellPrice = netSellPrice(line.itemId);
    const saleTotal = sellPrice * line.qty;
    const saleProfit = saleTotal - lineTotal;
    return { line, item, onHand, after, short, localCost, lineTotal, sellPrice, saleTotal, saleProfit };
  });
  const naturalRows = [
    ...invoiceLines.map((line) => ({ key: `rec:${line.id}`, kind: 'recorded' as const, line })),
    ...rows.map((row) => ({ key: `new:${row.line.itemId}`, kind: 'new' as const, row })),
  ];
  const orderIndex = new Map(rowOrder.map((key, index) => [key, index]));
  const orderedRows = [...naturalRows].sort(
    (a, b) => (orderIndex.get(a.key) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(b.key) ?? Number.MAX_SAFE_INTEGER),
  );
  const saleSalesTotal = rows.reduce((sum, row) => sum + row.saleTotal, 0);
  const saleProfitTotal = rows.reduce((sum, row) => sum + row.saleProfit, 0);

  // One stock-in row in the receiving-report layout: product ID, quantity, UOM, name, discount, purchase cost,
  // local cost, extension (quantity times local cost), location.
  const renderStockInRow = (entry: (typeof orderedRows)[number]) => {
    if (entry.kind === 'recorded') {
      const { line } = entry;
      return (
        <tr key={entry.key} className={`is-recorded ${dragItemId === entry.key ? 'is-dragging' : ''}`}>
          <td data-label="Product ID"><span className="stk-code">{line.itemId}</span> <span className="stk-item-meta">already on this invoice</span></td>
          <td className="num" data-label="Quantity">{line.qty.toLocaleString()}</td>
          <td data-label="UOM">{line.unit}</td>
          <td data-label="Product name">{line.itemName}</td>
          <td className="num" data-label="Discount">—</td>
          <td className="num" data-label="Purch. cost">—</td>
          <td className="num" data-label="Local cost">—</td>
          <td className="num" data-label="Extension">—</td>
          <td />
        </tr>
      );
    }
    const { line, item } = entry.row;
    const discount = line.discount ?? (Number(item?.discount) || 0);
    const localCost = item ? getLocalCost({ price: line.price ?? item.price, discount }) : 0;
    const extension = localCost * line.qty;
    return (
      <tr key={entry.key} className={dragItemId === entry.key ? 'is-dragging' : ''}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (dragItemId) moveRow(dragItemId, entry.key);
          setDragItemId(null);
        }}
      >
        <td data-label="Product ID">
          <span className="stk-grip" draggable title="Drag to change the order" aria-label="Drag to change the order"
            onDragStart={(event) => { event.dataTransfer.setData('text/plain', entry.key); setDragItemId(entry.key); }}
            onDragEnd={() => setDragItemId(null)}
          >
            <i className="bx bx-move-vertical" aria-hidden="true"></i>
          </span>
          <span className="stk-code">{line.itemId}</span>
        </td>
        <td className="num stk-qty-cell" data-label="Quantity">
          <input type="number" inputMode="numeric" min="1" className="stk-qty" aria-label={`Quantity for ${item?.name ?? line.itemId}`}
            value={line.qty || ''} placeholder="0" onChange={(event) => setQty(line.itemId, event.target.value)} />
        </td>
        <td data-label="UOM">{item?.unitOfMeasure || 'PCS'}</td>
        <td data-label="Product name">
          <span className="stk-item-name">{item?.name ?? 'Unknown item'}</span>
          {item?.compatibleVehicles && <span className="stk-item-meta">{item.compatibleVehicles}</span>}
        </td>
        <td className="num" data-label="Discount">
          {item && isAdmin ? (
            <input type="text" inputMode="decimal" className="stk-qty stk-price-input" aria-label={`Supplier discount for ${item.name}, percent`}
              placeholder="0%" value={discountText(item)}
              onChange={(e) => setDiscountDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
              onBlur={() => void saveDiscount(item)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          ) : (discount ? `${discount}%` : 'NET')}
        </td>
        <td className="num" data-label="Purch. cost">
          {item && isAdmin ? (
            <input type="number" min="0" step="0.01" inputMode="decimal" className="stk-qty stk-price-input" aria-label={`Purchase price for ${item.name}`}
              value={priceText(item)}
              onChange={(e) => setPriceDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
              onBlur={() => void savePrice(item)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          ) : (item ? formatPeso(item.price) : '—')}
        </td>
        <td className="num" data-label="Local cost">{item ? formatPeso(localCost) : '—'}</td>
        <td className="num inv-total" data-label="Extension">{line.qty > 0 ? formatPeso(extension) : '—'}</td>
        <td className="stk-remove-cell" data-label="">
          <button type="button" className="stk-remove" aria-label={`Remove ${item?.name ?? line.itemId}`} title="Remove from sheet"
            onClick={() => removeLine(line.itemId)}>
            <i className="bx bx-x" aria-hidden="true"></i>
          </button>
        </td>
      </tr>
    );
  };

  const totalUnits = lines.reduce((sum, line) => sum + line.qty, 0);
  const totalValue = rows.reduce((sum, row) => sum + row.lineTotal, 0);
  const shortRows = rows.filter((row) => row.short);

  const requestRecord = () => {
    setError(null);
    if (lines.length === 0) {
      setError('Add at least one item to the sheet.');
      return;
    }
    if (lines.some((line) => line.qty <= 0)) {
      setError('Enter a quantity for every item.');
      return;
    }
    if (isIn && !stockInInvoice.trim()) {
      setError('Enter our ref, the receiving report number.');
      return;
    }
    if (!isIn) {
      if (!saleReference.trim()) {
        setError('Enter the invoice or reference number.');
        return;
      }
      const noPrice = rows.find((row) => !(row.sellPrice > 0));
      if (noPrice) {
        setError(`Enter the selling price for ${noPrice.item?.name ?? noPrice.line.itemId}.`);
        return;
      }
      const overStock = rows.find((row) => row.line.qty > row.onHand);
      if (overStock) {
        setError(`Only ${overStock.onHand} unit(s) of ${overStock.item?.name ?? overStock.line.itemId} are on hand.`);
        return;
      }
      saleBatchId.current = saleBatchId.current ?? crypto.randomUUID();
    }
    setIsConfirmOpen(true);
  };

  // Records a stock-out sale. The stock deduction, the stock card line and the sale are saved together on the server.
  const confirmSale = async (overrideCreditLimit = false) => {
    if (isRecording) return;
    setIsRecording(true);
    setError(null);
    try {
      const onTerms = Boolean(saleCustomer) && salePayment === 'TERM';
      const docNoSent = saleReference.trim();
      const docTypeSent = saleDocType;
      const customerSent = saleCustomer;
      const saved = await apiRequest<{ id: string }>('/sales', {
        method: 'POST',
        body: JSON.stringify({
          batchId: saleBatchId.current,
          reference: saleReference.trim(),
          lines: lines.map((line) => ({
            itemId: line.itemId,
            quantity: line.qty,
            unitPrice: netSellPrice(line.itemId),
            customerCode: (lineCodes[line.itemId] ?? customerCodes[line.itemId] ?? '').trim() || undefined,
          })),
          customerId: saleCustomer ? Number(saleCustomer) : null,
          docType: saleDocType,
          paymentType: onTerms ? 'TERM' : 'CASH',
          termsDays: onTerms && saleTerms ? Number(saleTerms) : undefined,
          dueDate: onTerms && saleDue ? saleDue : undefined,
          overrideCreditLimit,
        }),
      });
      setSaleCustomer('');
      setSalePayment('CASH');
      setSaleTerms('');
      setSaleDue('');
      setLineCodes({});
      saleBatchId.current = null;
      setSheets((prev) => ({ ...prev, out: [] }));
      setSellPrices({});
      setSaleDiscounts({});
      void loadSaleNumber(saleDocType);
      setIsConfirmOpen(false);
      setPrintError(null);
      setPrintSize(getPaperSize(docTypeSent));
      setRecordedSale({ batchId: saved.id, docType: docTypeSent, docNo: docNoSent, customerId: customerSent, balanceAfter: null });
      if (customerSent) {
        apiRequest<{ balance: number }>(`/customers/${customerSent}`)
          .then((detail) => setRecordedSale((prev) => (prev && prev.batchId === saved.id ? { ...prev, balanceAfter: detail.balance } : prev)))
          .catch(() => {
            // The balance line is extra information; the sale is already saved.
          });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not record the sale.';
      if (message.startsWith('Credit limit exceeded')) setCreditWarning(message);
      else setError(message);
      setIsConfirmOpen(false);
    } finally {
      setIsRecording(false);
    }
  };

  const confirmRecord = async () => {
    if (isRecording) return;
    setIsRecording(true);
    setError(null);
    const recordingTab = tab;
    const activeUserName = userName || sessionStorage.getItem('skyrun_session_user') || 'Warehouse Staff';
    const pending = [...sheets[recordingTab]];
    // Stock in is recorded as one invoice, in one request: every line is saved, or none is.
    if (recordingTab === 'in') {
      try {
        await apiRequest('/movements/batch', {
          method: 'POST',
          body: JSON.stringify({
            reference: stockInInvoice.trim(),
            supplierId: stockInSupplierId ? Number(stockInSupplierId) : null,
            supplierInvoiceNo: stockInSupplierInvoice.trim(),
            processedBy: stockInProcessedBy.trim() || activeUserName,
            addToExisting,
            lines: pending.map((line) => ({ itemId: line.itemId, qty: line.qty, price: line.price, discount: line.discount })),
          }),
        });
        setSheets((prev) => ({ ...prev, in: [] }));
        setStockInSupplierId('');
        setStockInSupplierInvoice('');
        setStockInProcessedBy('');
        setAddToExisting(false);
        setIsConfirmOpen(false);
        setStockInInvoice(await loadSuggestedInvoice('in', stockInSupplierId));
      } catch (recordError) {
        setError(recordError instanceof Error ? recordError.message : 'Could not record the stock in.');
        setIsConfirmOpen(false);
      } finally {
        setIsRecording(false);
      }
      return;
    }
    let done = 0;
    try {
      for (const line of pending) {
        const movement: Movement = {
          // Unique per record, so two people recording at the same moment never share an ID.
          id: `MOV-${crypto.randomUUID()}`,
          itemId: line.itemId,
          type: 'OUT',
          qty: line.qty,
          date: new Date().toISOString().split('T')[0],
          timestamp: Date.now(),
          createdBy: activeUserName,
          reference: saleReference.trim(),
          supplierId: null,
        };
        await onAddMovement(movement);
        done += 1;
        // Remove each line as soon as it is saved, so a failure later leaves only the unsaved ones.
        setSheets((prev) => ({
          ...prev,
          [recordingTab]: prev[recordingTab].filter((item) => item.itemId !== line.itemId),
        }));
      }
      setIsConfirmOpen(false);
    } catch (recordError) {
      const message = recordError instanceof Error ? recordError.message : 'Could not record the movement.';
      setError(`Saved ${done} of ${pending.length}. ${message} The items not yet saved are still on the sheet.`);
      setIsConfirmOpen(false);
    } finally {
      setIsRecording(false);
    }
  };

  const clearSheet = () => {
    setError(null);
    setSheets((prev) => ({ ...prev, [tab]: [] }));
  };

  const canAddNewItem = isIn;
  const title = isIn ? 'Stock in' : 'Stock out';
  const subtitle = isIn
    ? 'Record units received. Each line adds to the item’s stock on hand.'
    : 'Record units that left the warehouse. Each line is deducted from stock on hand.';

  return (
    <div className="content-section stk">
      <div className="stk-tabs" role="tablist" aria-label="Stock movement">
        <button
          type="button"
          role="tab"
          aria-selected={isIn}
          className={`stk-tab ${isIn ? 'is-active' : ''}`}
          onClick={() => changeTab('in')}
        >
          <i className="bx bx-log-in" aria-hidden="true"></i> Stock in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={!isIn}
          className={`stk-tab ${!isIn ? 'is-active' : ''}`}
          onClick={() => changeTab('out')}
        >
          <i className="bx bx-log-out" aria-hidden="true"></i> Stock out
        </button>
      </div>

      <section className="stk-sheet" aria-labelledby="stk-title">
        <header className="stk-head">
          <div>
            <h2 id="stk-title" className="stk-title">{title}</h2>
            <p className="stk-subtitle">{subtitle}</p>
          </div>
          <button
            type="button"
            className={`stk-scan ${isScannerOpen ? 'is-active' : ''}`}
            onClick={() => setIsScannerOpen((open) => !open)}
          >
            <i className={`bx ${isScannerOpen ? 'bx-x' : 'bx-barcode-reader'}`} aria-hidden="true"></i>
            {isScannerOpen ? 'Close scanner' : 'Scan barcode'}
          </button>
        </header>

        {isScannerOpen && (
          <div className="stk-scanner">
            <Suspense fallback={null}>
              <BarcodeScanner onScanSuccess={handleScan} />
            </Suspense>
          </div>
        )}

        <div className="stk-add">
          <label className="stk-add-label" htmlFor={`stk-search-${tab}`}>Add item</label>
          <div className="stk-search">
            <i className="bx bx-search" aria-hidden="true"></i>
            <input
              id={`stk-search-${tab}`}
              type="search"
              className="stk-search-input"
              placeholder="Type an item ID or name, then press Enter"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={handleSearchKey}
              autoComplete="off"
            />
          </div>
          {search.trim() && (
            <div className="stk-suggest" role="listbox" aria-label="Matching items">
              {canAddNewItem && (
                <button type="button" className="stk-suggest-row is-add" onClick={() => { setSearch(''); onAddItem(); }}>
                  <i className="bx bx-plus" aria-hidden="true"></i> Add a new item
                </button>
              )}
              {suggestions.map((item) => (
                <button type="button" key={item.id} className="stk-suggest-row" onClick={() => addItemToSheet(item.id)}>
                  <span className="stk-code">{item.id}</span>
                  <span className="stk-suggest-name">{item.name}</span>
                  <span className="stk-suggest-stock">
                    {item.supplier ? `${item.supplier} · ` : ''}{item.quantity.toLocaleString()} on hand
                  </span>
                </button>
              ))}
              {suggestions.length === 0 && !canAddNewItem && (
                <p className="stk-suggest-empty">No matching items.</p>
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="stk-alert" role="alert">
            <i className="bx bx-error-circle" aria-hidden="true"></i>
            <span>{error}</span>
          </div>
        )}

        {isIn && (
          <div className="stk-sale-fields">
            <label className="stk-sale-field">
              <span>Our ref <em>*</em></span>
              <input
                value={stockInInvoice}
                onChange={(e) => {
                  setStockInInvoice(e.target.value);
                  setAddToExisting(false);
                }}
                placeholder="e.g. RR00000001"
                maxLength={64}
              />
              {suggestedInvoice && (
                <span style={{ display: 'block', marginTop: 4, fontSize: '0.75rem', color: 'var(--ink-faint)' }}>
                  Next free number: {suggestedInvoice}
                </span>
              )}
            </label>
            <label className="stk-sale-field">
              <span>Supplier <em>optional</em></span>
              <select
                value={stockInSupplierId}
                onChange={(e) => {
                  const supplier = e.target.value;
                  setStockInSupplierId(supplier);
                }}
              >
                <option value="">No supplier</option>
                {suppliers.filter((sup) => sup.isActive).map((sup) => (
                  <option key={sup.id} value={sup.id}>{sup.name} ({sup.supplierId})</option>
                ))}
              </select>
            </label>
            <label className="stk-sale-field">
              <span>Your ref <em>optional</em></span>
              <input
                value={stockInSupplierInvoice}
                onChange={(e) => setStockInSupplierInvoice(e.target.value)}
                placeholder="Type anything, e.g. the supplier's invoice no."
                maxLength={64}
              />
            </label>
            <label className="stk-sale-field">
              <span>Processed by <em>optional</em></span>
              <input
                value={stockInProcessedBy}
                onChange={(e) => setStockInProcessedBy(e.target.value)}
                placeholder={userName || 'Your name'}
                maxLength={64}
              />
            </label>
          </div>
        )}

        {!isIn && (
          <div className="stk-sale-fields">
            <label className="stk-sale-field">
              <span>Customer</span>
              <select
                value={saleCustomer}
                onChange={(e) => {
                  const id = e.target.value;
                  const c = customers.find((x) => String(x.id) === id);
                  setSaleCustomer(id);
                  setSalePayment(c?.defaultTermsDays ? 'TERM' : 'CASH');
                  setSaleTerms(c?.defaultTermsDays ? String(c.defaultTermsDays) : '');
                  setSaleDue('');
                  setLineCodes({});
                }}
              >
                <option value="">Walk-in / cash customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.customerId})</option>
                ))}
              </select>
            </label>
            {saleCustomer && (
              <label className="stk-sale-field">
                <span>Payment</span>
                <select value={salePayment} onChange={(e) => setSalePayment(e.target.value as 'CASH' | 'TERM')}>
                  <option value="CASH">Cash</option>
                  <option value="TERM">Credit / terms</option>
                </select>
              </label>
            )}
            {saleCustomer && salePayment === 'TERM' && (
              <>
                <label className="stk-sale-field">
                  <span>Terms (days)</span>
                  <input inputMode="numeric" value={saleTerms} onChange={(e) => setSaleTerms(e.target.value.replace(/\D/g, ''))} />
                </label>
                <label className="stk-sale-field">
                  <span>Due date</span>
                  <input
                    type="date"
                    value={saleDue || dueFromTerms(saleTerms)}
                    onChange={(e) => setSaleDue(e.target.value)}
                  />
                </label>
              </>
            )}
            <label className="stk-sale-field">
              <span>{saleDocType === 'DR' ? 'Delivery no.' : 'Invoice no.'} <em>*</em></span>
              <input value={saleReference} onChange={(e) => setSaleReference(e.target.value)} placeholder="e.g. INV-0001" maxLength={64} />
              {suggestedSale && (
                <span style={{ display: 'block', marginTop: 4, fontSize: '0.75rem', color: 'var(--ink-faint)' }}>
                  Next free number: {suggestedSale}
                </span>
              )}
            </label>
          </div>
        )}

        {isIn && invoiceLines.length > 0 && (
          <div className="stk-invoice-lines">
            <p className="stk-hint">
              Already on invoice {stockInInvoice.trim()}: {invoiceLines.length} line{invoiceLines.length === 1 ? '' : 's'}, 
              {invoiceLines.reduce((sum, line) => sum + line.qty, 0).toLocaleString()} units
            </p>
            {!addToExisting && (
              <p className="stk-hint">This number is already used. Choose another number, or add to this invoice from Stock in history.</p>
            )}
          </div>
        )}
        {isIn && (
          <div className="stk-items-title">
            <span>Item details</span>
            <span className="stk-items-count">{lines.length.toLocaleString()} {lines.length === 1 ? 'item' : 'items'}</span>
          </div>
        )}
        <div className="stk-table-wrap">
          <table className={`stk-table stack-phone${isIn ? ' is-receiving' : ''}`}>
            <thead>
              {isIn ? (
                <tr>
                <th scope="col">Product ID</th>
                <th scope="col" className="num">Quantity</th>
                <th scope="col">UOM</th>
                <th scope="col">Product name</th>
                <th scope="col" className="num">Discount</th>
                <th scope="col" className="num">Purch. cost</th>
                <th scope="col" className="num">Local cost</th>
                <th scope="col" className="num">Extension</th>
                <th scope="col" aria-label="Remove line" />
              </tr>
              ) : (
                <tr>
                <th scope="col">Item</th>
                <th scope="col" className="num">On hand</th>
                <th scope="col" className="num">{isIn ? 'Add' : 'Deduct'}</th>
                <th scope="col" className="num">Local cost</th>
                {isIn ? (
                  <th scope="col" className="num">Total</th>
                ) : (
                  <>
                    <th scope="col" className="num">Selling price</th>
                    <th scope="col" className="num">Disc.</th>
                    <th scope="col" className="num">Sales</th>
                    <th scope="col" className="num">Profit</th>
                  </>
                )}
                {!isIn && saleCustomer && <th scope="col">Customer code</th>}
                <th scope="col" className="num">After</th>
                <th scope="col" aria-label="Remove line" />
              </tr>
              )}
            </thead>
            <tbody>
              {orderedRows.length === 0 && (
                <tr>
                  <td colSpan={10} className="stk-empty">
                    No items yet. Search for an item above or scan its barcode.
                  </td>
                </tr>
              )}
              {orderedRows.map((entry) => {
                if (isIn && entry.kind === 'new' && entry.row.line.qty <= 0 && entry.row.line.itemId !== focusItemId) {
                  return null;
                }
                if (isIn) {
                  return renderStockInRow(entry);
                }
                if (entry.kind === 'recorded') {
                  const { line } = entry;
                  return (
                    <tr
                      key={entry.key}
                      className={`is-recorded ${dragItemId === entry.key ? 'is-dragging' : ''}`}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        event.preventDefault();
                        if (dragItemId) moveRow(dragItemId, entry.key);
                        setDragItemId(null);
                      }}
                    >
                      <td data-label="Item">
                        <span
                          className="stk-grip"
                          draggable
                          title="Drag to change the order"
                          aria-label="Drag to change the order"
                          onDragStart={(event) => {
                            event.dataTransfer.setData('text/plain', entry.key);
                            setDragItemId(entry.key);
                          }}
                          onDragEnd={() => setDragItemId(null)}
                        >
                          <i className="bx bx-move-vertical" aria-hidden="true"></i>
                        </span>
                        <span className="stk-item-name">{line.itemName}</span>
                        <span className="stk-item-meta">
                          <span className="stk-code">{line.itemId}</span>
                          <span> · already recorded on this invoice</span>
                        </span>
                      </td>
                      <td className="num" data-label="On hand">—</td>
                      <td className="num" data-label="Add">{line.qty.toLocaleString()} {line.unit}</td>
                      <td className="num" data-label="Cost">—</td>
                      <td className="num" data-label="Total">—</td>
                      <td className="num" data-label="After">—</td>
                      <td />
                    </tr>
                  );
                }
                const { line, item, onHand, after, short, localCost, lineTotal, sellPrice, saleTotal, saleProfit } = entry.row;
                return (
                  <tr
                    key={entry.key}
                    className={`${short ? 'is-short' : ''} ${dragItemId === entry.key ? 'is-dragging' : ''}`}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (dragItemId) moveRow(dragItemId, entry.key);
                      setDragItemId(null);
                    }}
                  >
                    <td data-label="Item">
                      <span
                        className="stk-grip"
                        draggable
                        title="Drag to change the order"
                        aria-label="Drag to change the order"
                        onDragStart={(event) => {
                          event.dataTransfer.setData('text/plain', entry.key);
                          setDragItemId(entry.key);
                        }}
                        onDragEnd={() => setDragItemId(null)}
                      >
                        <i className="bx bx-move-vertical" aria-hidden="true"></i>
                      </span>
                      <span className="stk-item-name">{item?.name ?? 'Unknown item'}</span>
                      <span className="stk-item-meta">
                        <span className="stk-code">{line.itemId}</span>
                        {item?.compatibleVehicles && <span> · {item.compatibleVehicles}</span>}
                        {item?.supplier && <span> · {item.supplier}</span>}
                      </span>
                    </td>
                    <td className="num" data-label="On hand">
                      {onHand.toLocaleString()} <span className="inv-uom">{item?.unitOfMeasure || 'PCS'}</span>
                    </td>
                    <td className="num stk-qty-cell" data-label={isIn ? 'Add' : 'Deduct'}>
                      <input
                        type="number"
                        inputMode="numeric"
                        min="1"
                        className="stk-qty"
                        aria-label={`Quantity for ${item?.name ?? line.itemId}`}
                        value={line.qty || ''}
                        placeholder="0"
                        onChange={(event) => setQty(line.itemId, event.target.value)}
                      />
                    </td>
                    <td className="num" data-label="Cost">
                      {item ? (
                        <div className="inv-cost">
                          {isAdmin && isIn ? (
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              inputMode="decimal"
                              className="stk-qty stk-price-input"
                              aria-label={`Purchase price for ${item.name}`}
                              value={priceText(item)}
                              onChange={(e) => setPriceDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                              onBlur={() => void savePrice(item)}
                              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                            />
                          ) : (
                            <span className="inv-cost-main">{formatPeso(isIn ? item.price : localCost)}</span>
                          )}
                          {isAdmin && isIn && (
                            <input
                              type="text"
                              inputMode="decimal"
                              className="stk-qty stk-price-input"
                              aria-label={`Supplier discount for ${item.name}, percent`}
                              placeholder="0%"
                              value={discountText(item)}
                              onChange={(e) => setDiscountDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                              onBlur={() => void saveDiscount(item)}
                              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                            />
                          )}
                          {/* Local cost is shown only on stock out. Stock in shows the purchase price and discount. */}

                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    {isIn ? (
                      <td className="num inv-total" data-label="Total">{line.qty > 0 ? formatPeso(lineTotal) : '—'}</td>
                    ) : (
                      <>
                        <td className="num" data-label="Selling price">
                          <input
                            type="text"
                            inputMode="decimal"
                            className="stk-qty stk-price-input stk-sell-input"
                            aria-label={`Selling price for ${item?.name ?? line.itemId}`}
                            placeholder="0.00"
                            value={sellFocus === line.itemId ? (sellPrices[line.itemId] ?? '') : formatSellInput(sellPrices[line.itemId])}
                            onFocus={() => setSellFocus(line.itemId)}
                            onBlur={() => setSellFocus(null)}
                            onChange={(e) => {
                              // Digits and at most one decimal point, with two decimals. Commas are added when the box is not being typed in.
                              const raw = e.target.value.replace(/,/g, '');
                              if (/^\d*\.?\d{0,2}$/.test(raw)) setSellPrices((prev) => ({ ...prev, [line.itemId]: raw }));
                            }}
                          />
                        </td>
                        <td className="num" data-label="Disc.">
                          <span className="stk-sell-disc">
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="0.01"
                              inputMode="decimal"
                              className="stk-qty stk-disc-input"
                              aria-label={`Discount on the selling price for ${item?.name ?? line.itemId}, percent`}
                              placeholder="0"
                              value={saleDiscounts[line.itemId] ?? ''}
                              onChange={(e) => {
                                // A discount cannot pass 100 percent.
                                const raw = e.target.value;
                                const capped = raw !== '' && Number(raw) > 100 ? '100' : raw;
                                setSaleDiscounts((prev) => ({ ...prev, [line.itemId]: capped }));
                              }}
                            />
                            %
                          </span>
                          {sellPrice > 0 && sellPrice !== (Number(sellPrices[line.itemId]) || 0) && (
                            <span className="stk-net-hint">Net {formatPeso(sellPrice)}</span>
                          )}
                        </td>
<td className="num inv-total" data-label="Sales">{sellPrice > 0 && line.qty > 0 ? formatPeso(saleTotal) : '—'}</td>
                        <td className={`num ${saleProfit < 0 ? 'stk-loss' : ''}`} data-label="Profit">
                          {sellPrice > 0 && line.qty > 0 ? formatPeso(saleProfit) : '—'}
                        </td>
                      </>
                    )}
                    {!isIn && saleCustomer && (
                      <td data-label="Customer code">
                        <input
                          className="stk-code-input"
                          aria-label={`Customer's code for ${item?.name ?? line.itemId}`}
                          placeholder="Their code"
                          maxLength={64}
                          value={lineCodes[line.itemId] ?? customerCodes[line.itemId] ?? ''}
                          onChange={(event) => setLineCodes((prev) => ({ ...prev, [line.itemId]: event.target.value }))}
                        />
                      </td>
                    )}
                    <td className="num" data-label="After">
                      {line.qty > 0 ? (
                        <span className={short ? 'stk-after is-short' : 'stk-after'}>{after.toLocaleString()}</span>
                      ) : (
                        <span className="stk-after is-idle">—</span>
                      )}
                    </td>
                    <td className="stk-remove-cell" data-label="">
                      <button
                        type="button"
                        className="stk-remove"
                        aria-label={`Remove ${item?.name ?? line.itemId}`}
                        title="Remove from sheet"
                        onClick={() => removeLine(line.itemId)}
                      >
                        <i className="bx bx-x" aria-hidden="true"></i>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <footer className="stk-foot">
          <div className="stk-totals">
            <span>Items <strong>{lines.length.toLocaleString()}</strong></span>
            <span>Units <strong>{totalUnits.toLocaleString()}</strong></span>
            {isIn ? (
              <span>Value <strong>{formatPeso(totalValue)}</strong></span>
            ) : (
              <>
                <span>Sales <strong>{formatPeso(saleSalesTotal)}</strong></span>
                <span>Gross profit <strong>{formatPeso(saleProfitTotal)}</strong></span>
              </>
            )}
            {shortRows.length > 0 && (
              <span className="stk-totals-warning">
                <i className="bx bx-error" aria-hidden="true"></i>
                {shortRows.length} over stock
              </span>
            )}
          </div>
          <div className="stk-foot-actions">
            <button type="button" className="stk-btn is-ghost" onClick={clearSheet} disabled={lines.length === 0 || isRecording}>
              Clear
            </button>
            <button
              type="button"
              className={`stk-btn ${isIn ? 'is-primary' : 'is-danger'}`}
              onClick={requestRecord}
              disabled={lines.length === 0 || isRecording}
            >
              {isIn ? 'Record stock in' : 'Record sale'}
            </button>
          </div>
        </footer>
      </section>


      <Modal
        isOpen={recordedSale !== null}
        onClose={() => setRecordedSale(null)}
        title="Sale recorded"
        footer={
          <div className="stk-modal-actions">
            <button type="button" className="stk-btn is-ghost" onClick={() => setRecordedSale(null)}>New sale</button>
            {recordedSale && (
              <button
                type="button"
                className="stk-btn is-primary"
                onClick={() => {
                  const sale = recordedSale;
                  setPrintError(null);
                  printFromApi<SalesDocument>(
                    sale.docType,
                    `/documents/sales/${encodeURIComponent(sale.batchId)}`,
                    sale.docNo,
                    (doc) => salesDocumentBody(doc),
                    printSize,
                  ).catch((err: Error) => setPrintError(err.message));
                  setPaperSize(sale.docType, printSize);
                }}
              >
                <i className="bx bx-printer" aria-hidden="true"></i> Print
              </button>
            )}
          </div>
        }
      >
        {recordedSale && (
          <>
            <p className="stk-modal-summary">
              {recordedSale.docType === 'DR' ? 'Delivery receipt' : 'Sales invoice'} <strong>{recordedSale.docNo}</strong> is saved.
            </p>
            {recordedSale.customerId && recordedSale.balanceAfter !== null && (
              <p className="stk-modal-summary">
                Customer balance after this sale: <strong>₱{recordedSale.balanceAfter.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </p>
            )}
            <label className="stk-field">
              <span>Paper</span>
              <select
                value={printSize}
                onChange={(e) => {
                  const next = e.target.value as PaperSize;
                  setPrintSize(next);
                  setPaperSize(recordedSale.docType, next);
                }}
              >
                {paperOptions(recordedSale.docType).map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            {printError && <p className="stk-modal-warning" role="alert">{printError}</p>}
          </>
        )}
      </Modal>

      <Modal
        isOpen={creditWarning !== null}
        onClose={() => setCreditWarning(null)}
        title="Credit limit"
        footer={
          <div className="stk-modal-actions">
            <button type="button" className="stk-btn is-ghost" onClick={() => setCreditWarning(null)}>Cancel</button>
            {userRole === 'admin' && (
              <button type="button" className="stk-btn is-danger" onClick={() => { setCreditWarning(null); void confirmSale(true); }}>
                Proceed anyway
              </button>
            )}
          </div>
        }
      >
        <p className="stk-modal-warning">{creditWarning}</p>
        {userRole !== 'admin' && <p className="stk-modal-summary">Only an admin can allow a sale over the limit. Ask an admin to record it.</p>}
      </Modal>

      <Modal
        isOpen={isConfirmOpen}
        onClose={() => setIsConfirmOpen(false)}
        title={`Confirm stock ${isIn ? 'in' : 'out'}`}
        footer={
          <div className="stk-modal-actions">
            <button type="button" className="stk-btn is-ghost" onClick={() => setIsConfirmOpen(false)} disabled={isRecording}>
              Cancel
            </button>
            <button
              type="button"
              className={`stk-btn ${isIn ? 'is-primary' : 'is-danger'}`}
              onClick={isIn ? confirmRecord : () => confirmSale(false)}
              disabled={isRecording}
            >
              {isRecording ? 'Recording…' : isIn ? 'Confirm' : 'Record sale'}
            </button>
          </div>
        }
      >
        <p className="stk-modal-summary">
          {lines.length} item{lines.length === 1 ? '' : 's'}, {totalUnits.toLocaleString()} unit{totalUnits === 1 ? '' : 's'} {isIn ? 'into' : 'out of'} stock.
        </p>
        {shortRows.length > 0 && (
          <p className="stk-modal-warning">
            <i className="bx bx-error" aria-hidden="true"></i>
            {shortRows.length === 1 ? 'One item' : `${shortRows.length} items`} will go below zero on hand after this change.
          </p>
        )}
        <ul className="stk-modal-list">
          {rows.map(({ line, item, onHand, after, short }) => (
            <li key={line.itemId} className={short ? 'is-short' : ''}>
              <span className="stk-item-name">{item?.name ?? line.itemId}</span>
              <span className="stk-modal-qty">
                {isIn ? '+' : '−'}{line.qty.toLocaleString()} · {onHand.toLocaleString()} → {after.toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
};
