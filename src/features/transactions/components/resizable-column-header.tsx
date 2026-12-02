"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export function ResizableColumnHeader({
  label,
  width,
  minWidth = 56,
  maxWidth = 480,
  align = "left",
  className,
  onResize,
  onResizeEnd,
}: {
  label: string;
  width: number;
  minWidth?: number;
  maxWidth?: number;
  align?: "left" | "right";
  className?: string;
  onResize: (width: number) => void;
  onResizeEnd?: (width: number) => void;
}) {
  const thRef = useRef<HTMLTableCellElement>(null);
  const startXRef = useRef(0);
  const startWidthRef = useRef(width);
  const latestWidthRef = useRef(width);
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [liveWidth, setLiveWidth] = useState(width);

  useEffect(() => {
    if (!draggingRef.current) {
      setLiveWidth(width);
      latestWidthRef.current = width;
    }
  }, [width]);

  function clamp(next: number) {
    return Math.min(maxWidth, Math.max(minWidth, Math.round(next)));
  }

  function paintWidth(next: number) {
    latestWidthRef.current = next;
    const th = thRef.current;
    if (th) {
      th.style.width = `${next}px`;
      th.style.minWidth = `${next}px`;
      th.style.maxWidth = `${next}px`;
    }
    onResize(next);
  }

  function startDrag(event: React.PointerEvent<HTMLSpanElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    startXRef.current = event.clientX;
    startWidthRef.current = latestWidthRef.current;
    setDragging(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  function moveDrag(event: React.PointerEvent<HTMLSpanElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const delta = event.clientX - startXRef.current;
    paintWidth(clamp(startWidthRef.current + delta));
  }

  function endDrag(event: React.PointerEvent<HTMLSpanElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    event.currentTarget.releasePointerCapture(event.pointerId);

    const next = latestWidthRef.current;
    draggingRef.current = false;
    setLiveWidth(next);
    setDragging(false);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    onResizeEnd?.(next);
  }

  return (
    <th
      ref={thRef}
      style={{
        width: liveWidth,
        minWidth: liveWidth,
        maxWidth: liveWidth,
      }}
      className={cn(
        "relative select-none px-2 py-3 font-medium",
        align === "right" && "text-right",
        className
      )}
    >
      <span className="block truncate">{label}</span>
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label={`Redimensionar coluna ${label}`}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={cn(
          "absolute inset-y-0 -right-1 z-20 w-4 cursor-col-resize touch-none",
          "after:absolute after:inset-y-1 after:right-1.5 after:w-0.5 after:rounded-full after:bg-border/70",
          "hover:after:bg-primary/70",
          dragging && "after:bg-primary"
        )}
      />
    </th>
  );
}
