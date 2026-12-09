import type {
  DailyDebtorRow,
  DailyDebtorsPayablesData,
  DailyPayableRow,
} from '../dailyDebtorsPayablesDoc.js';
import type { DebtorBucket } from '../debtorsAgeingDoc.js';
import { CUSTOMERS, OCT_DAYS, PERIOD, r2 } from './common.js';
import {
  AS_OF,
  COLLECTIONS,
  CREDIT_DAYS,
  CREDIT_SALES,
  addDays,
  daysBetween,
  openBills,
} from './debtorsAgeingSample.js';
import { CREDITORS_AGEING_SAMPLE, PAYMENTS, PURCHASES } from './creditorsAgeingSample.js';

const MONTH_START = '2026-10-01';
const YESTERDAY = '2026-10-30';

const customerBalanceUpTo = (customer: string, upTo: string, inclusive = true) => {
  const cmp = (d: string) => (inclusive ? d <= upTo : d < upTo);
  const sales = CREDIT_SALES.filter((s) => s.customer === customer && cmp(s.date)).reduce(
    (a, s) => a + s.amount,
    0,
  );
  const col = COLLECTIONS.filter((c) => c.customer === customer && cmp(c.date)).reduce(
    (a, c) => a + c.amount,
    0,
  );
  return r2(sales - col);
};

const supplierBalanceUpTo = (supplier: string, upTo: string, inclusive = true) => {
  const cmp = (d: string) => (inclusive ? d <= upTo : d < upTo);
  const pur = PURCHASES.filter((p) => p.supplier === supplier && cmp(p.date)).reduce(
    (a, p) => a + p.amount,
    0,
  );
  const pay = PAYMENTS.filter((p) => p.supplier === supplier && cmp(p.date)).reduce(
    (a, p) => a + p.amount,
    0,
  );
  return r2(pur - pay);
};

const ALL_SUPPLIER_NAMES = CREDITORS_AGEING_SAMPLE.lines.map((l) => l.supplier);

const debtors: DailyDebtorRow[] = CUSTOMERS.map((c) => {
  const opening = customerBalanceUpTo(c.name, MONTH_START, false);
  const creditSales = r2(
    CREDIT_SALES.filter(
      (s) => s.customer === c.name && s.date >= MONTH_START && s.date <= AS_OF,
    ).reduce((a, s) => a + s.amount, 0),
  );
  const paymentsReceived = r2(
    COLLECTIONS.filter(
      (x) => x.customer === c.name && x.date >= MONTH_START && x.date <= AS_OF,
    ).reduce((a, x) => a + x.amount, 0),
  );
  const closing = r2(opening + creditSales - paymentsReceived);
  const bills = openBills(c.name, AS_OF);
  const bucket = (k: DebtorBucket) =>
    r2(bills.filter((b) => b.bucket === k).reduce((a, b) => a + b.balance, 0));
  const creditDays = CREDIT_DAYS[c.name] ?? 30;
  const overdue = bills.some((b) => daysBetween(addDays(b.date, creditDays), AS_OF) > 0);
  return {
    customer: c.name,
    creditLimit: c.limit,
    opening,
    creditSales,
    paymentsReceived,
    closing,
    buckets: {
      '0–30': bucket('0–30'),
      '31–60': bucket('31–60'),
      '61–90': bucket('61–90'),
      '90+': bucket('90+'),
    },
    overdue,
  };
});

const payables: DailyPayableRow[] = ALL_SUPPLIER_NAMES.map((name) => {
  const opening = supplierBalanceUpTo(name, MONTH_START, false);
  const purchases = r2(
    PURCHASES.filter((p) => p.supplier === name && p.date >= MONTH_START && p.date <= AS_OF).reduce(
      (a, p) => a + p.amount,
      0,
    ),
  );
  const paymentsMade = r2(
    PAYMENTS.filter((p) => p.supplier === name && p.date >= MONTH_START && p.date <= AS_OF).reduce(
      (a, p) => a + p.amount,
      0,
    ),
  );
  const closing = r2(opening + purchases - paymentsMade);
  const detail = CREDITORS_AGEING_SAMPLE.detail.find((d) => d.supplier === name);
  const creditDays = detail?.creditDays ?? (closing > 0 ? 30 : null);
  const line = CREDITORS_AGEING_SAMPLE.lines.find((l) => l.supplier === name);
  const oldest = line?.oldestUnpaid ?? null;
  const dueDate = oldest && creditDays ? addDays(oldest, creditDays) : null;
  const daysOverdue = dueDate ? Math.max(0, daysBetween(dueDate, AS_OF)) : 0;
  return {
    supplier: name,
    opening,
    purchases,
    paymentsMade,
    closing,
    dueDate,
    daysOverdue,
  };
});

const totalDebtorsOn = (date: string) =>
  r2(CUSTOMERS.reduce((a, c) => a + Math.max(0, customerBalanceUpTo(c.name, date)), 0));

const totalPayablesOn = (date: string) =>
  r2(ALL_SUPPLIER_NAMES.reduce((a, s) => a + Math.max(0, supplierBalanceUpTo(s, date)), 0));

export const DAILY_DEBTORS_PAYABLES_SAMPLE: DailyDebtorsPayablesData = {
  asOf: AS_OF,
  periodLabel: 'Oct 2026',
  filters: { period: PERIOD, customer: 'All', supplier: 'All' },
  yesterday: {
    debtors: totalDebtorsOn(YESTERDAY),
    payables: totalPayablesOn(YESTERDAY),
  },
  dailyTrend: OCT_DAYS.map((date) => ({
    date,
    debtors: totalDebtorsOn(date),
    payables: totalPayablesOn(date),
  })),
  debtors,
  payables,
};
