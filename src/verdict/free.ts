const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export type LedgerEvent = {
  url: string;
  paidAt: string | null;
  deliveredAt: string | null;
};

export function freeVerdict(
  url: string,
  events: LedgerEvent[],
  now: Date,
): { paidTests30d: number; delivered30d: number } {
  const end = now.getTime();
  const start = end - WINDOW_MS;
  let paidTests30d = 0;
  let delivered30d = 0;

  for (const event of events) {
    if (event.url !== url) continue;
    if (event.paidAt !== null && inside(event.paidAt, start, end)) paidTests30d += 1;
    if (event.deliveredAt !== null && inside(event.deliveredAt, start, end)) delivered30d += 1;
  }

  return { paidTests30d, delivered30d };
}

function inside(iso: string, start: number, end: number): boolean {
  const time = Date.parse(iso);
  return time > start && time <= end;
}
