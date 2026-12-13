// Data access. All data comes from the Google Sheet web app; each load keeps a copy in this
// browser so the prototype still works (and saves locally) when no Sheet is connected.
const KEY = 'zmp-data';
export const getUrl = () => localStorage.getItem('zmp-sheet-url') || '';
export const setUrl = url => localStorage.setItem('zmp-sheet-url', url.trim());

const copy = () => { const d = JSON.parse(localStorage.getItem(KEY) || 'null'); return d?.tables ? d : null; };
const keep = d => localStorage.setItem(KEY, JSON.stringify(d));

// No Content-Type header: a text/plain POST avoids the CORS preflight Apps Script can't answer.
const post = body => fetch(getUrl(), { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());

export class DataError extends Error {}

export async function load() {
  if (!getUrl()) {
    const d = copy();
    if (!d) throw new DataError('none');
    return d;
  }
  const r = await fetch(getUrl());
  if (!r.ok) throw new Error(`Sheet returned ${r.status}`);
  const d = await r.json();
  if (!d.tables) throw new DataError('old-script');
  keep(d);
  return d;
}

export async function saveMeeting(meeting, log) {
  if (getUrl()) return post({ action: 'save', meeting, log });
  const d = copy();
  const i = d.meetings.findIndex(m => m.id === meeting.id);
  if (i >= 0) d.meetings[i] = meeting; else d.meetings.push(meeting);
  if (log) d.log.push({ meetingId: meeting.id, ...log });
  keep(d);
}

export async function saveTables(tables) {
  if (getUrl()) return post({ action: 'tables', tables });
  const d = copy();
  Object.assign(d.tables, tables);
  keep(d);
}

// Reset re-seeds the Sheet's sample data, so it needs the Sheet.
export async function reset() {
  if (!getUrl()) throw new Error('Connect the Google Sheet to reset the sample data.');
  return post({ action: 'reset' });
}
