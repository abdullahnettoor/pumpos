import React from 'react';
import { canSeeDashboardCard } from '@pump/shared';
import type { OpenShiftIdentity } from '@pump/shared';
import { principalFor } from '../../../access/effectivePrincipal.js';
import { useShiftStatus } from '../../../query/hooks.js';
import { MoneyCard } from '../cards/MoneyCard.js';
import { ReceivablesPayablesCard } from '../cards/ReceivablesPayablesCard.js';
import { TodayInOfficeCard } from '../cards/TodayInOfficeCard.js';
import { YourShiftCard } from '../cards/YourShiftCard.js';
import { SectionHeader } from '../../../pump-ds/section-header/index.js';
import { useDashboard } from '../frame/DashboardContext.js';
import { formatClockInZone } from '../../../utils/format.js';
import { ROUTES } from '../../../nav-intent/routes.js';

/** Staff's "Your shift" header (same query key as YourShiftCard: no extra request). */
const YourShiftHeader: React.FC = () => {
  const { station, timeZone } = useDashboard();
  const status = useShiftStatus(station.id);
  const shifts: OpenShiftIdentity[] = status.data?.activeShifts ?? [];
  const [shift] = shifts;
  const subtitle =
    shifts.length > 1
      ? `${shifts.length} shifts open`
      : shift?.openedAt
        ? `${shift.shiftSequence ? `Shift ${shift.shiftSequence} · ` : ''}since ${formatClockInZone(shift.openedAt, timeZone)}`
        : 'no shift open';
  return <SectionHeader title="Your shift" subtitle={subtitle} />;
};

/** Third column: Money (Owner/Manager/Accountant) or Your shift (Staff, in Money's place) (#506). */
export const MoneyColumn: React.FC = () => {
  const { role, onNavigate } = useDashboard();
  const showMoney = canSeeDashboardCard('money', principalFor(role));
  const showYourShift = canSeeDashboardCard('yourShift', principalFor(role));
  return (
    <>
      {showMoney && (
        <>
          <SectionHeader
            title="Money"
            subtitle="office records by entry date"
            action={{
              label: 'Daily cash book',
              onClick: () => onNavigate(ROUTES.accounts, { openAccountsTab: 'cash-book' }),
            }}
          />
          <MoneyCard />
          <ReceivablesPayablesCard />
          <TodayInOfficeCard />
        </>
      )}
      {showYourShift && (
        <>
          <YourShiftHeader />
          <YourShiftCard />
        </>
      )}
    </>
  );
};
