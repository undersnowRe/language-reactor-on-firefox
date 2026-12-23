import {identifySource,parseTime} from './source.mjs';

export const LOOPBACK_MAX_GAP=2;
export const LOOPBACK_MAX_SPAN=118;

// Exact same shape/values as the segment sent to rpc('capture').
export function loopbackSegment(row) {
  return {url:row.url,start:row.start,end:row.end,fieldIndex:row.fieldIndex};
}

// Plan PC-wide loopback groups: chronological, same video, adjacent gap <= maxGap,
// and bounded by maxSpan (both overall span and summed row duration).
export function planLoopback(rows, {maxGap=LOOPBACK_MAX_GAP,maxSpan=LOOPBACK_MAX_SPAN}={}) {
  const items=[], oversized=[], invalid=[];
  for (const row of rows ?? []) {
    const source=identifySource(row?.url);
    const start=parseTime(row?.start), end=parseTime(row?.end);
    if (!source || start == null || end == null || !(end > start)) { invalid.push(row); continue; }
    const duration=end-start;
    if (duration > maxSpan) { oversized.push(row); continue; }
    items.push({row,key:source.key,start,end,duration});
  }
  items.sort((a,b)=>a.start-b.start || a.end-b.end || a.duration-b.duration);
  const groups=[];
  for (const item of items) {
    const last=groups[groups.length-1];
    if (last) {
      const gap=item.start-last.end;
      const end=Math.max(last.end,item.end);
      const duration=last.duration+item.duration;
      if (last.key === item.key && gap <= maxGap && end-last.start <= maxSpan && duration <= maxSpan) {
        last.rows.push(item.row);
        last.segments.push(loopbackSegment(item.row));
        last.end=end;
        last.duration=duration;
        continue;
      }
    }
    groups.push({key:item.key,start:item.start,end:item.end,duration:item.duration,
      rows:[item.row],segments:[loopbackSegment(item.row)]});
  }
  return {groups,oversized,invalid};
}

export function groupLoopback(rows, options) {
  return planLoopback(rows, options).groups;
}
