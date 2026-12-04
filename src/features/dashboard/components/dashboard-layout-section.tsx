"use client";

import { useCallback, useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  clampBox,
  type DashboardBox,
  type DashboardLayoutSlot,
} from "@/features/dashboard/lib/dashboard-layout";

type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const EDGE_CURSOR: Record<ResizeEdge, string> = {
  n: "cursor-ns-resize",
  s: "cursor-ns-resize",
  e: "cursor-ew-resize",
  w: "cursor-ew-resize",
  ne: "cursor-nesw-resize",
  nw: "cursor-nwse-resize",
  se: "cursor-nwse-resize",
  sw: "cursor-nesw-resize",
};

const EDGE_CLASS: Record<ResizeEdge, string> = {
  n: "left-3 right-3 top-0 h-2 -translate-y-1/2",
  s: "left-3 right-3 bottom-0 h-2 translate-y-1/2",
  e: "top-3 bottom-3 right-0 w-2 translate-x-1/2",
  w: "top-3 bottom-3 left-0 w-2 -translate-x-1/2",
  ne: "right-0 top-0 h-3 w-3 translate-x-1/2 -translate-y-1/2",
  nw: "left-0 top-0 h-3 w-3 -translate-x-1/2 -translate-y-1/2",
  se: "right-0 bottom-0 h-3 w-3 translate-x-1/2 translate-y-1/2",
  sw: "left-0 bottom-0 h-3 w-3 -translate-x-1/2 translate-y-1/2",
};

function applyResize(
  start: DashboardBox,
  edge: ResizeEdge,
  dx: number,
  dy: number
): DashboardBox {
  let { x, y, width, height } = start;

  if (edge.includes("e")) width = start.width + dx;
  if (edge.includes("s")) height = start.height + dy;
  if (edge.includes("w")) {
    width = start.width - dx;
    x = start.x + dx;
  }
  if (edge.includes("n")) {
    height = start.height - dy;
    y = start.y + dy;
  }

  const clamped = clampBox({ x, y, width, height });

  // Se bateu no mínimo, não empurra a origem no sentido oposto.
  if (edge.includes("w") && clamped.width !== Math.round(width)) {
    clamped.x = start.x + start.width - clamped.width;
  }
  if (edge.includes("n") && clamped.height !== Math.round(height)) {
    clamped.y = start.y + start.height - clamped.height;
  }

  return clampBox(clamped);
}

export function DashboardLayoutSection({
  slot,
  box,
  freeform,
  adjusting,
  onBoxChange,
  className,
  children,
}: {
  slot: DashboardLayoutSlot;
  box: DashboardBox;
  freeform: boolean;
  adjusting: boolean;
  onBoxChange: (slot: DashboardLayoutSlot, box: DashboardBox) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<"move" | ResizeEdge | null>(null);
  const [live, setLive] = useState<DashboardBox | null>(null);

  const current = live ?? box;

  const beginGesture = useCallback(
    (
      event: React.PointerEvent,
      mode: "move" | ResizeEdge,
      computeNext: (dx: number, dy: number) => DashboardBox
    ) => {
      if (!adjusting) return;
      event.preventDefault();
      event.stopPropagation();

      const startX = event.clientX;
      const startY = event.clientY;
      const startBox = { ...box };
      setActive(mode);
      setLive(startBox);

      const onMove = (moveEvent: PointerEvent) => {
        const next = computeNext(
          moveEvent.clientX - startX,
          moveEvent.clientY - startY
        );
        setLive(next);
      };

      const onUp = (upEvent: PointerEvent) => {
        const next = computeNext(
          upEvent.clientX - startX,
          upEvent.clientY - startY
        );
        onBoxChange(slot, next);
        setLive(null);
        setActive(null);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [adjusting, box, onBoxChange, slot]
  );

  const startMove = (event: React.PointerEvent) => {
    beginGesture(event, "move", (dx, dy) =>
      clampBox({
        ...box,
        x: box.x + dx,
        y: box.y + dy,
      })
    );
  };

  const startResize = (edge: ResizeEdge) => (event: React.PointerEvent) => {
    beginGesture(event, edge, (dx, dy) => applyResize(box, edge, dx, dy));
  };

  return (
    <div
      ref={shellRef}
      data-dashboard-slot={slot}
      data-dashboard-box={JSON.stringify(current)}
      className={cn(
        "relative min-w-0",
        freeform ? "absolute overflow-hidden" : "w-full",
        adjusting && "z-10 select-none",
        className
      )}
      style={
        freeform
          ? {
              left: current.x,
              top: current.y,
              width: current.width,
              height: current.height,
            }
          : undefined
      }
    >
      <div
        className={cn(
          freeform && "h-full overflow-auto [&>*]:min-h-full"
        )}
      >
        {children}
      </div>

      {adjusting ? (
        <>
          <div className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-primary/55" />

          <div className="pointer-events-none absolute -top-3 left-3 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground shadow-sm">
            {current.width}×{current.height} · {current.x},{current.y}
          </div>

          <button
            type="button"
            aria-label={`Mover ${slot}`}
            onPointerDown={startMove}
            className={cn(
              "absolute left-1/2 top-2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-full",
              "cursor-grab bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground shadow-md active:cursor-grabbing",
              active === "move" && "scale-105"
            )}
          >
            <GripVertical className="h-3.5 w-3.5" />
            Arrastar
          </button>

          {(Object.keys(EDGE_CLASS) as ResizeEdge[]).map((edge) => (
            <button
              key={edge}
              type="button"
              aria-label={`Redimensionar ${slot} ${edge}`}
              onPointerDown={startResize(edge)}
              className={cn(
                "absolute z-30 rounded-full bg-primary shadow-md",
                EDGE_CLASS[edge],
                EDGE_CURSOR[edge],
                active === edge && "scale-125"
              )}
            />
          ))}
        </>
      ) : null}
    </div>
  );
}
