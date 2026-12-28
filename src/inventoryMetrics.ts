import { Item } from './types';

// Reorder figures come from the server, which works them out from the stock-out history in the database.
export interface ReorderMetric {
  totalOut: number;
  eoq: number;
  rop: number;
  reorderQty: number;
}

let metricsById = new Map<string, ReorderMetric>();

export function setReorderMetrics(list: Array<ReorderMetric & { id: string }>): void {
  metricsById = new Map(list.map(({ id, ...metric }) => [id, metric]));
}

export function getReorderMetric(item: Pick<Item, 'id'>): ReorderMetric | undefined {
  return metricsById.get(item.id);
}

// Local cost: the purchase cost (item.price) less the supplier discount in percent.
export function getLocalCost(item: { price?: number; discount?: number }): number {
  const discount = Math.min(100, Math.max(0, Number(item.discount) || 0));
  return (Number(item.price) || 0) * (1 - discount / 100);
}

// Demand is worked out from the stock-out history (units sent out), not typed in.
// Thresholds: 15 or more units is High, 4 or more is Medium, any stock-out is Low, none is Low.
export function getDemandLevel(item: { id?: string }): 'HIGH' | 'MEDIUM' | 'LOW' {
  const stockOutQty = getReorderMetric({ id: item.id ?? '' })?.totalOut ?? 0;
  if (stockOutQty >= 15) return 'HIGH';
  if (stockOutQty >= 4) return 'MEDIUM';
  return 'LOW';
}

// Total: quantity on hand times local cost. This is the stock value shown in the inventory.
export function getRop(item: Item): number {
  return getReorderMetric(item)?.rop ?? 0;
}

export function isAtReorderPoint(item: Item): boolean {
  return item.quantity < getRop(item);
}

