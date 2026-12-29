import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  formatShiftLabel,
  isAttendant,
  type BusyShiftResources,
  type MerchandiseSaleEntryFormValues,
  type OpenShiftIdentity,
  type Role,
} from '@pump/shared';
import { Drawer } from '../components/Drawer.js';
import { Banner } from '../components/primitives/Banner.js';
import { DataSection } from '../pump-ds/data-section/index.js';
import { Skeleton } from '../pump-ds/skeleton/index.js';
import { MerchandiseSaleEntryForm } from '../components/transactions/MerchandiseSaleEntryForm.js';
import { useToast } from '../components/primitives/ToastProvider.js';
import { useRunTask } from '../utils/runTask.js';
import {
  CloudTransactionService,
  CloudProductService,
  CloudUserAssignmentService,
} from '../services/cloud.js';
import { useShiftStatus, useRecordProductSale, queryKeys, TIER } from '../query/hooks.js';
import { officeSubmitKeys, sendKeyed } from '../office-records/submitKeys.js';
import { OfficeRecordDrawer } from '../office-records/OfficeRecordDrawer.js';
import { isOfficeRecordKind } from '../office-records/kinds.js';
import { productSaleLabels } from './productSaleLabels.js';
import { ROUTES, currentPage, goToRoute } from '../nav-intent/routes.js';
import { useQuickEntry, closeQuickEntry } from './store.js';

const txService = new CloudTransactionService();
const productService = new CloudProductService();
const userService = new CloudUserAssignmentService();

interface QuickEntryHostProps {
  selectedStation: any | null;
  /** The signed-in role: decides balances and "+ New category…". */
  userRole?: Role;
}

/**
 * QuickEntryHost — mounted once at the app shell, it renders the entry drawer
 * the global quick-entry store asks for, IN PLACE with no route change.
 *
 * Office Records (expense, income, collection, purchase, supplier payment) all
 * open `OfficeRecordDrawer`: the same title, fields and submit from a page, the
 * New menu, a statement or Shifts (#526). A merchandise sale is a forecourt
 * sale: it needs an open shift and blocks with a warning otherwise.
 */
export const QuickEntryHost: React.FC<QuickEntryHostProps> = ({
  selectedStation,
  userRole = 'Staff',
}) => {
  const qe = useQuickEntry();
  const qc = useQueryClient();
  const toast = useToast();
  const runTask = useRunTask();

  const stationId = selectedStation?.id ?? null;
  const isSale = qe.open && qe.type === 'merchandise-sale';

  // Lite mode: only the open shift's identity is needed for attribution.
  const statusQ = useShiftStatus(stationId, { lite: true, enabled: !!stationId && isSale });
  const activeShifts: OpenShiftIdentity[] = statusQ.data?.activeShifts ?? [];
  const activeShift = activeShifts[0];
  const busyAttendants: BusyShiftResources['attendantIds'] | undefined =
    statusQ.data?.busyResources?.attendantIds;

  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [sellers, setSellers] = useState<{ userId: string; userName: string; role: Role }[]>([]);
  const [stock, setStock] = useState<Record<string, number>>({});

  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const recordSale = useRecordProductSale(stationId);
  // One Idempotency-Key session per open of the drawer: a retry after a lost
  // answer reuses the key, so the sale cannot land twice (#606).
  const sessionOwner = `${qe.token}:${stationId ?? ''}`;
  const [saleKeys, setSaleKeys] = useState(() => ({
    owner: sessionOwner,
    session: officeSubmitKeys.session(`product-sale:${stationId ?? ''}`),
  }));
  if (saleKeys.owner !== sessionOwner) {
    setSaleKeys({
      owner: sessionOwner,
      session: officeSubmitKeys.session(`product-sale:${stationId ?? ''}`),
    });
  }
  const [error, setError] = useState<string | null>(null);

  // Load the lookups a merchandise sale needs (cached; runs on each open).
  useEffect(() => {
    if (!isSale || !stationId) return;
    let cancelled = false;
    runTask(
      (async () => {
        try {
          setLoading(true);
          setError(null);
          const [prods, custs, items] = await Promise.all([
            qc.ensureQueryData({
              queryKey: queryKeys.products(),
              queryFn: () => productService.listProducts(),
              staleTime: TIER.semi.staleTime,
            }),
            qc.ensureQueryData({
              queryKey: queryKeys.customers(true),
              queryFn: () => txService.getCustomers(true),
              staleTime: TIER.semi.staleTime,
            }),
            txService.getInventoryItems(stationId).catch(() => []),
          ]);
          const users = await qc
            .ensureQueryData({
              queryKey: queryKeys.users(),
              queryFn: () => userService.listUsers(),
              staleTime: TIER.static.staleTime,
            })
            .catch(() => []);
          if (cancelled) return;
          setProducts((prods || []).filter((p: any) => p.productType !== 'FUEL'));
          setCustomers(custs || []);
          const stockMap: Record<string, number> = {};
          (items || []).forEach((i: any) => {
            stockMap[i.productId] = Number(i.quantity);
          });
          setStock(stockMap);
          setSellers(
            (users || [])
              .filter((u) => !u.status || u.status === 'ACTIVE')
              .map((u) => ({
                userId: u.id,
                userName: u.fullName || u.email || 'User',
                role: u.role,
              })),
          );
        } catch (err: any) {
          if (!cancelled) setError(err.message || 'Failed to load form data');
        } finally {
          if (!cancelled) setLoading(false);
        }
      })(),
      'Could not load the quick-entry form.',
    );
    return () => {
      cancelled = true;
    };
    // `qc` and `runTask` are both referentially stable (useQueryClient, and a
    // memoised toast context), so listing them costs nothing.
  }, [qe.token, isSale, stationId, qc, runTask]);

  const shiftOptions = activeShifts.map((shift) => ({
    id: shift.id,
    label: [
      formatShiftLabel(shift.businessDate, shift.shiftSequence),
      shift.templateName,
      shift.duCodes?.join(', '),
    ]
      .filter(Boolean)
      .join(' · '),
  }));
  const eligibleSellers = sellers.flatMap((seller) => {
    const shiftId = busyAttendants?.[seller.userId]?.shiftId;
    return shiftId || !isAttendant(seller.role) || !busyAttendants ? [{ ...seller, shiftId }] : [];
  });

  const close = () => {
    setError(null);
    setSubmitting(false);
    closeQuickEntry();
  };

  const handleMerchandise = async (values: MerchandiseSaleEntryFormValues) => {
    const shiftId = values.targetShiftId;
    if (!activeShifts.some((shift) => shift.id === shiftId)) {
      setError('A shift must be open to record a product sale.');
      return;
    }
    const lines = (values.lines || [])
      .filter((l) => l.productId && Number(l.quantity) > 0)
      .map((l) => ({
        productId: l.productId,
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice) || 0,
        tankId: null,
      }));
    if (lines.length === 0) {
      setError('Add at least one product with a quantity.');
      return;
    }
    try {
      setSubmitting(true);
      setError(null);
      const buyerName = (values.buyerName || '').trim();
      const useBuyer = values.paymentMethod !== 'Credit' && !values.customerId && !!buyerName;
      const payload = {
        shiftId,
        paymentMethod: values.paymentMethod,
        lines,
        customerId:
          values.paymentMethod === 'Credit' ? values.customerId : values.customerId || undefined,
        attendantId: values.attendantId || undefined,
        notes: values.notes || undefined,
        buyer: useBuyer
          ? {
              name: buyerName,
              phone: (values.buyerPhone || '').trim() || null,
              gstin: (values.buyerGstin || '').trim() || null,
              stateCode: (values.buyerStateCode || '').trim() || null,
            }
          : undefined,
        saveAsCustomer: useBuyer ? !!values.saveAsCustomer : undefined,
      };
      const labels = productSaleLabels(payload, { sellers, products, customers });
      await sendKeyed(saleKeys.session, { stationId, payload }, (idempotencyKey) =>
        recordSale.mutateAsync({ payload, idempotencyKey, labels }),
      );
      // Secondary to the seller's Product sales row (#606); from another page,
      // the way to it.
      toast.success(
        'Sale recorded.',
        currentPage() === ROUTES.shifts
          ? undefined
          : { action: { label: 'View record', onClick: () => goToRoute(ROUTES.shifts) } },
      );
      close();
    } catch (err: any) {
      setError(err.message || 'Failed to record the product sale');
    } finally {
      setSubmitting(false);
    }
  };

  if (!qe.open || !qe.type) return null;

  if (isOfficeRecordKind(qe.type)) {
    return (
      <OfficeRecordDrawer
        kind={qe.type}
        openToken={qe.token}
        station={selectedStation}
        userRole={userRole}
        launch={qe.launch}
        onClose={closeQuickEntry}
      />
    );
  }

  // A merchandise sale is shift-anchored, so its title names the shift.
  const title =
    activeShifts.length === 1 ? `${activeShift.templateName} · Product sale` : 'Product sale';
  const requestedShiftId = qe.launch?.defaults?.targetShiftId;
  const defaultShiftId =
    activeShifts.find((shift) => shift.id === requestedShiftId)?.id ?? activeShift?.id;

  return (
    <Drawer isOpen={qe.open} onClose={close} title={title}>
      <DataSection
        title="shift status"
        query={stationId ? statusQ : undefined}
        shape="bare"
        placeholderHeight={160}
        isEmpty={!loading && !activeShift}
        empty={
          <Banner severity="warning">
            A shift must be open to record a product sale. Open a shift, then try again.
          </Banner>
        }
      >
        {loading ? (
          <Skeleton aria-label="Loading product sale details" height={160} />
        ) : (
          <MerchandiseSaleEntryForm
            shiftOptions={shiftOptions}
            products={products}
            customers={customers}
            attendants={eligibleSellers}
            stockByProduct={stock}
            defaultValues={{
              paymentMethod: 'Cash',
              lines: [
                {
                  productId: products[0]?.id ?? '',
                  quantity: undefined as unknown as number,
                  unitPrice: (products[0]?.sellingPrice != null
                    ? Number(products[0].sellingPrice)
                    : undefined) as unknown as number,
                },
              ],
              ...((qe.launch?.defaults ?? {}) as Record<string, any>),
              targetShiftId: defaultShiftId,
            }}
            submitting={submitting}
            error={error}
            onCancel={close}
            onSubmit={handleMerchandise}
          />
        )}
      </DataSection>
    </Drawer>
  );
};
