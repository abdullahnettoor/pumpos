const REGISTRATION_SEPARATORS = /[\s\-./]+/g;
const VALID_REGISTRATION = /^[A-Z0-9]{3,50}$/;

export const VEHICLE_REGISTRATION_ERROR =
  'Registration number must contain 3–50 letters or digits (spaces, hyphens, dots, and slashes are ignored)';

/**
 * Strip common plate separators (spaces, hyphens, dots, slashes) and uppercase,
 * so "kl-07 ab 1234" and "KL07AB1234" normalize to the same stored value.
 */
export function normalizeVehicleRegistration(raw: string): string {
  return raw.replace(REGISTRATION_SEPARATORS, '').toUpperCase();
}

export function isValidVehicleRegistration(normalized: string): boolean {
  return VALID_REGISTRATION.test(normalized);
}

/** Whether a customer may own vehicles (active Credit or Fleet account). */
export function isVehicleEligibleCustomer(customer: {
  customerType: string;
  isActive?: boolean;
}): boolean {
  return (
    customer.isActive !== false &&
    (customer.customerType === 'Credit' || customer.customerType === 'Fleet')
  );
}
