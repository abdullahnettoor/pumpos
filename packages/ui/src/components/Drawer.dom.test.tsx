// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Drawer } from './Drawer.js';

describe('Drawer stacking', () => {
  afterEach(() => cleanup());

  it('elevates a nested drawer backdrop above the parent drawer container', () => {
    const onCloseParent = vi.fn();
    const onCloseChild = vi.fn();

    render(
      <>
        <Drawer isOpen onClose={onCloseParent} title="Handover" widthVariant="wide">
          <div>Parent body</div>
        </Drawer>
        <Drawer isOpen onClose={onCloseChild} title="Record handover product sale">
          <div>Child body</div>
        </Drawer>
      </>,
    );

    const backdrops = Array.from(document.querySelectorAll('.drawer-backdrop')) as HTMLElement[];
    const containers = Array.from(document.querySelectorAll('.drawer-container')) as HTMLElement[];

    expect(backdrops).toHaveLength(2);
    expect(containers).toHaveLength(2);

    // Base drawer relies on CSS z-index (1000 / 1001).
    expect(backdrops[0].style.zIndex).toBe('');
    expect(containers[0].style.zIndex).toBe('');

    // Nested drawer backdrop (1002) sits above parent container (1001),
    // and nested container (1003) sits above its own backdrop.
    expect(Number(backdrops[1].style.zIndex)).toBe(1002);
    expect(Number(containers[1].style.zIndex)).toBe(1003);

    // Clicking the nested backdrop closes only the child drawer.
    fireEvent.click(backdrops[1]);
    expect(onCloseChild).toHaveBeenCalledTimes(1);
    expect(onCloseParent).not.toHaveBeenCalled();

    // Escape closes only the topmost drawer.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCloseChild).toHaveBeenCalledTimes(2);
    expect(onCloseParent).not.toHaveBeenCalled();
  });
});
