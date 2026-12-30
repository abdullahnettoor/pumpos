import React, { useState } from 'react';
import { Controller } from 'react-hook-form';
import { useQueryClient } from '@tanstack/react-query';
import { ShiftTemplate, shiftTemplateFormSchema, type ShiftTemplateFormValues } from '@pump/shared';
import { CloudShiftTemplateService, type ShiftTemplateBody } from '../../services/cloud.js';
import {
  Button,
  ConceptIcon,
  DataSection,
  EmptyState,
  Form,
  InteractiveTable,
  SectionHeader,
  TimeInput,
  formatTimeRange12h,
  type TableColumn,
} from '../../pump-ds/index.js';
import { Drawer } from '../Drawer.js';
import { Field, TextInput } from '../primitives/Field.js';
import { Switch } from '../primitives/Toggle.js';
import { useToast, withNextStep } from '../primitives/ToastProvider.js';
import { useZodForm } from '../../forms/useZodForm.js';
import { useRunTask } from '../../utils/runTask.js';
import { queryKeys, useInvalidateOperational, useShiftTemplates } from '../../query/hooks.js';
import { countOf } from '../../utils/ledgerWindow.js';
import {
  officeSubmitKeys,
  sendKeyed,
  type SubmitKeySession,
} from '../../office-records/submitKeys.js';
import { useCreateRequest, type CreateRequestProps } from './useCreateRequest.js';

const templateService = new CloudShiftTemplateService();

const columns: TableColumn<ShiftTemplate>[] = [
  {
    id: 'name',
    header: 'Shift',
    kind: 'text',
    value: (t) => t.name,
    cell: (t) => <span className="font-medium text-ink-strong">{t.name}</span>,
  },
  {
    id: 'hours',
    header: 'Operating hours',
    kind: 'text',
    value: (t) => formatTimeRange12h(t.startTime, t.endTime),
    cell: (t) => (
      <span className="font-mono tabular-nums">{formatTimeRange12h(t.startTime, t.endTime)}</span>
    ),
  },
  {
    id: 'status',
    header: 'Status',
    kind: 'status',
    value: (t) => (t.isActive ? 'active' : 'inactive'),
  },
];

const DEFAULT_SHIFTS: ShiftTemplateBody[] = [
  { name: 'Morning Shift', startTime: '06:00', endTime: '14:00', isActive: true },
  { name: 'Evening Shift', startTime: '14:00', endTime: '22:00', isActive: true },
  { name: 'Night Shift', startTime: '22:00', endTime: '06:00', isActive: true },
];

export interface ShiftTemplatesProps extends CreateRequestProps {
  /** Whether the user holds `station.manage` (matches the backend route guard). */
  canManage?: boolean;
}

export const ShiftTemplates: React.FC<ShiftTemplatesProps> = ({
  createRequest,
  onCreateHandled,
  canManage = true,
}) => {
  const toast = useToast();
  const runTask = useRunTask();
  // One session per opened edit (#537): a new edit never inherits an unsettled key.
  // State, not a ref: `onSave` is handed to `form.handleSubmit` during render.
  const [session, setSession] = useState<SubmitKeySession | null>(null);
  const qc = useQueryClient();
  const invalidateOperational = useInvalidateOperational();
  const templatesQ = useShiftTemplates();
  const templates: ShiftTemplate[] = templatesQ.data ?? [];
  const [prefilling, setPrefilling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<ShiftTemplate | null>(null);

  const form = useZodForm<ShiftTemplateFormValues>(shiftTemplateFormSchema, {
    defaultValues: {
      name: '',
      startTime: '06:00',
      endTime: '14:00',
      isActive: true,
    },
  });
  const { errors } = form.formState;

  const loadTemplates = () => qc.invalidateQueries({ queryKey: queryKeys.shiftTemplates() });

  const refreshAfterMutation = () => {
    runTask(loadTemplates(), 'Saved, but the template list could not be refreshed.');
    // Shift open offers templates through shift status (operational tier).
    runTask(invalidateOperational(), 'Saved, but the shifts screen may be out of date.');
  };

  const closeDrawer = () => {
    setIsFormOpen(false);
    setEditingTemplate(null);
    setSession(null);
  };

  const onSave = async (values: ShiftTemplateFormValues) => {
    if (!canManage || saving) return;
    const isEdit = editingTemplate !== null;
    try {
      setSaving(true);
      const body: ShiftTemplateBody = {
        name: values.name,
        startTime: values.startTime,
        endTime: values.endTime,
        isActive: isEdit ? values.isActive : true,
      };
      const scope = isEdit
        ? `setup:shift-templates:${editingTemplate.id}`
        : 'setup:shift-templates:new';
      await sendKeyed(session ?? officeSubmitKeys.session(scope), body, (idempotencyKey) =>
        isEdit
          ? templateService.updateTemplate(editingTemplate.id, body, { idempotencyKey })
          : templateService.createTemplate(body, { idempotencyKey }),
      );
      closeDrawer();
      refreshAfterMutation();
      toast.success(
        isEdit
          ? editingTemplate.isActive && !body.isActive
            ? 'Shift template deactivated.'
            : 'Shift template updated.'
          : 'Shift template created.',
      );
    } catch (err: any) {
      toast.error(
        withNextStep(
          err.message ||
            (isEdit ? "Couldn't update the shift template" : "Couldn't create the shift template"),
          'Check the times and save again.',
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  const prefillDefaultShifts = async () => {
    if (!canManage) return;
    try {
      setPrefilling(true);
      // All three in one request (#591): a retry under the same key answers
      // with the first result, so a failure cannot leave one or two shifts
      // behind for the next click to duplicate.
      await sendKeyed(
        officeSubmitKeys.session('setup:shift-templates:prefill'),
        DEFAULT_SHIFTS,
        (idempotencyKey) => templateService.createTemplates(DEFAULT_SHIFTS, { idempotencyKey }),
      );
      refreshAfterMutation();
      toast.success('Default shifts created.');
    } catch (err: any) {
      toast.error(
        withNextStep(
          err.message || "Couldn't add the default shifts",
          'Try again, or add the shifts one by one.',
        ),
      );
    } finally {
      setPrefilling(false);
    }
  };

  const defaultCreateValues = (): ShiftTemplateFormValues => {
    const times =
      templates.length === 0
        ? { startTime: '06:00', endTime: '14:00' }
        : templates.length === 1
          ? { startTime: '14:00', endTime: '22:00' }
          : templates.length === 2
            ? { startTime: '22:00', endTime: '06:00' }
            : { startTime: '08:00', endTime: '16:00' };
    return {
      name: `Shift ${templates.length + 1}`,
      ...times,
      isActive: true,
    };
  };

  const openCreate = () => {
    if (!canManage) return;
    setEditingTemplate(null);
    form.reset(defaultCreateValues());
    setSession(officeSubmitKeys.session('setup:shift-templates:new'));
    setIsFormOpen(true);
  };

  const openEdit = (template: ShiftTemplate) => {
    if (!canManage) return;
    setEditingTemplate(template);
    form.reset({
      name: template.name,
      startTime: template.startTime,
      endTime: template.endTime,
      isActive: template.isActive,
    });
    setSession(officeSubmitKeys.session(`setup:shift-templates:${template.id}`));
    setIsFormOpen(true);
  };

  // The Station page's Add ▾ menu opens this drawer.
  useCreateRequest(createRequest, openCreate, onCreateHandled);

  const isEditing = editingTemplate !== null;

  return (
    <section className="flex flex-col gap-2">
      <SectionHeader
        title="Shift schedules"
        subtitle={templatesQ.data ? countOf(templates.length, 'shift', 'shifts') : undefined}
      />
      <p className="px-0.5 text-[12px] text-ink-muted">
        {canManage
          ? 'Configure standard timing templates for station operators. Click a shift to edit or deactivate it.'
          : 'Standard timing templates for station operators.'}
      </p>
      <DataSection
        title="shift templates"
        query={templatesQ}
        placeholderHeight={160}
        flush
        isEmpty={templates.length === 0}
        empty={
          <div className="p-3">
            <EmptyState
              compact
              icon={<ConceptIcon concept="shift-templates" size="md" />}
              title="No shift timing templates configured"
              description="Create standard 8-hour operational shifts with a single click: Morning (06:00 AM – 02:00 PM), Evening (02:00 PM – 10:00 PM), and Night (10:00 PM – 06:00 AM)."
              action={
                canManage ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={prefilling}
                    onClick={() =>
                      runTask(prefillDefaultShifts(), 'Could not add the default shifts.')
                    }
                  >
                    Pre-fill default shifts
                  </Button>
                ) : undefined
              }
            />
          </div>
        }
      >
        <InteractiveTable
          bare
          columns={columns}
          rows={templates}
          rowKey={(r) => r.id}
          title="shift templates"
          onRowClick={canManage ? openEdit : undefined}
          rowLabel={(t) => `Edit ${t.name}`}
        />
      </DataSection>

      <Drawer
        isOpen={isFormOpen}
        onClose={closeDrawer}
        title={isEditing ? 'Edit shift template' : 'Add shift template'}
      >
        <Form onSubmit={form.handleSubmit(onSave)} noValidate className="flex flex-col">
          <Field
            label="Shift name"
            htmlFor="shift-template-name"
            error={errors.name?.message}
            required
          >
            <TextInput
              id="shift-template-name"
              type="text"
              placeholder="e.g. Morning Shift"
              invalid={Boolean(errors.name)}
              disabled={saving}
              {...form.register('name')}
            />
          </Field>
          <Field
            label="Start time"
            htmlFor="shift-template-start"
            error={errors.startTime?.message}
            required
          >
            <Controller
              control={form.control}
              name="startTime"
              render={({ field }) => (
                <TimeInput
                  id="shift-template-start"
                  aria-label="Start time"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  invalid={Boolean(errors.startTime)}
                  disabled={saving}
                  required
                />
              )}
            />
          </Field>
          <Field
            label="End time"
            htmlFor="shift-template-end"
            error={errors.endTime?.message}
            required
          >
            <Controller
              control={form.control}
              name="endTime"
              render={({ field }) => (
                <TimeInput
                  id="shift-template-end"
                  aria-label="End time"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  invalid={Boolean(errors.endTime)}
                  disabled={saving}
                  required
                />
              )}
            />
          </Field>
          {isEditing && (
            <div className="mb-4 rounded-input border border-border-soft bg-surface-alt p-3">
              <Controller
                control={form.control}
                name="isActive"
                render={({ field }) => (
                  <Switch
                    id="shift-template-active"
                    label="Active"
                    description="Deactivating hides this template from Open Shift while keeping historical shifts and reports intact."
                    checked={field.value}
                    disabled={saving}
                    onBlur={field.onBlur}
                    onChange={(e) => field.onChange(e.target.checked)}
                  />
                )}
              />
            </div>
          )}
          <div className="flex justify-end gap-2 border-t border-border-soft pt-4">
            <Button type="button" variant="secondary" disabled={saving} onClick={closeDrawer}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {isEditing ? 'Save changes' : 'Create shift'}
            </Button>
          </div>
        </Form>
      </Drawer>
    </section>
  );
};
