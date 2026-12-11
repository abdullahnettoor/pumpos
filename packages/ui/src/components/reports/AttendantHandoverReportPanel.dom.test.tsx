// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { AttendantHandoverReport } from '@pump/shared';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import { __setFeatureFlagOverridesForTests } from '../../utils/featureFlags.js';
import { inr } from '../../utils/format.js';

/**
 * The attendant statement drawer is where an operator decides whether a
 * shortage conversation is worth having — and whether the export is worth
 * sending. So it must show what the export shows: the days, the shifts inside
 * them, the nozzles in the order a dispenser is walked, and the names behind
 * the fuel-on-credit total.
 */

const report: AttendantHandoverReport = {
  stationId: 'st-1',
  from: '2026-03-01',
  to: '2026-03-02',
  generatedAt: '2026-03-03T06:00:00.000Z',
  variance: {
    shiftCount: 2,
    drawerCount: 1,
    expected: 1050,
    declared: 1000,
    shortDrawerCount: 1,
    short: -50,
    excess: 0,
    net: -50,
    largestShort: -50,
    attendants: [
      {
        attendantId: 'att-1',
        attendantName: 'Ravi',
        shiftCount: 2,
        drawerCount: 1,
        expected: 1050,
        declared: 1000,
        visibleExpected: 1050,
        visibleDeclared: 1000,
        short: -50,
        excess: 0,
        net: -50,
        largestShort: -50,
        shortDrawerCount: 1,
      },
    ],
    lines: [
      {
        attendantId: 'att-1',
        attendantName: 'Ravi',
        date: '2026-03-01',
        shift: '20260301-1',
        du: 'DU 1',
        expected: 1050,
        declared: 1000,
        variance: -50,
      },
    ],
  },
  attendants: [
    {
      attendantId: 'att-1',
      attendantName: 'Ravi',
      shiftsWorked: 2,
      handoverCount: 2,
      totals: {
        cashHandedOver: 2000,
        cardHandedOver: 400,
        upiHandedOver: 600,
        creditHandedOver: 200,
        expectedFuelSales: 3300,
        billedSales: 0,
        handoverProductSales: 0,
        creditSales: 1000,
        varianceAmount: -50,
      },
      shifts: [
        {
          shiftId: 'sh-1',
          businessDate: '2026-03-01',
          shiftTemplateName: 'Morning',
          closedAt: '2026-03-01T14:00:00.000Z',
          dispensers: [
            {
              handoverId: 'h-1',
              duId: 'du-1',
              duName: 'DU 1',
              cashHandedOver: 1000,
              openingFloat: 200,
              cashDrops: 100,
              expectedCash: 1050,
              cardHandedOver: 200,
              upiHandedOver: 300,
              creditHandedOver: 100,
              expectedFuelSales: 1650,
              creditSales: 800,
              varianceAmount: -50,
              testingVolume: 5,
              terminals: [],
              // Composed order: N2 before N10, which is how the dispenser is walked.
              nozzles: [
                {
                  nozzleId: 'nz-2',
                  nozzleName: 'N2',
                  productName: 'Petrol',
                  openingReading: 100,
                  closingReading: 200,
                  volumeSold: 100,
                  testingVolume: 2,
                  unitPrice: 105,
                },
                {
                  nozzleId: 'nz-10',
                  nozzleName: 'N10',
                  productName: 'Diesel',
                  openingReading: 300,
                  closingReading: 380,
                  volumeSold: 80,
                  testingVolume: 3,
                  unitPrice: 92,
                },
              ],
            },
          ],
          cashHandedOver: 1000,
          cardHandedOver: 200,
          upiHandedOver: 300,
          creditHandedOver: 100,
          expectedFuelSales: 1650,
          billedSales: 0,
          handoverProductSales: 0,
          creditSales: 1000,
          creditSaleLines: [
            {
              transactionId: 'ct-1',
              customerId: 'cust-1',
              customerName: 'Anand Transports',
              vehicleRegistration: 'KL-07-AB-1234',
              productName: 'Diesel',
              quantity: 20,
              unit: 'L',
              unitPrice: 40,
              amount: 800,
            },
            {
              transactionId: 'ct-2',
              customerId: 'cust-2',
              customerName: 'Zenith Logistics',
              vehicleRegistration: null,
              productName: null,
              quantity: null,
              unit: null,
              unitPrice: null,
              amount: 200,
            },
          ],
          varianceAmount: -50,
          testingVolume: 5,
        },
        {
          shiftId: 'sh-2',
          businessDate: '2026-03-02',
          shiftTemplateName: 'Night',
          closedAt: '2026-03-02T22:00:00.000Z',
          dispensers: [],
          cashHandedOver: 1000,
          cardHandedOver: 200,
          upiHandedOver: 300,
          creditHandedOver: 100,
          expectedFuelSales: 1650,
          billedSales: 0,
          handoverProductSales: 0,
          creditSales: 0,
          creditSaleLines: [],
          varianceAmount: 0,
          testingVolume: 0,
        },
      ],
    },
  ],
};

/** The report the panel sees. Swappable so a case can vary one field. */
let currentReport: AttendantHandoverReport = report;

vi.mock('../../query/hooks.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAttendantHandoverReport: () => ({
    data: currentReport,
    isPending: false,
    isError: false,
    fetchStatus: 'idle',
    error: null,
  }),
}));

// The capability gate is a separate axis, covered by its own tests; here the
// Organization holds the grant so the report itself is what is under test.
vi.mock('../../access/CapabilityGate.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  CapabilityRoute: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const { AttendantHandoverReportPanel } = await import('./AttendantHandoverReportPanel.js');

function openDrawer() {
  renderWithProviders(
    <AttendantHandoverReportPanel selectedStation={{ id: 'st-1', name: 'Apex Station' }} />,
  );
  // The attendant handover row opens the statement; the R07 summary is above it.
  fireEvent.click(screen.getByRole('row', { name: 'Ravi handovers' }));
}

describe('AttendantHandoverReportPanel drawer', () => {
  beforeEach(() => __setFeatureFlagOverridesForTests('reports.wave4'));
  afterEach(() => __setFeatureFlagOverridesForTests(undefined));
  afterEach(() => {
    cleanup();
    currentReport = report;
  });

  it('groups the shifts under the business day they belong to', () => {
    openDrawer();

    // Day headings are section headers, read as dates rather than raw ISO.
    const drawer = within(document.querySelector('.drawer-container') as HTMLElement);
    const dates = drawer.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(dates).toEqual(['1 Mar 2026', '2 Mar 2026']);
    expect(screen.getByText('Morning')).toBeTruthy();
    expect(screen.getByText('Night')).toBeTruthy();
  });

  it('names who owes the shift\u2019s fuel-on-credit, and totals to the shift figure', () => {
    openDrawer();

    const creditTable = screen.getByRole('table', { name: 'Fuel-on-credit chits' });
    const rows = within(creditTable)
      .getAllByRole('row')
      // Body cells, plus the total row's label (a row header).
      .map((r) => Array.from(r.querySelectorAll('td, th[scope="row"]')).map((c) => c.textContent))
      .filter((cells) => cells.length > 0);

    // The quantity carries its unit, as the exported PDF has always printed
    // it — the drawer used to show a bare number (#244).
    expect(rows[0]).toEqual(['Anand Transports', 'KL-07-AB-1234', 'Diesel', '20.00 L', '₹800.00']);
    // A chit that recorded no product or vehicle is still listed, still counted —
    // and an absent quantity is a dash, not a formatted zero.
    expect(rows[1]).toEqual(['Zenith Logistics', '—', '—', '—', '₹200.00']);
    expect(rows[2]).toEqual(['Total', '', '', '', '₹1,000.00']);
  });

  it('lists the nozzles in the order the dispenser is walked', () => {
    openDrawer();

    const nozzleTable = screen.getByRole('table', { name: 'DU 1 nozzle readings' });
    const names = within(nozzleTable)
      .getAllByRole('row')
      .slice(1)
      .map((r) => within(r).getAllByRole('cell')[0].textContent);

    // Composed order is preserved — N10 after N2, not lexicographic.
    expect(names).toEqual(['N2', 'N10']);
  });

  it('prints meter readings to 3 places in litres, as the export does', () => {
    openDrawer();

    const nozzleTable = screen.getByRole('table', { name: 'DU 1 nozzle readings' });
    const first = within(within(nozzleTable).getAllByRole('row')[1]).getAllByRole('cell');
    expect(first.slice(2).map((c) => c.textContent)).toEqual([
      '100.000 L',
      '200.000 L',
      '100.000 L',
      '2.000 L',
    ]);
  });

  it('opens on the range figures an export would carry', () => {
    openDrawer();

    // The figures the PDF's cover page carries, in the same terms — labels
    // alone would pass on an empty statement.
    const totals = report.attendants[0].totals;
    // Scoped to the drawer: the page behind it carries KPIs of its own.
    const drawer = within(document.querySelector('.drawer-container') as HTMLElement);
    // KpiTile: label span → label row → tile, whose text carries the value.
    const kpi = (label: string) =>
      drawer.getByText(label).closest('div')!.parentElement!.textContent;

    expect(kpi('Cash handed over')).toContain(inr(totals.cashHandedOver));
    expect(kpi('Card + UPI')).toContain(inr(totals.cardHandedOver + totals.upiHandedOver));
    expect(kpi('Net variance')).toContain(inr(totals.varianceAmount));
    // Four tiles at most: the shift count rides on the cash tile's hint.
    expect(kpi('Cash handed over')).toContain('over 2 shifts');
    expect(drawer.queryByText('Shifts')).toBeNull();
    expect(
      drawer.getByText('Net variance').closest('[data-alert]')?.getAttribute('data-alert'),
    ).toBe('danger');
  });

  /**
   * A Shift can carry a credit total with no chits under it — a back-office
   * entry raised against the Shift outside any attendant's handover. The PDF
   * has always printed a placeholder row so its section still sums to the
   * Shift line; the drawer rendered nothing and dropped that money out of the
   * breakdown entirely (#244).
   */
  it('still shows the credit breakdown when the total has no chits behind it', () => {
    const noChits: AttendantHandoverReport = {
      ...report,
      attendants: [
        {
          ...report.attendants[0],
          shifts: [
            {
              ...report.attendants[0].shifts[0],
              creditSales: 900,
              creditSaleLines: [],
            },
          ],
        },
      ],
    };
    currentReport = noChits;
    openDrawer();

    const creditTable = screen.getByRole('table', { name: 'Fuel-on-credit chits' });
    const rows = within(creditTable)
      .getAllByRole('row')
      // Body cells, plus the total row's label (a row header).
      .map((r) => Array.from(r.querySelectorAll('td, th[scope="row"]')).map((c) => c.textContent))
      .filter((cells) => cells.length > 0);

    // One placeholder row carrying the money, then the total it sums to.
    expect(rows[0]).toEqual(['—', '—', '—', '—', '₹900.00']);
    expect(rows[1]).toEqual(['Total', '', '', '', '₹900.00']);
  });
});

describe('AttendantHandoverReportPanel list', () => {
  beforeEach(() => __setFeatureFlagOverridesForTests('reports.wave4'));
  afterEach(() => {
    __setFeatureFlagOverridesForTests(undefined);
    cleanup();
    currentReport = report;
  });

  const renderPanel = () =>
    renderWithProviders(
      <AttendantHandoverReportPanel selectedStation={{ id: 'st-1', name: 'Apex Station' }} />,
    );

  it('lists attendants in a table whose total says it leaves variance out', () => {
    renderPanel();

    const table = screen.getAllByRole('table')[1];
    const total = within(table).getByRole('rowheader');
    expect(total.textContent).toBe('Total excl. variance');
    // The variance reads in the shared vocabulary, not a hand-coloured figure.
    const chip = table.querySelector('[data-variance]');
    expect(chip?.getAttribute('data-variance')).toBe('short');
    expect(chip?.textContent).toBe(inr(-50));
  });

  it('shows the DU and non-zero-only filters only when Wave 4 is enabled', () => {
    __setFeatureFlagOverridesForTests(undefined);
    renderPanel();
    expect(screen.getByLabelText('Filter by DU')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Non-zero only' })).toBeNull();

    cleanup();
    __setFeatureFlagOverridesForTests('reports.wave4');
    renderPanel();
    expect(screen.getByLabelText('Filter by DU')).toBeTruthy();
    const nonZero = screen.getByRole('checkbox', { name: 'Non-zero only' });
    expect((nonZero as HTMLInputElement).checked).toBe(true);
    fireEvent.click(nonZero);
    expect((nonZero as HTMLInputElement).checked).toBe(false);
  });

  it('opens the statement from the keyboard', () => {
    renderPanel();

    const row = screen.getByRole('row', { name: 'Ravi handovers' });
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(document.querySelector('.drawer-container')).not.toBeNull();
  });

  it('shows R07 short/excess totals and Drawer variance detail', () => {
    renderPanel();

    expect(screen.getAllByText('Total short')).toHaveLength(2);
    expect(screen.getAllByText('Total excess')).toHaveLength(2);
    expect(screen.getAllByRole('columnheader', { name: 'Shifts' })).toHaveLength(2);
    expect(screen.getAllByRole('columnheader', { name: 'Drawers' })).toHaveLength(1);
    expect(screen.getByRole('columnheader', { name: 'Largest single short' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Short drawers' })).toBeTruthy();
    expect(screen.getAllByRole('table')).toHaveLength(3);
  });

  it('keeps the tiles to the range, flags the shortage, and shows no raw ISO dates', () => {
    renderPanel();

    const tiles = Array.from(document.querySelectorAll('.kpi-value')).map((v) => v.parentElement!);
    expect(tiles.length).toBeLessThanOrEqual(4);
    // The range control right above names the period: no caption, no chips (#604).
    expect(screen.queryByText('In range')).toBeNull();
    const net = screen.getByText('Net variance').closest('[data-alert]');
    expect(net?.getAttribute('data-alert')).toBe('danger');
    expect(net?.textContent).toContain('1 short');
    expect(document.body.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});
