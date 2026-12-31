import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Drawer } from '../Drawer.js';
import { Field, TextInput, Select } from '../primitives/Field.js';
import { Combobox } from '../primitives/Combobox.js';
import { Checkbox } from '../primitives/Toggle.js';
import { Button, Form } from '../../pump-ds/index.js';
import {
  VEHICLE_REGISTRATION_ERROR,
  isValidVehicleRegistration,
  normalizeVehicleRegistration,
} from '@pump/shared';
import { CloudTransactionService } from '../../services/cloud.js';
import { useToast } from '../primitives/ToastProvider.js';

const transactionService = new CloudTransactionService();

interface VehicleDrawerProps {
  isOpen: boolean;
  /** null = create, object = edit. */
  editingVehicle: any | null;
  /** Pre-selected customer when creating. */
  defaultCustomerId: string;
  /** Credit/Fleet customers eligible to own vehicles. */
  eligibleCustomers: any[];
  /** Active fuel products for the default-product picker. */
  fuelProducts: any[];
  onClose: () => void;
  /** Fired with the newly-created (enriched) vehicle in create mode, e.g. to auto-select it. */
  onCreated?: (vehicle: any) => void;
}

/**
 * Add / edit a customer vehicle. Self-contained: owns its form state and
 * performs the save + `['vehicles']` cache invalidation + toast.
 */
export const VehicleDrawer: React.FC<VehicleDrawerProps> = ({ isOpen, onClose, ...rest }) => (
  <Drawer
    isOpen={isOpen}
    onClose={onClose}
    title={rest.editingVehicle ? 'Edit vehicle' : 'Add vehicle'}
  >
    {/*
     * `Drawer` renders nothing while closed, so the form below unmounts on close
     * and is rebuilt from props on open — no reset-on-open effect needed. The key
     * covers what unmounting does not: switching record while the drawer stays open.
     */}
    <VehicleForm
      key={rest.editingVehicle?.id ?? `new:${rest.defaultCustomerId}`}
      onClose={onClose}
      {...rest}
    />
  </Drawer>
);

const VehicleForm: React.FC<Omit<VehicleDrawerProps, 'isOpen'>> = ({
  editingVehicle,
  defaultCustomerId,
  eligibleCustomers,
  fuelProducts,
  onClose,
  onCreated,
}) => {
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(() =>
    editingVehicle
      ? {
          customerId: editingVehicle.customerId,
          registrationNumber: editingVehicle.registrationNumber || '',
          vehicleType: editingVehicle.vehicleType || '',
          defaultProductId: editingVehicle.defaultProductId || '',
          isActive: editingVehicle.isActive,
        }
      : {
          customerId: defaultCustomerId,
          registrationNumber: '',
          vehicleType: '',
          defaultProductId: '',
          isActive: true,
        },
  );

  const onSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.customerId || !form.registrationNumber || !form.vehicleType) {
      setError('Customer, registration number and vehicle type are required.');
      return;
    }
    try {
      const registrationNumber = normalizeVehicleRegistration(form.registrationNumber);
      if (!isValidVehicleRegistration(registrationNumber)) {
        setError(`${VEHICLE_REGISTRATION_ERROR}.`);
        return;
      }
      setSubmitting(true);
      const payload = {
        registrationNumber,
        vehicleType: form.vehicleType.trim(),
        defaultProductId: form.defaultProductId || null,
        isActive: form.isActive,
      };
      if (editingVehicle) {
        await transactionService.updateCustomerVehicle(editingVehicle.id, payload);
      } else {
        const created = await transactionService.createCustomerVehicle(form.customerId, payload);
        const cust = eligibleCustomers.find((c: any) => c.id === form.customerId);
        const prod = fuelProducts.find((p: any) => p.id === form.defaultProductId);
        onCreated?.({
          ...created,
          customerId: form.customerId,
          customerName: cust?.name ?? null,
          customerType: cust?.customerType ?? null,
          registrationNumber: payload.registrationNumber,
          defaultProductId: payload.defaultProductId,
          defaultProductName: prod?.name ?? null,
        });
      }
      toast.success(editingVehicle ? 'Vehicle updated.' : 'Vehicle added.');
      onClose();
      await qc.invalidateQueries({ queryKey: ['vehicles'] });
    } catch (err: any) {
      setError(err.message || 'Failed to save vehicle');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Form onSubmit={onSave} className="flex flex-col gap-3.5">
      {error && (
        <div
          role="alert"
          className="rounded-input bg-danger-bg px-3 py-2 text-[12px] text-danger-fg"
        >
          {error}
        </div>
      )}

      {!editingVehicle && (
        <Field label="Customer" required>
          <Combobox
            options={eligibleCustomers.map((c: any) => ({
              value: c.id,
              label: `${c.name} (${c.customerType})`,
            }))}
            value={form.customerId}
            onChange={(value) => setForm((prev) => ({ ...prev, customerId: value }))}
            placeholder="Select customer…"
            searchPlaceholder="Search customers…"
          />
        </Field>
      )}

      <Field label="Registration number" required>
        <TextInput
          value={form.registrationNumber}
          onChange={(e) =>
            setForm((prev) => ({ ...prev, registrationNumber: e.target.value.toUpperCase() }))
          }
          disabled={submitting}
          placeholder="e.g. KL07AB1234"
        />
      </Field>

      <Field label="Vehicle type" required>
        <TextInput
          value={form.vehicleType}
          onChange={(e) => setForm((prev) => ({ ...prev, vehicleType: e.target.value }))}
          disabled={submitting}
          placeholder="e.g. Truck, Bus"
        />
      </Field>

      <Field label="Default fuel product">
        <Select
          value={form.defaultProductId}
          onChange={(e) => setForm((prev) => ({ ...prev, defaultProductId: e.target.value }))}
          disabled={submitting}
        >
          <option value="">-- Select product --</option>
          {fuelProducts.map((p: any) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.code})
            </option>
          ))}
        </Select>
      </Field>

      <div className="flex items-center gap-2">
        <Checkbox
          label="Vehicle active"
          checked={form.isActive}
          onChange={(e) => setForm((prev) => ({ ...prev, isActive: e.target.checked }))}
          disabled={submitting}
        />
      </div>

      <div className="mt-2 flex gap-2.5">
        <Button type="submit" variant="primary" fullWidth loading={submitting}>
          Save vehicle
        </Button>
        <Button type="button" variant="secondary" fullWidth disabled={submitting} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Form>
  );
};
