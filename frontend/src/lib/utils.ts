export { cn } from "cn";

export function formatStudyTime(minutes: number): string {
  const safeMinutes = Math.max(0, Number.isFinite(minutes) ? minutes : 0);
  if (safeMinutes >= 60) {
    return `${(safeMinutes / 60).toFixed(1)}h`;
  }
  return `${Math.round(safeMinutes)}m`;
}
