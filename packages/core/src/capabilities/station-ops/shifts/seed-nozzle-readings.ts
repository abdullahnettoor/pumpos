import { currentFuelPriceByProduct, fuelsWithoutRate, noRateInEffectMessage } from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { IdGenerator, Result } from '../../../kernel/index.js';
import type { Nozzle } from '../../station-setup/nozzles/index.js';
import type { FuelPriceRepository } from '../../station-setup/pricing/index.js';
import type { FuelNameReader } from './open-shift.js';
import type { NozzleReading, NozzleReadingRepository } from './ports.js';

export interface SeedNozzleReadingsInput {
  organizationId: string;
  stationId: string;
  shiftId: string;
  nozzles: Nozzle[];
  now: Date;
  ids: IdGenerator;
  initialReadings?: ReadonlyMap<string, number>;
  deps: {
    nozzleReadings: NozzleReadingRepository;
    fuelPrices: FuelPriceRepository;
    fuels: FuelNameReader;
  };
}

/**
 * Validate that every fuel on `nozzles` has a rate in effect right now (#630)
 * and build the initial `NozzleReading` rows seeded from each nozzle's last
 * prior closing reading (or optional manual initial reading / current reading).
 *
 * Shared by `OpenShift` and mid-shift DU activation in `UpdateOpenShiftSetup` (#848).
 */
export async function prepareSeededNozzleReadings(
  input: SeedNozzleReadingsInput,
): Promise<Result<NozzleReading[]>> {
  const { organizationId, stationId, shiftId, nozzles, now, ids, initialReadings, deps } = input;
  const nowIso = now.toISOString();

  const prices = await deps.fuelPrices.listByStation(organizationId, stationId, nowIso);
  const currentPrice = currentFuelPriceByProduct(prices, now);

  const unrated = fuelsWithoutRate(nozzles, (productId) => currentPrice.has(productId));
  if (unrated.length > 0) {
    const names = await deps.fuels.findNames(organizationId, unrated);
    const fuels = unrated
      .map((id) => ({ id, name: names.get(id) ?? 'A fuel' }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return err(
      validationError(noRateInEffectMessage(fuels.map((f) => f.name)), {
        productIds: fuels.map((f) => f.id),
      }),
    );
  }

  if (nozzles.length === 0) return ok([]);

  const lastClosing = await deps.nozzleReadings.lastClosingByNozzleIds(
    nozzles.map((n) => n.id),
    organizationId,
  );

  const readings: NozzleReading[] = nozzles.map((n) => {
    const opening = lastClosing.get(n.id) ?? initialReadings?.get(n.id) ?? Number(n.currentReading);
    return {
      id: ids.newId(),
      shiftId,
      nozzleId: n.id,
      openingReading: String(opening),
      closingReading: String(opening),
      volumeSold: '0',
      testingVolume: '0',
      // Every fuel here has a rate in effect: checked above.
      unitPrice: currentPrice.get(n.productId)!.price,
      createdAt: nowIso,
    };
  });

  return ok(readings);
}
