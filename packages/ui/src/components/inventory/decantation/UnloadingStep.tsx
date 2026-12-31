import React from 'react';
import { formatTime12h } from '../../../pump-ds/index.js';
import { KV } from './StepSection.js';
import { DecantationTimeField, GRID, type StepProps } from './stepShared.js';

export const UnloadingStep: React.FC<StepProps> = ({ form }) => (
  <div className={GRID[2]}>
    <DecantationTimeField
      form={form}
      name="unloadStart"
      id="decantation-unload-start"
      label="Unloading started"
    />
    <DecantationTimeField
      form={form}
      name="unloadEnd"
      id="decantation-unload-end"
      label="Unloading ended"
    />
  </div>
);

export const UnloadingSummary: React.FC<StepProps> = ({ values }) => (
  <KV
    items={[
      ['Start', formatTime12h(values.unloadStart) || '—'],
      ['End', formatTime12h(values.unloadEnd) || '—'],
    ]}
  />
);
