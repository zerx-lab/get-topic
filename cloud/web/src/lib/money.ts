// formatCents renders an int64 cent amount as a yuan string (¥1.20).
export function formatCents(cents: bigint | number): string {
  return `¥${(Number(cents) / 100).toFixed(2)}`;
}
