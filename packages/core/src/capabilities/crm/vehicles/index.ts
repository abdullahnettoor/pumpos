import { z } from 'zod';
import {
  VEHICLE_REGISTRATION_ERROR,
  isValidVehicleRegistration,
  normalizeVehicleRegistration,
  vehicleEligibilityError,
} from '@pump/shared';
import {
  BusinessEvents,
  err,
  eventFromContext,
  forbiddenError,
  notFoundError,
  ok,
  requireTenantReference,
  validationError,
} from '../../../kernel/index.js';
import type {
  EventPublisher,
  ExecutionContext,
  Result,
  TenantRepository,
  UseCase,
  TenantReferenceReader,
} from '../../../kernel/index.js';
import type { CustomerRepository } from '../customers/index.js';

export interface Vehicle {
  id: string;
  organizationId: string;
  customerId: string;
  registrationNumber: string;
  vehicleType: string;
  defaultProductId: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VehicleRepository extends TenantRepository<Vehicle> {
  listByCustomer(
    customerId: string,
    organizationId: string,
    activeOnly: boolean,
  ): Promise<Vehicle[]>;
  existsByRegistration(
    organizationId: string,
    registrationNumber: string,
    excludeId?: string,
  ): Promise<boolean>;
}

export interface AddVehicleCommand {
  customerId: string;
  registrationNumber: string;
  vehicleType: string;
  defaultProductId?: string | null;
}

export interface UpdateVehicleCommand {
  id: string;
  registrationNumber?: string;
  vehicleType?: string;
  defaultProductId?: string | null;
  isActive?: boolean;
}

const addSchema = z.object({
  customerId: z.string().min(1, 'customerId is required'),
  registrationNumber: z.string().trim().min(1, 'registration number is required'),
  vehicleType: z.string().trim().min(2, 'vehicle type is required').max(50),
  defaultProductId: z.string().nullish(),
});
const updateSchema = z.object({
  id: z.string().min(1),
  registrationNumber: z.string().trim().min(1).optional(),
  vehicleType: z.string().trim().min(2).max(50).optional(),
  defaultProductId: z.string().nullish(),
  isActive: z.boolean().optional(),
});

export interface VehicleDeps {
  references: TenantReferenceReader;
  repository: VehicleRepository;
  customers: CustomerRepository;
  events: EventPublisher;
}

async function requireActiveFuelProduct(
  references: TenantReferenceReader,
  organizationId: string,
  productId: string | null | undefined,
): Promise<Result<void>> {
  // Check tenant existence first so foreign or missing products answer 404 NOT_FOUND.
  const exists = await requireTenantReference(references, organizationId, 'Product', productId);
  if (!exists.success) return exists;
  if (productId) {
    const validFuel = await references.exists(organizationId, 'Product', productId, {
      productType: 'FUEL',
      isActive: true,
    });
    if (!validFuel) return err(validationError('Default product must be an active fuel product'));
  }
  return ok(undefined);
}

export class AddVehicle implements UseCase<AddVehicleCommand, Vehicle> {
  constructor(private readonly deps: VehicleDeps) {}
  async execute(input: AddVehicleCommand, ctx: ExecutionContext): Promise<Result<Vehicle>> {
    const p = addSchema.safeParse(input);
    if (!p.success)
      return err(validationError('Invalid AddVehicle command', { issues: p.error.flatten() }));
    const customer = await this.deps.customers.findById(p.data.customerId, ctx.organizationId);
    if (!customer || customer.organizationId !== ctx.organizationId)
      return err(notFoundError('Customer', p.data.customerId));
    const eligibilityError = vehicleEligibilityError(customer);
    if (eligibilityError) return err(validationError(eligibilityError));
    const product = await requireActiveFuelProduct(
      this.deps.references,
      ctx.organizationId,
      p.data.defaultProductId,
    );
    if (!product.success) return product;
    const registrationNumber = normalizeVehicleRegistration(p.data.registrationNumber);
    if (!isValidVehicleRegistration(registrationNumber)) {
      return err(
        validationError(VEHICLE_REGISTRATION_ERROR, {
          registrationNumber: p.data.registrationNumber,
        }),
      );
    }
    if (await this.deps.repository.existsByRegistration(ctx.organizationId, registrationNumber)) {
      return err(
        validationError(`A vehicle ${registrationNumber} already exists`, { registrationNumber }),
      );
    }
    const now = ctx.clock.now().toISOString();
    const vehicle: Vehicle = {
      id: ctx.ids.newId(),
      organizationId: ctx.organizationId,
      customerId: customer.id,
      registrationNumber,
      vehicleType: p.data.vehicleType,
      defaultProductId: p.data.defaultProductId ?? null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.repository.save(vehicle);
    await this.deps.events.publish([
      eventFromContext(ctx, {
        eventType: BusinessEvents.VEHICLE_ADDED,
        aggregateType: 'Vehicle',
        aggregateId: vehicle.id,
        payload: { vehicleId: vehicle.id, customerId: customer.id, registrationNumber },
      }),
    ]);
    return ok(vehicle);
  }
}

export class UpdateVehicle implements UseCase<UpdateVehicleCommand, Vehicle> {
  constructor(private readonly deps: VehicleDeps) {}
  async execute(input: UpdateVehicleCommand, ctx: ExecutionContext): Promise<Result<Vehicle>> {
    const p = updateSchema.safeParse(input);
    if (!p.success)
      return err(validationError('Invalid UpdateVehicle command', { issues: p.error.flatten() }));
    const existing = await this.deps.repository.findById(p.data.id, ctx.organizationId);
    if (!existing) return err(notFoundError('Vehicle', p.data.id));
    if (existing.organizationId !== ctx.organizationId)
      return err(forbiddenError('Vehicle belongs to another organization'));
    if (p.data.defaultProductId != null && p.data.defaultProductId !== existing.defaultProductId) {
      const product = await requireActiveFuelProduct(
        this.deps.references,
        ctx.organizationId,
        p.data.defaultProductId,
      );
      if (!product.success) return product;
    }
    const registrationNumber =
      p.data.registrationNumber !== undefined
        ? normalizeVehicleRegistration(p.data.registrationNumber)
        : existing.registrationNumber;
    if (
      p.data.registrationNumber !== undefined &&
      !isValidVehicleRegistration(registrationNumber)
    ) {
      return err(
        validationError(VEHICLE_REGISTRATION_ERROR, {
          registrationNumber: p.data.registrationNumber,
        }),
      );
    }
    if (
      registrationNumber !== existing.registrationNumber &&
      (await this.deps.repository.existsByRegistration(
        ctx.organizationId,
        registrationNumber,
        existing.id,
      ))
    ) {
      return err(
        validationError(`A vehicle ${registrationNumber} already exists`, { registrationNumber }),
      );
    }
    const updated: Vehicle = {
      ...existing,
      registrationNumber,
      vehicleType: p.data.vehicleType ?? existing.vehicleType,
      defaultProductId:
        p.data.defaultProductId !== undefined ? p.data.defaultProductId : existing.defaultProductId,
      isActive: p.data.isActive ?? existing.isActive,
      updatedAt: ctx.clock.now().toISOString(),
    };
    await this.deps.repository.save(updated);
    const removed = updated.isActive === false && existing.isActive === true;
    await this.deps.events.publish([
      eventFromContext(ctx, {
        eventType: removed ? BusinessEvents.VEHICLE_REMOVED : BusinessEvents.VEHICLE_UPDATED,
        aggregateType: 'Vehicle',
        aggregateId: updated.id,
        payload: { vehicleId: updated.id, customerId: updated.customerId },
      }),
    ]);
    return ok(updated);
  }
}
