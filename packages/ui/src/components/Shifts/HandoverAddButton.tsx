import React from 'react';
import { Button, Icon } from '../../pump-ds/index.js';

/** Compact neutral ghost "+ Add …" trigger for handover section headers. */
export function HandoverAddButton({
  label = 'Add',
  ariaLabel,
  disabled,
  onClick,
}: {
  label?: string;
  ariaLabel?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      leftIcon={<Icon name="plus" size="xs" />}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}
