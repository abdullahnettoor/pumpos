import React from 'react';

export interface ChartContainerProps {
  children: React.ReactNode;
  className?: string;
  'aria-label'?: string;
  height: number;
}

export function ChartContainer({
  children,
  className,
  'aria-label': ariaLabel = 'Chart',
  height,
}: ChartContainerProps) {
  return (
    <div
      role="img"
      aria-label={ariaLabel}
      className={className ? `w-full ${className}` : 'w-full'}
      data-chart-height={height}
    >
      {children}
    </div>
  );
}
