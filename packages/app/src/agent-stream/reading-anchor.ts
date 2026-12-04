interface RowGeometry {
  id: string;
  top: number;
  height: number;
}

// A row must clear the reading line before the next row takes ownership.
const READING_POSITION_OFFSET_PX = 8;
export interface ReadingRowReplacements {
  get(id: string): string | undefined;
}
const NO_REPLACEMENTS: ReadingRowReplacements = new Map();

// Paseo #11538: the anchored row lost its layout box (collapsed or hidden). Hand the anchor to
// the next visible row after it, else the nearest visible row before it, keeping the reader's
// position relative to that row.
function findHiddenAnchorReplacement(input: {
  previousGeometry: readonly RowGeometry[];
  rows: readonly RowGeometry[];
  anchorId: string;
  originalAnchorId: string;
  baseScrollTop: number;
}): { row: RowGeometry; correctedTop: number } | null {
  const { previousGeometry, rows, anchorId, originalAnchorId, baseScrollTop } = input;
  const oldIndex = previousGeometry.findIndex(
    (row) => row.id === anchorId || row.id === originalAnchorId,
  );
  const oldAnchor = oldIndex >= 0 ? previousGeometry[oldIndex] : undefined;
  if (!oldAnchor) {
    return null;
  }
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  for (let index = oldIndex + 1; index < previousGeometry.length; index += 1) {
    const candidate = rowsById.get(previousGeometry[index]!.id);
    if (!candidate) continue;
    return {
      row: candidate,
      correctedTop: Math.max(
        0,
        Math.min(baseScrollTop, oldAnchor.top) + (candidate.top - oldAnchor.top),
      ),
    };
  }
  for (let index = oldIndex - 1; index >= 0; index -= 1) {
    const oldPrev = previousGeometry[index]!;
    const candidate = rowsById.get(oldPrev.id);
    if (!candidate) continue;
    return {
      row: candidate,
      correctedTop: Math.max(
        0,
        baseScrollTop + (candidate.top + candidate.height) - (oldPrev.top + oldPrev.height),
      ),
    };
  }
  return null;
}

// Content coordinates survive user scrolling. Layout commits replace the geometry;
// scroll events reuse it, without another DOM measurement pass.
export function createReadingAnchor() {
  let anchor: { id: string; top: number } | null = null;
  let geometry: readonly RowGeometry[] = [];
  const readingRow = (scrollTop: number) =>
    geometry.find((row) => row.top + row.height > scrollTop + READING_POSITION_OFFSET_PX);
  const getRowId = (replacements = NO_REPLACEMENTS) =>
    anchor ? (replacements.get(anchor.id) ?? anchor.id) : null;
  const project = (
    scrollTop: number,
    row: Pick<RowGeometry, "id" | "top"> | undefined,
    replacements = NO_REPLACEMENTS,
  ) => scrollTop + (anchor && row && row.id === getRowId(replacements) ? row.top - anchor.top : 0);
  return {
    getRowId,
    getReadingRowId: (scrollTop: number) =>
      readingRow(scrollTop)?.id ?? geometry.at(-1)?.id ?? null,
    project,
    reset() {
      anchor = null;
    },
    scroll(scrollTop: number) {
      const next = readingRow(scrollTop);
      anchor = next ? { id: next.id, top: next.top } : null;
    },
    reconcile(
      scrollTop: number,
      rows: readonly RowGeometry[],
      userScrolled = false,
      replacements = NO_REPLACEMENTS,
      hiddenRowIds?: ReadonlySet<string>,
    ): number {
      const previousGeometry = geometry;
      geometry = rows;
      const anchorId = getRowId(replacements);
      const previous = anchor && rows.find((row) => row.id === anchorId);
      if (anchor && !previous && !userScrolled) {
        // The first virtualized commit can precede its mounted range. Keep the
        // pinned reader until it mounts, rather than adopting an unrelated row.
        if (!anchorId || !hiddenRowIds?.has(anchorId)) return scrollTop;
        const replacement = findHiddenAnchorReplacement({
          previousGeometry,
          rows,
          anchorId,
          originalAnchorId: anchor.id,
          baseScrollTop: scrollTop,
        });
        if (replacement) {
          anchor = { id: replacement.row.id, top: replacement.row.top };
          return replacement.correctedTop;
        }
        const fallback = readingRow(scrollTop);
        anchor = fallback ? { id: fallback.id, top: fallback.top } : null;
        return scrollTop;
      }
      const correctedTop = project(scrollTop, previous ?? undefined, replacements);
      // A prepend can expose the bottom of an estimated row above the reader.
      // Do not transfer ownership to it until the user moves the reading position.
      const next = previous && !userScrolled ? previous : readingRow(correctedTop);
      anchor = next ? { id: next.id, top: next.top } : null;
      return correctedTop;
    },
  };
}
