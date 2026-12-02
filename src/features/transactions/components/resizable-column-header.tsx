"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export function ResizableColumnHeader({
  label,
  width,
  minWidth = 56,
  maxWidth = 480,
  align = "left",
  className,
  onResize,
}: {
  label: string;
  width: number;
  minWidth?: number;
  maxWidth?: number;
  align?: "left" | "right";
  className?: string;
  onResize: (width: number) => void;
}) {
  const startX = useRef(0);
  const startWidth = useRef(width);
  const [dragging, setDragging] = useState(false);

  const onPointerMove = useCallback(
    (event: PointerEvent) => {
      const delta = event.clientX - startX.current;
      const next = Math.min(
        maxWidth,
        Math.max(minWidth, Math.round(startWidth.current + delta))
      );
      onResize(next);
    },
    [maxWidth, minWidth, onResize]
  );

  const onPointerUp = useCallback(() => {
    setDragging(false);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
  }, [onPointerMove]);

  useEffect(() => {
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [onPointerMove, onPointerUp]);

  function startDrag(event: React.PointerEvent<HTMLSpanElement>) {
    event.preventDefault();
    event.stopPropagation();
    startX.current = event.clientX;
    startWidth.current = width;
    setDragging(true);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  return (
    <th
      style={{ width, minWidth: width, maxWidth: width }}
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
        className={cn(
          "absolute inset-y-0 right-0 z-10 w-3 cursor-col-resize touch-none",
          "after:absolute after:inset-y-2 after:right-1 after:w-px after:bg-border/80",
          dragging && "after:bg-primary"
        )}
      />
    </th>
  );
}
