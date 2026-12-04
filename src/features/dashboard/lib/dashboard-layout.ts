export const DASHBOARD_LAYOUT_STORAGE_KEY =
  "gdfinances.dashboard-layout.v7" as const;

export type DashboardLayoutSlot =
  | "expenseCategories"
  | "incomeCategories"
  | "topExpenses";

export type DashboardBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type DashboardLayout = {
  freeform: boolean;
  boxes: Record<DashboardLayoutSlot, DashboardBox>;
};

export const DASHBOARD_LAYOUT_SLOTS: DashboardLayoutSlot[] = [
  "expenseCategories",
  "incomeCategories",
  "topExpenses",
];

export const DASHBOARD_LAYOUT_LABELS: Record<DashboardLayoutSlot, string> = {
  expenseCategories: "Despesas por categoria",
  incomeCategories: "Receitas por categoria",
  topExpenses: "Maiores gastos",
};

export const DASHBOARD_BOX_LIMITS = {
  minWidth: 280,
  minHeight: 160,
  maxWidth: 2400,
  maxHeight: 1600,
} as const;

/** Defaults stacked; usados só até o 1º ajuste capturar o DOM. */
export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayout = {
  freeform: false,
  boxes: {
    expenseCategories: { x: 0, y: 0, width: 540, height: 340 },
    incomeCategories: { x: 560, y: 0, width: 540, height: 340 },
    topExpenses: { x: 0, y: 360, width: 540, height: 360 },
  },
};

export function clampBox(box: DashboardBox): DashboardBox {
  return {
    x: Math.max(0, Math.round(box.x)),
    y: Math.max(0, Math.round(box.y)),
    width: Math.round(
      Math.min(
        DASHBOARD_BOX_LIMITS.maxWidth,
        Math.max(DASHBOARD_BOX_LIMITS.minWidth, box.width)
      )
    ),
    height: Math.round(
      Math.min(
        DASHBOARD_BOX_LIMITS.maxHeight,
        Math.max(DASHBOARD_BOX_LIMITS.minHeight, box.height)
      )
    ),
  };
}

function parseBox(raw: unknown, fallback: DashboardBox): DashboardBox {
  if (!raw || typeof raw !== "object") return { ...fallback };
  const value = raw as Record<string, unknown>;
  return clampBox({
    x: typeof value.x === "number" ? value.x : fallback.x,
    y: typeof value.y === "number" ? value.y : fallback.y,
    width: typeof value.width === "number" ? value.width : fallback.width,
    height: typeof value.height === "number" ? value.height : fallback.height,
  });
}

function splitSharedBox(shared: DashboardBox): {
  left: DashboardBox;
  right: DashboardBox;
} {
  const gap = 16;
  const half = Math.max(
    DASHBOARD_BOX_LIMITS.minWidth,
    Math.floor((shared.width - gap) / 2)
  );
  return {
    left: clampBox({ ...shared, width: half }),
    right: clampBox({
      ...shared,
      x: shared.x + half + gap,
      width: half,
    }),
  };
}

function emptyLayout(): DashboardLayout {
  return {
    freeform: false,
    boxes: {
      expenseCategories: {
        ...DEFAULT_DASHBOARD_LAYOUT.boxes.expenseCategories,
      },
      incomeCategories: { ...DEFAULT_DASHBOARD_LAYOUT.boxes.incomeCategories },
      topExpenses: { ...DEFAULT_DASHBOARD_LAYOUT.boxes.topExpenses },
    },
  };
}

export function parseDashboardLayout(raw: unknown): DashboardLayout {
  const base = emptyLayout();
  if (!raw || typeof raw !== "object") return base;
  const value = raw as Record<string, unknown>;

  base.freeform = Boolean(value.freeform);
  const boxes = value.boxes;
  if (boxes && typeof boxes === "object") {
    const boxMap = boxes as Record<string, unknown>;

    if (boxMap.categories && !boxMap.expenseCategories) {
      const shared = parseBox(
        boxMap.categories,
        DEFAULT_DASHBOARD_LAYOUT.boxes.expenseCategories
      );
      const split = splitSharedBox(shared);
      base.boxes.expenseCategories = split.left;
      base.boxes.incomeCategories = split.right;
    }

    for (const slot of DASHBOARD_LAYOUT_SLOTS) {
      if (boxMap[slot]) {
        base.boxes[slot] = parseBox(boxMap[slot], base.boxes[slot]);
      }
    }
  }

  return base;
}

export function readDashboardLayout(): DashboardLayout {
  if (typeof window === "undefined") return emptyLayout();
  try {
    const raw = window.localStorage.getItem(DASHBOARD_LAYOUT_STORAGE_KEY);
    if (!raw) return emptyLayout();
    return parseDashboardLayout(JSON.parse(raw));
  } catch {
    return emptyLayout();
  }
}

export function writeDashboardLayout(layout: DashboardLayout) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(
    DASHBOARD_LAYOUT_STORAGE_KEY,
    JSON.stringify(layout)
  );
}

export function canvasHeightFromLayout(layout: DashboardLayout) {
  let max = 0;
  for (const slot of DASHBOARD_LAYOUT_SLOTS) {
    const box = layout.boxes[slot];
    max = Math.max(max, box.y + box.height);
  }
  return max + 24;
}
