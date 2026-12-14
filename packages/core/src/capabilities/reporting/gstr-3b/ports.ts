import type { Gstr3bItcSource } from '@pump/shared';
import type { Gstr1Source } from '../gstr-1/ports.js';

export interface Gstr3bSource {
  /** Frozen GSTR-1 source lines + income + fuel + station identity. */
  gstr1: Gstr1Source;
  /** GST product Purchases claimed as ITC, one row per supplier invoice. */
  itcSources: Gstr3bItcSource[];
}

export interface Gstr3bReadQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
}

export interface Gstr3bReader {
  read(query: Gstr3bReadQuery): Promise<Gstr3bSource>;
}
