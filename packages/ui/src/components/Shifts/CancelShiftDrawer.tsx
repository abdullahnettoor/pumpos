import React, { useState } from 'react';
import { Drawer } from '../Drawer.js';
import { Banner } from '../primitives/Banner.js';
import { Field, Textarea } from '../primitives/Field.js';
import { useToast } from '../primitives/ToastProvider.js';
import { Button, Icon } from '../../pump-ds/index.js';
import { useCancelShiftMutation } from '../../query/hooks.js';
import { useKeyedSave } from '../../office-records/useKeyedSave.js';
import type { CancelledShiftSetupSnapshot } from '../../services/cloud.js';

export interface CancelShiftDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  stationId: string | null;
  shiftId: string;
  templateName?: string | null;
  onCancelled: () => void;
  onReopenWithSnapshot: (snapshot: CancelledShiftSetupSnapshot) => void;
}

export const CancelShiftDrawer: React.FC<CancelShiftDrawerProps> = (props) =>
  props.isOpen ? <CancelShiftDrawerBody {...props} /> : null;

const CancelShiftDrawerBody: React.FC<CancelShiftDrawerProps> = ({
  onClose,
  stationId,
  shiftId,
  templateName,
  onCancelled,
  onReopenWithSnapshot,
}) => {
  const toast = useToast();
  const cancelMutation = useCancelShiftMutation(stationId);
  const saveCancel = useKeyedSave(`shifts:cancel:${shiftId}`);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeAction, setActiveAction] = useState<'cancel' | 'reopen' | null>(null);

  const runCancel = async (reopen: boolean) => {
    setError(null);
    setReasonError(null);

    const trimmed = reason.trim();
    if (!trimmed) {
      setReasonError('A reason is required to cancel a shift.');
      return;
    }

    setActiveAction(reopen ? 'reopen' : 'cancel');
    try {
      const result = await saveCancel({ shiftId, reason: trimmed }, (idempotencyKey) =>
        cancelMutation.mutateAsync({
          shiftId,
          payload: { reason: trimmed },
          idempotencyKey,
        }),
      );
      toast.success(reopen ? 'Shift cancelled — review and re-open.' : 'Shift cancelled.');
      onClose();
      if (reopen) {
        onReopenWithSnapshot(result.setupSnapshot);
      } else {
        onCancelled();
      }
    } catch (err: any) {
      setError(err?.message || 'Could not cancel the shift. Try again.');
    } finally {
      setActiveAction(null);
    }
  };

  const busy = cancelMutation.isPending || activeAction !== null;

  return (
    <Drawer
      isOpen
      onClose={onClose}
      title="Cancel shift"
      subtitle={templateName ? `${templateName} · No activity recorded yet` : 'Empty open shift'}
      icon={<Icon name="ban" size="md" className="text-danger-fg" />}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
            Keep open
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={activeAction === 'reopen'}
            disabled={busy}
            onClick={() => void runCancel(true)}
          >
            Cancel &amp; Re-open
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            loading={activeAction === 'cancel'}
            disabled={busy}
            onClick={() => void runCancel(false)}
          >
            Cancel shift
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Banner severity="warning">
          This shift has no handovers, sales, credit transactions, ledger entries, or stock
          movements. Cancelling marks it as <strong>Cancelled</strong> and frees the station to open
          a corrected shift.
        </Banner>
        {error && <Banner severity="danger">{error}</Banner>}
        <Field
          label="Reason"
          htmlFor={`cancel-shift-reason-${shiftId}`}
          required
          error={reasonError ?? undefined}
          hint="Recorded in the shift audit log."
        >
          <Textarea
            id={`cancel-shift-reason-${shiftId}`}
            rows={3}
            placeholder="e.g. Opened wrong shift template / wrong business date"
            value={reason}
            invalid={!!reasonError}
            onChange={(e) => {
              setReason(e.target.value);
              if (reasonError) setReasonError(null);
              setError(null);
            }}
          />
        </Field>
      </div>
    </Drawer>
  );
};
