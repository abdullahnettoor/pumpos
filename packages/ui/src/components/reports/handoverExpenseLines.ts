import { formatMoney, formatQuantity } from '../../utils/format.js';

/** Shift and daily snapshots store fuel volume but value all stock used. */
export function handoverExpenseLines(snapshot: {
  ownUseVolume?: number;
  ownUseAmount?: number;
  drawerExpenseTotal?: number;
}) {
  const lines: { label: string; value: string }[] = [];
  const { ownUseVolume, ownUseAmount, drawerExpenseTotal } = snapshot;
  if ((ownUseVolume ?? 0) > 0 || (ownUseAmount ?? 0) > 0) {
    lines.push({
      label: 'Own use',
      value: [
        ownUseVolume != null &&
          ownUseVolume > 0 &&
          `${formatQuantity(ownUseVolume, 'L', { decimals: 3 })} fuel`,
        ownUseAmount != null && `${formatMoney(ownUseAmount)} fuel / stock`,
      ]
        .filter(Boolean)
        .join(' · '),
    });
  }
  if (drawerExpenseTotal != null && drawerExpenseTotal > 0) {
    lines.push({
      label: 'Drawer expenses posted to Office Expenses',
      value: formatMoney(drawerExpenseTotal),
    });
  }
  return lines;
}
