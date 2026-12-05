export function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function groupLabel(timestamp: number): string {
  const now = new Date();
  const date = new Date(timestamp);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (timestamp >= startOfToday) return "Today";
  if (timestamp >= startOfToday - 86_400_000) return "Yesterday";
  if (timestamp >= startOfToday - 7 * 86_400_000) return "This week";
  return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

export function excerpt(text: string, length = 90): string {
  const cleaned = text.replace(/^Speaker \d+:\s*/gm, "").replace(/\s+/g, " ").trim();
  return cleaned.length > length ? `${cleaned.slice(0, length).trimEnd()}…` : cleaned;
}

export function readingMinutes(words: number): number {
  return Math.max(1, Math.round(words / 200));
}
