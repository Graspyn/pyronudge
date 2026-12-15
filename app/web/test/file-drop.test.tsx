// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileDrop } from '../src/components/FileDrop';

afterEach(cleanup);

const files = (...names: string[]) => names.map((n) => new File(['x'], n));
const drag = (list: File[], types = ['Files']) => ({ dataTransfer: { types, files: list, dropEffect: 'none' } });

describe('FileDrop', () => {
  it('shows what a drop does while files are dragged over, and hands the dropped files on', () => {
    const onFiles = vi.fn();
    render(
      <FileDrop onFiles={onFiles} label="Drop .glb files to add them as characters" testId="area">
        <p>content</p>
      </FileDrop>,
    );
    const area = screen.getByTestId('area');
    const dropped = files('maus.glb', 'fox.glb');
    fireEvent.dragEnter(area, drag(dropped));
    expect(screen.getByText('Drop .glb files to add them as characters')).toBeTruthy();
    // crossing a child: enter it, then leave the parent; the overlay stays
    fireEvent.dragEnter(screen.getByText('content'), drag(dropped));
    fireEvent.dragLeave(area, drag(dropped));
    expect(screen.queryByText('Drop .glb files to add them as characters')).toBeTruthy();
    fireEvent.drop(area, drag(dropped));
    expect(onFiles).toHaveBeenCalledWith(dropped);
    expect(screen.queryByText('Drop .glb files to add them as characters')).toBeNull();
  });

  it('ignores drags without files and does nothing when disabled', () => {
    const onFiles = vi.fn();
    const { rerender } = render(
      <FileDrop onFiles={onFiles} label="Drop here" testId="area">
        <p>content</p>
      </FileDrop>,
    );
    fireEvent.dragEnter(screen.getByTestId('area'), drag([], ['text/plain']));
    expect(screen.queryByText('Drop here')).toBeNull();
    fireEvent.drop(screen.getByTestId('area'), drag([], ['text/plain']));
    rerender(
      <FileDrop onFiles={onFiles} label="Drop here" disabled testId="area">
        <p>content</p>
      </FileDrop>,
    );
    fireEvent.dragEnter(screen.getByTestId('area'), drag(files('a.glb')));
    expect(screen.queryByText('Drop here')).toBeNull();
    fireEvent.drop(screen.getByTestId('area'), drag(files('a.glb')));
    expect(onFiles).not.toHaveBeenCalled();
  });
});
