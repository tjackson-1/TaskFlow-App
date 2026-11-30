// Builds the text of an .ics (iCalendar) file from calendar events.
 
export interface IcsEvent {
  event_id: number;
  title: string;
  description?: string | null;
  start_time: string;
  end_time: string;
  location?: string | null;
}
 
const pad = (n: number) => String(n).padStart(2, "0");
 
// UTC
const toUtcStamp = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
  `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
 
// local calendar date
const toLocalDateStamp = (d: Date) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
 
const isLocalMidnight = (d: Date) =>
  d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
 
// "YYYY-MM-DD" strings treated as local dates, else is a timestamp
const parseValue = (value: string) => {
  if (value.length === 10) {
    const [y, m, d] = value.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(value);
};
 
// escape characters that have a special meaning in iCalendar text
const escapeText = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
 
// longer lines continue on the next line after a space
const foldLine = (line: string) => {
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of Array.from(line)) {
    const cp = ch.codePointAt(0)!;
    const len = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (bytes + len > 75) {
      out.push(current);
      current = " ";
      bytes = 1;
    }
    current += ch;
    bytes += len;
  }
  out.push(current);
  return out.join("\r\n");
};
 
export function buildIcs(events: IcsEvent[]): string {
  const stamp = toUtcStamp(new Date());
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TaskFlow//Calendar Export//EN",
    "CALSCALE:GREGORIAN",
  ];
 
  for (const ev of events) {
    const start = parseValue(ev.start_time);
    let end = parseValue(ev.end_time);
    if (isNaN(start.getTime())) continue; // skip rows with a bad date
    if (isNaN(end.getTime()) || end < start) end = start;
 
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${ev.event_id}@taskflow`);
    lines.push(`DTSTAMP:${stamp}`);
 
    // events saved without a time sit at local midnight, so export them as all-day events
    const allDay = isLocalMidnight(start) && (end.getTime() === start.getTime() || isLocalMidnight(end));
    if (allDay) {
      const nextDay = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${toLocalDateStamp(start)}`);
      lines.push(`DTEND;VALUE=DATE:${toLocalDateStamp(nextDay)}`);
    } else {
      lines.push(`DTSTART:${toUtcStamp(start)}`);
      lines.push(`DTEND:${toUtcStamp(end)}`);
    }
 
    lines.push(`SUMMARY:${escapeText(ev.title || "Untitled event")}`);
    if (ev.description) lines.push(`DESCRIPTION:${escapeText(ev.description)}`);
    if (ev.location) lines.push(`LOCATION:${escapeText(ev.location)}`);
    lines.push("END:VEVENT");
  }
 
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
 