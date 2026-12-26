import type { AvailabilitySlotDto } from "../domain/types.js";

export interface OverlappingSlot {
  readonly dayOfWeek: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly durationMinutes: number;
}

/**
 * Compute per-day intersections between two users' weekly UTC availability slots.
 * Only intersections meeting or exceeding `minMinutes` are returned.
 */
export function computeOverlaps(
  slotsA: readonly AvailabilitySlotDto[],
  slotsB: readonly AvailabilitySlotDto[],
  minMinutes = 30,
): readonly OverlappingSlot[] {
  const overlaps: OverlappingSlot[] = [];

  for (const a of slotsA) {
    for (const b of slotsB) {
      if (a.dayOfWeek !== b.dayOfWeek) continue;
      const startMinute = Math.max(a.startMinute, b.startMinute);
      const endMinute = Math.min(a.endMinute, b.endMinute);
      const durationMinutes = endMinute - startMinute;
      if (durationMinutes >= minMinutes) {
        overlaps.push({
          dayOfWeek: a.dayOfWeek,
          startMinute,
          endMinute,
          durationMinutes,
        });
      }
    }
  }

  // Merge overlapping windows per day so double-listed slots never inflate scores or minutes.
  overlaps.sort((x, y) => {
    if (x.dayOfWeek !== y.dayOfWeek) return x.dayOfWeek - y.dayOfWeek;
    if (x.startMinute !== y.startMinute) return x.startMinute - y.startMinute;
    return y.endMinute - x.endMinute;
  });

  const merged: OverlappingSlot[] = [];
  for (const item of overlaps) {
    const prev = merged[merged.length - 1];
    if (prev && prev.dayOfWeek === item.dayOfWeek && item.startMinute <= prev.endMinute) {
      const endMinute = Math.max(prev.endMinute, item.endMinute);
      merged[merged.length - 1] = {
        dayOfWeek: prev.dayOfWeek,
        startMinute: prev.startMinute,
        endMinute,
        durationMinutes: endMinute - prev.startMinute,
      };
    } else {
      merged.push(item);
    }
  }

  return merged;
}
