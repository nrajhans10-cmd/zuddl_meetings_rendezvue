// Prototype backend: paste into the Sheet's Extensions > Apps Script, deploy as a web app.
// Every name, number and option the prototype shows lives in this Sheet's tabs. The first load
// seeds them with fictional sample data; Reset in the prototype seeds them again.
const SHEET_ID = '1pddMgnKiMiWPA9tWI3reZ70sfmuXJDy0jJHNMijArUk';
const REF_TABS = ['config', 'events', 'accounts', 'people', 'execs', 'rooms', 'meetingTypes', 'options', 'walkups'];
const MEETING_COLS = ['id', 'event', 'account', 'stage', 'rep', 'room', 'day', 'time', 'updated', 'json'];
const LOG_COLS = ['meetingId', 'stage', 'at', 'by'];

const ss_ = () => SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(SHEET_ID);

// Tab rows as objects keyed by the header row; every cell is read as text.
function read_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const [head, ...rows] = sh.getDataRange().getDisplayValues();
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

// Replace a tab's contents in one write. Plain-text format stops Sheets turning '09:00' into a time.
function write_(name, rows, header) {
  header = header || Object.keys(rows[0]);
  const sh = ss_().getSheetByName(name) || ss_().insertSheet(name);
  sh.clear();
  const values = [header, ...rows.map(r => header.map(h => (r[h] == null ? '' : String(r[h]))))];
  sh.getRange(1, 1, values.length, header.length).setNumberFormat('@').setValues(values);
  sh.setFrozenRows(1);
}

function append_(name, header, row) {
  if (!ss_().getSheetByName(name)) write_(name, [], header);
  const sh = ss_().getSheetByName(name);
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]);
}

const meetingRow_ = m => ({ id: m.id, event: m.event, account: m.account, stage: m.stage, rep: m.rep, room: m.room || '',
  day: m.day || '', time: m.time || '', updated: new Date().toISOString(), json: JSON.stringify(m) });

// Writes the sample data. keepMine keeps meetings made in the prototype (first seed only).
function seed_(keepMine) {
  const s = seedTables();
  REF_TABS.forEach(n => write_(n, s.tables[n]));
  const mine = keepMine ? read_('meetings').map(r => JSON.parse(r.json)).filter(m => !m.history) : [];
  write_('meetings', [...s.meetings, ...mine].map(meetingRow_), MEETING_COLS);
  if (!keepMine || !ss_().getSheetByName('log')) write_('log', [], LOG_COLS);
  const old = ss_().getSheetByName('setup'); // replaced by the tabs above
  if (old) ss_().deleteSheet(old);
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function doGet() {
  withLock_(() => { if (REF_TABS.some(n => !read_(n).length)) seed_(true); });
  return out_({
    tables: Object.fromEntries(REF_TABS.map(n => [n, read_(n)])),
    meetings: read_('meetings').map(r => JSON.parse(r.json)),
    log: read_('log'),
  });
}

// Body is sent as text/plain so the browser skips the CORS preflight Apps Script can't answer.
function doPost(e) {
  const body = JSON.parse(e.postData.contents);
  return withLock_(() => {
    if (body.action === 'save') {
      const m = body.meeting, row = meetingRow_(m), sh = ss_().getSheetByName('meetings');
      const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(r => r[0]);
      const i = ids.indexOf(m.id);
      if (i > 0) sh.getRange(i + 1, 1, 1, MEETING_COLS.length).setNumberFormat('@').setValues([MEETING_COLS.map(c => row[c])]);
      else append_('meetings', MEETING_COLS, MEETING_COLS.map(c => row[c]));
      if (body.log) append_('log', LOG_COLS, [m.id, body.log.stage, body.log.at, body.log.by]);
    } else if (body.action === 'tables') {
      // Event setup saves the tabs it edits; only reference tabs are accepted.
      Object.entries(body.tables).filter(([n]) => REF_TABS.includes(n)).forEach(([n, rows]) => write_(n, rows));
    } else if (body.action === 'reset') {
      seed_(false);
    }
    return out_({ ok: true });
  });
}

// ---------- sample data (fictional). Cells are text: lists use '; ', flags use yes/no.

function seedTables() {
  const days = ['Tue 27 Apr', 'Wed 28 Apr'];
  const slots = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30'];
  const types = ['Exec briefing', 'Customer meeting', 'Partner meeting', 'Media'];
  const outcomes = ['Strong interest', 'Neutral', 'Not a fit'];
  const nextSteps = ['Demo', 'Proposal', 'Follow-up call', 'None'];
  const accounts = [
    { name: 'Contoso Bank', owner: 'Riley Chen', tier: 'Tier 1', contact: 'Hana Ito, CISO', target: 'yes' },
    { name: 'Fabrikam Health', owner: 'Riley Chen', tier: 'Tier 1', contact: 'Omar Haddad, VP Security', target: 'yes' },
    { name: 'Tailspin Air', owner: 'Jordan Blake', tier: 'Tier 2', contact: 'Grace Wu, Head of IT', target: 'yes' },
    { name: 'Litware Retail', owner: 'Jordan Blake', tier: 'Tier 2', contact: 'Leo Moreau, CIO', target: 'no' },
    { name: 'Adatum Energy', owner: 'Sam Rivera', tier: 'Tier 3', contact: 'Ava Novak, Security Lead', target: 'no' },
  ].map(a => ({ ...a, ea: '', busy: '' }));
  // Test personas. ea + busy: the customer's assistant gets the invite and checks this calendar.
  const personaAccounts = [
    { name: 'Spark Works Inc.', owner: 'Richelle Joseph', tier: 'Tier 1', contact: 'Nachiketa Rajhans, CTO', target: 'yes', ea: 'Seiya Soin',
      busy: 'Tue 27 Apr 09:00; Tue 27 Apr 09:30; Tue 27 Apr 10:00; Tue 27 Apr 11:30; Tue 27 Apr 13:00; Tue 27 Apr 13:30; Tue 27 Apr 15:00; Tue 27 Apr 15:30; Wed 28 Apr 09:00; Wed 28 Apr 10:00; Wed 28 Apr 10:30; Wed 28 Apr 14:00; Wed 28 Apr 14:30' },
    { name: 'Unify Apps', owner: 'Richelle Joseph', tier: 'Tier 1', contact: 'Pavitar Singh, CTO', target: 'yes', ea: 'Supriya Kumari',
      busy: 'Tue 27 Apr 10:00; Tue 27 Apr 10:30; Tue 27 Apr 11:00; Tue 27 Apr 13:30; Tue 27 Apr 14:00; Tue 27 Apr 16:00; Tue 27 Apr 16:30; Wed 28 Apr 09:30; Wed 28 Apr 11:00; Wed 28 Apr 11:30; Wed 28 Apr 13:00; Wed 28 Apr 15:00' },
    { name: 'Convolute Pvt Ltd', owner: 'Richelle Joseph', tier: 'Tier 2', contact: 'Shubham Singh, Engineering Director', target: 'yes', ea: '', busy: '' },
  ];
  // n = sample meetings generated for each event (160 in all).
  const events = [
    { name: 'CloudExpo 2026', segment: 'Sponsored', target: 40, live: 'no', date: '2026-04-28', n: 44 },
    { name: 'Northwind Connect 2026', segment: 'Owned', target: 80, live: 'no', date: '2026-10-13', n: 86 },
    { name: 'CyberSummit 2027', segment: 'Sponsored', target: 60, live: 'yes', date: '2027-04-27', n: 30 },
  ];
  const reps = ['Alex Morgan', 'Taylor Brooks', 'Casey Nguyen'];
  const tables = {
    config: [
      ['company', 'Addendum Inc.'], ['crm', 'Salesforce'], ['calendar', 'Outlook'], ['currency', '$'],
      ['days', days.join('; ')], ['slots', slots.join('; ')], ['slotMinutes', 30], ['renudges', 1],
      ['attributionDays', 30], ['defaultGroupSize', 4],
    ].map(([key, value]) => ({ key, value })),
    events: events.map(({ n, ...e }) => e),
    accounts: [...accounts, ...personaAccounts],
    // The first Rep is the one the prototype plays; Leadership is who the results dashboard is for.
    people: [
      ['Mitchell Green', 'Rep', 'Sales rep'], ...reps.map(n => [n, 'Rep', 'Sales rep']),
      ['Richelle Joseph', 'Account manager', 'Account manager'], ['Anurag Barai', 'Leadership', 'CMO'],
    ].map(([name, role, title]) => ({ name, role, title, email: `${name.toLowerCase().replace(' ', '.')}@addendum.example` })),
    execs: [
      { id: 'E1', name: 'Dana Whitfield', title: 'CEO', ea: 'Priya Raman', busy: 'Tue 27 Apr 15:30; Wed 28 Apr 13:00' },
      { id: 'E2', name: 'Marcus Lee', title: 'Chief Revenue Officer', ea: 'Jo Kim', busy: 'Tue 27 Apr 14:00; Wed 28 Apr 10:00' },
      { id: 'E3', name: 'Elena Ortiz', title: 'CTO', ea: 'Sam Patel', busy: 'Tue 27 Apr 11:00' },
    ],
    // onlyFor: a dedicated room goes only to meetings with this exec id or of this meeting type.
    rooms: [
      { id: 'R1', name: 'Exec Suite', seats: 8, kind: 'Dedicated', onlyFor: 'E1', note: 'CEO only' },
      { id: 'R2', name: 'Media Room', seats: 4, kind: 'Dedicated', onlyFor: 'Media', note: 'Media only' },
      { id: 'R3', name: 'Pod A', seats: 6, kind: 'Pooled', onlyFor: '', note: '' },
      { id: 'R4', name: 'Pod B', seats: 6, kind: 'Pooled', onlyFor: '', note: '' },
      { id: 'R5', name: 'Booth table 1', seats: 4, kind: 'Pooled', onlyFor: '', note: '' },
      { id: 'R6', name: 'Booth table 2', seats: 4, kind: 'Pooled', onlyFor: '', note: '' },
    ],
    meetingTypes: types.map(name => ({ name, needsApproval: name === 'Partner meeting' ? 'no' : 'yes' })),
    options: [
      ...outcomes.map(value => ({ list: 'outcome', value, amount: '' })),
      ...nextSteps.map(value => ({ list: 'nextStep', value, amount: '' })),
      { list: 'opportunity', value: 'No opportunity', amount: 0 },
      { list: 'opportunity', value: 'Existing opportunity', amount: 75000 },
      { list: 'opportunity', value: 'New opportunity', amount: 40000 },
    ],
    walkups: [
      { name: 'Mia Torres', account: 'Tailspin Air', groupSize: 2, type: 'Customer meeting', day: days[0], time: '11:30' },
      { name: 'Noah Becker', account: 'Litware Retail', groupSize: 2, type: 'Customer meeting', day: days[0], time: '13:30' },
      { name: 'Zoe Clarke', account: 'Adatum Energy', groupSize: 3, type: 'Partner meeting', day: days[1], time: '10:30' },
      { name: 'Alok Kumar', account: 'Convolute Pvt Ltd', groupSize: 1, type: 'Customer meeting', day: days[0], time: '14:00' },
    ],
  };

  // Seeded random numbers, so the sample meetings are identical on every reset.
  let seed = 42;
  const r = () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = a => a[Math.floor(r() * a.length)];
  const meetings = [];
  events.forEach(h => {
    for (let i = 0; i < h.n; i++) {
      const roll = r();
      const cohort = roll < 0.6 ? 'Pre-booked' : roll < 0.85 ? 'Booked onsite' : 'Ad hoc';
      const execs = cohort === 'Ad hoc' ? [] : r() < 0.5 ? [pick(['E1', 'E2', 'E3'])] : [];
      const requestedAt = Date.UTC(2026, 3, 1) + Math.floor(r() * 20) * 864e5;
      const approvals = {};
      execs.forEach(e => {
        const hours = e === 'E1' ? 10 + r() * 40 : 2 + r() * 20;
        approvals[e] = { s: r() < 0.06 ? 'pending' : 'approved', at: requestedAt + hours * 36e5 };
      });
      const p = r();
      let stage, rsvp = 'accepted';
      if (cohort === 'Ad hoc') stage = p < 0.55 ? 'outcome' : 'held';
      else if (p < 0.05) { stage = 'invited'; rsvp = 'pending'; }
      else if (p < 0.14) stage = 'no_show';
      else if (p < 0.5) stage = 'held';
      else stage = 'outcome';
      const m = {
        id: `H${meetings.length}`, event: h.name, segment: h.segment, cohort, account: pick(accounts).name,
        type: pick(types), size: 2 + Math.floor(r() * 5), rep: reps[i % reps.length], execs, approvals,
        room: pick(['R1', 'R2', 'R3', 'R4', 'R5', 'R6']), day: pick(days), time: pick(slots),
        stage, rsvp, requestedAt, history: true,
      };
      // The live show fills its rooms grid, so lay its meetings out without clashes.
      if (h.live === 'yes') {
        m.room = `R${(i % 6) + 1}`;
        m.time = slots[Math.floor(i / 6) % slots.length];
        m.day = days[0];
        if (cohort === 'Ad hoc') m.room = null;
        // Only the CEO's suite carries an exec, so no exec is double-booked.
        m.execs = m.room === 'R1' ? ['E1'] : [];
        m.approvals = Object.fromEntries(m.execs.map(e => [e, { s: 'approved', at: requestedAt + 20 * 36e5 }]));
      }
      if (cohort === 'Ad hoc') m.room = null;
      if (stage === 'outcome') {
        m.outcome = pick(outcomes);
        m.nextStep = pick(nextSteps);
        if (m.outcome === 'Strong interest') { m.oppValue = 20000 + Math.floor(r() * 16) * 10000; m.oppDays = Math.floor(r() * 50); }
      }
      meetings.push(m);
    }
  });
  return { tables, meetings };
}
