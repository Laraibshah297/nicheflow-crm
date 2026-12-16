/**
 * Side-by-side layout for overlapping events in one day column. Events that overlap (directly or
 * through a chain) form a cluster; each gets the first free lane, and every event in a cluster is
 * drawn 1/lanes wide. Pure: unit-tested and safe on server or client.
 */
export type Span = { id: string; start: number; end: number };
export type Placed = { id: string; lane: number; lanes: number };

export function layoutDay(spans: Span[]): Map<string, Placed> {
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id));
  const out = new Map<string, Placed>();
  let cluster: Placed[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    for (const p of cluster) p.lanes = laneEnds.length;
    cluster = [];
    laneEnds = [];
  };
  for (const s of sorted) {
    const end = Math.max(s.end, s.start + 1);
    if (s.start >= clusterEnd) flush();
    let lane = laneEnds.findIndex((e) => e <= s.start);
    if (lane === -1) lane = laneEnds.push(end) - 1;
    else laneEnds[lane] = end;
    const placed = { id: s.id, lane, lanes: 1 };
    cluster.push(placed);
    out.set(s.id, placed);
    clusterEnd = Math.max(clusterEnd, end);
  }
  flush();
  return out;
}

/** Visible hour window: 08–18 by default, stretched to fit the week's events. */
export function hourWindow(spans: { start: number; end: number }[], min = 8, max = 18): { from: number; to: number } {
  let from = min;
  let to = max;
  for (const s of spans) {
    from = Math.min(from, Math.floor(s.start / 60));
    to = Math.max(to, Math.ceil(Math.min(s.end, 24 * 60) / 60));
  }
  return { from: Math.max(0, from), to: Math.min(24, Math.max(to, from + 1)) };
}
