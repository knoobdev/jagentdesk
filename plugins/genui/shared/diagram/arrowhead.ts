// Triangle whose tip sits on the target's border, pointing the way the edge enters.
export function arrowheadStyle(at: { x: number; y: number; direction: "up" | "down" | "left" | "right" }, color: string, size: number) {
  const { x, y, direction } = at;
  const t = "transparent";
  switch (direction) {
    case "down":
      return { left: x - size, top: y - size * 2, borderLeftWidth: size, borderRightWidth: size, borderTopWidth: size * 2, borderLeftColor: t, borderRightColor: t, borderTopColor: color };
    case "up":
      return { left: x - size, top: y, borderLeftWidth: size, borderRightWidth: size, borderBottomWidth: size * 2, borderLeftColor: t, borderRightColor: t, borderBottomColor: color };
    case "right":
      return { left: x - size * 2, top: y - size, borderTopWidth: size, borderBottomWidth: size, borderLeftWidth: size * 2, borderTopColor: t, borderBottomColor: t, borderLeftColor: color };
    case "left":
      return { left: x, top: y - size, borderTopWidth: size, borderBottomWidth: size, borderRightWidth: size * 2, borderTopColor: t, borderBottomColor: t, borderRightColor: color };
  }
}
