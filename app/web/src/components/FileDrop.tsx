import { useState, type ReactNode } from 'react';
import css from './FileDrop.module.css';

const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

/**
 * Drag and drop of files from the desktop onto a whole tab: while files are dragged over it a dashed overlay says what
 * the drop does, and the dropped files go to onFiles. Drags that carry no files (moving layers, text) are left alone.
 */
export function FileDrop({
  onFiles,
  label,
  disabled = false,
  children,
  testId,
}: {
  onFiles: (files: File[]) => void;
  /** what a drop does, shown on the overlay, e.g. "Drop a .glb file to add a character" */
  label: string;
  disabled?: boolean;
  children: ReactNode;
  testId?: string;
}) {
  // dragenter/dragleave fire for every child the pointer crosses: count them so the overlay does not flicker
  const [depth, setDepth] = useState(0);
  const handlers = disabled
    ? {}
    : {
        onDragEnter: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDepth((d) => d + 1);
        },
        onDragOver: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        },
        onDragLeave: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          setDepth((d) => Math.max(0, d - 1));
        },
        onDrop: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDepth(0);
          const files = Array.from(e.dataTransfer.files);
          if (files.length > 0) onFiles(files);
        },
      };
  return (
    <div className={css.area} data-testid={testId} {...handlers}>
      {children}
      {depth > 0 && !disabled && (
        <div className={css.overlay} aria-hidden="true">
          {label}
        </div>
      )}
    </div>
  );
}
