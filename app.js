import * as api from './api.js';

// Every name, number and option shown comes from the backend's tabs; applyData() fills these on load.
let TABLES, COMPANY, CRM, CALENDAR, CURRENCY, LIVE_EVENT, DAYS, SLOTS, MEETING_TYPES, ATTRIBUTION_DAYS, DEFAULT_SIZE,
  REP, LEAD, EVENT_DATES, ACCOUNTS, OUTCOMES, NEXT_STEPS, OPP, TARGETS, SEGMENTS, WALKUPS;

// Left nav: one screen per role, in the order a meeting reaches them. [group, [[key, label, icon, what this role does]]]
const NAV = [
  ['Sales', [
    ['rep', 'Rep', 'briefcase', 'Request a meeting, see who hears about it, and follow every reply.'],
    ['owner', 'Account manager', 'user-round', 'Told whenever a meeting is booked on one of your accounts, and how the customer answered.'],
  ]],
  ['Executives', [
    ['exec', 'Exec / EA', 'crown', "Check the exec's calendar, then approve or decline in one tap."],
    ['dash', 'Results dashboard', 'layout-dashboard', 'Meetings against target, pipeline influenced, and every change as it happens.'],
  ]],
  ['Customer', [
    ['attendee', 'Attendee', 'users', "The customer's side: the invite arrives in their own calendar."],
  ]],
  ['On site', [
    ['host', 'Host', 'presentation', 'Mark meetings attended or no-show, then log the outcome in three taps.'],
    ['booth', 'Booth staff', 'scan-line', 'Turn a scanned badge at the booth into a logged meeting.'],
  ]],
  ['Event ops', [
    ['approvals', 'Approvals', 'inbox', 'Requests waiting on an exec, planned re-nudges and room clashes.'],
    ['rooms', 'Rooms', 'door-open', 'Every room and table by time slot. Move a meeting to another room.'],
  ]],
];
const VIEW = Object.fromEntries(NAV.flatMap(([, items]) => items.map(i => [i[0], i])));
const LIFECYCLE = ['Requested', 'Approved', 'Room assigned', 'Invite accepted', 'Checked in', 'Outcome captured'];
const STAGE_STEP = { requested: 0, approved: 1, assigned: 2, invited: 2, accepted: 3, held: 4, no_show: 4, outcome: 5 };

const S = {
  view: 'rep', setup: null, meetings: [], history: [],
  selected: null, form: null, execAs: null, attAs: null, calDay: null, roomDay: null, log: [], openAccts: [],
  outcome: {}, propose: {}, filters: { event: 'All', segment: 'All', cohort: 'All', from: '', to: '' }, status: '',
  formErr: null, draft: null, dirty: false, confirmDiscard: false, tour: null, rail: localStorage.getItem('zmp-rail') === '1',
};

function blankForm() {
  const a = ACCOUNTS[0] || {}, day = DAYS[0], type = MEETING_TYPES[0];
  // Start on the first slot that has a room free, so a request made as-is books cleanly.
  const time = SLOTS.find(t => suggestRoom({ size: DEFAULT_SIZE, execs: [], type, day, time: t })) || SLOTS[0];
  return { account: a.name, attendees: a.contact || '', size: DEFAULT_SIZE, type, cohort: 'Pre-booked', execs: [], day, time, why: '' };
}

const split = v => String(v || '').split(';').map(x => x.trim()).filter(Boolean);
const yes = v => /^(yes|true)$/i.test(String(v).trim());

function applyData(d) {
  const t = TABLES = d.tables;
  const cfg = Object.fromEntries(t.config.map(r => [r.key, r.value]));
  const opts = list => t.options.filter(o => o.list === list);
  const liveEvent = t.events.find(e => yes(e.live)) || t.events.at(-1);
  ({ company: COMPANY, crm: CRM, calendar: CALENDAR, currency: CURRENCY } = cfg);
  LIVE_EVENT = liveEvent.name; DAYS = split(cfg.days); SLOTS = split(cfg.slots);
  ATTRIBUTION_DAYS = +cfg.attributionDays; DEFAULT_SIZE = +cfg.defaultGroupSize;
  TARGETS = Object.fromEntries(t.events.map(e => [e.name, +e.target]));
  SEGMENTS = Object.fromEntries(t.events.map(e => [e.name, e.segment]));
  EVENT_DATES = Object.fromEntries(t.events.map(e => [e.name, e.date || '']));
  MEETING_TYPES = t.meetingTypes.map(m => m.name);
  ACCOUNTS = t.accounts.map(a => ({ ...a, target: yes(a.target), busy: split(a.busy) }));
  REP = t.people.find(x => x.role === 'Rep') || {};
  LEAD = t.people.find(x => x.role === 'Leadership') || {};
  OUTCOMES = opts('outcome').map(o => o.value);
  NEXT_STEPS = opts('nextStep').map(o => o.value);
  OPP = Object.fromEntries(opts('opportunity').map(o => [o.value, +o.amount || 0]));
  WALKUPS = t.walkups;
  S.setup = {
    company: COMPANY, event: LIVE_EVENT, segment: liveEvent.segment, target: +liveEvent.target,
    slotMinutes: +cfg.slotMinutes, renudges: +cfg.renudges,
    approvalTypes: t.meetingTypes.filter(m => yes(m.needsApproval)).map(m => m.name),
    rooms: t.rooms.map(r => ({ ...r, cap: +r.seats })),
    execs: t.execs.map(e => ({ ...e, busy: split(e.busy) })),
  };
  S.history = d.meetings.filter(m => m.history);
  S.meetings = d.meetings.filter(m => !m.history);
  S.log = d.log || S.log;
}

// Event setup edits go back to the tabs they came from, in the same columns.
function setupTables(s) {
  const cfg = { slotMinutes: s.slotMinutes, renudges: s.renudges };
  const roomCols = Object.keys(TABLES.rooms[0] || { id: 0, name: 0, seats: 0, kind: 0, onlyFor: 0, note: 0 });
  return {
    config: TABLES.config.map(r => (r.key in cfg ? { ...r, value: String(cfg[r.key]) } : r)),
    events: TABLES.events.map(e => (e.name === LIVE_EVENT ? { ...e, target: String(s.target) } : e)),
    meetingTypes: TABLES.meetingTypes.map(m => ({ ...m, needsApproval: s.approvalTypes.includes(m.name) ? 'yes' : 'no' })),
    rooms: s.rooms.map(r => Object.fromEntries(roomCols.map(c => [c, String(c === 'seats' ? r.cap : r[c] ?? '')]))),
  };
}

const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const execById = id => S.setup.execs.find(e => e.id === id);
const roomById = id => S.setup.rooms.find(r => r.id === id);
const acct = name => ACCOUNTS.find(a => a.name === name) || {};
const live = () => S.meetings;
const all = () => [...S.history, ...S.meetings];
const sameEventLive = () => all().filter(m => m.event === LIVE_EVENT);
const active = m => !['declined', 'cancelled'].includes(m.stage);
const execNames = m => m.execs.filter(id => m.approvals?.[id]?.s !== 'declined').map(id => execById(id)?.name).join(', ') || 'No exec';
// Every exec in the execs tab is C-level, so each one is flagged with a crown wherever a meeting shows.
const execTags = (m, skip) => m.execs.filter(id => id !== skip && m.approvals?.[id]?.s !== 'declined')
  .map(id => `<span class="exec">${ic('crown')}${esc(execById(id)?.name)}</span>`).join(' ');
const guests = m => m.attendees || acct(m.account).contact || '';
const firstGuest = m => guests(m).split(',')[0].trim();
const when = m => `${m.day} ${m.time}`;
const ic = n => `<i class="icon-${n}" aria-hidden="true"></i>`;
const pill = (text, kind = '') => `<span class="pill ${kind}">${esc(text)}</span>`;
const money = n => (n >= 1e6 ? `${CURRENCY}${(n / 1e6).toFixed(2)}M` : `${CURRENCY}${Math.round(n / 1000)}k`);

// ---------- availability and rooms

function execBusy(id, day, time, exceptId) {
  if (execById(id)?.busy.includes(`${day} ${time}`)) return true;
  return sameEventLive().some(m => m.id !== exceptId && active(m) && m.day === day && m.time === time &&
    m.execs.includes(id) && m.approvals?.[id]?.s !== 'declined');
}

// A customer whose assistant manages the calendar: blocked time, or another meeting with us already holding the slot.
function custBusy(a, day, time, exceptId) {
  if (a.busy?.includes(`${day} ${time}`)) return true;
  return sameEventLive().some(m => m.id !== exceptId && active(m) && m.account === a.name && m.day === day && m.time === time && m.rsvp === 'accepted');
}

function roomTaken(roomId, day, time, exceptId) {
  return sameEventLive().some(m => m.id !== exceptId && active(m) && m.room === roomId && m.day === day && m.time === time);
}

function suggestRoom(m) {
  const fits = S.setup.rooms
    .filter(r => r.cap >= m.size && !roomTaken(r.id, m.day, m.time, m.id))
    .filter(r => r.kind === 'Pooled' || r.onlyFor === m.type || (m.execs.includes(r.onlyFor) && m.approvals?.[r.onlyFor]?.s !== 'declined'))
    .sort((a, b) => (a.kind === 'Dedicated' ? -1 : 0) - (b.kind === 'Dedicated' ? -1 : 0) || a.cap - b.cap);
  return fits[0]?.id || null;
}

// ---------- state changes

async function commit(m, stage, by, done) {
  const i = S.meetings.findIndex(x => x.id === m.id);
  if (i >= 0) S.meetings[i] = m; else S.meetings.push(m);
  S.selected = m.id;
  const log = { meetingId: m.id, stage, at: new Date().toISOString(), by };
  S.log.push(log);
  render();
  if (S.demo) return;
  try {
    await api.saveMeeting(m, log);
    done ? done() : flash('Saved');
  } catch (e) {
    flash(`Could not save: ${e.message}`, true, { label: 'Retry', fn: () => commit(m, stage, by, done) });
  }
}

// Approval done: assign a room and send the invite from the rep's mailbox, both automatic.
function afterApproval(m) {
  m.stage = 'approved';
  const room = suggestRoom(m);
  if (!room) { m.clash = true; return 'approved, room clash flagged'; }
  m.room = room; m.clash = false;
  m.stage = 'invited'; m.rsvp = 'pending';
  return 'approved, room assigned, invite sent';
}

function submitRequest() {
  const f = S.form;
  if (!f.attendees.trim()) { S.formErr = 'Add at least one external attendee.'; render(); return $('[data-f=attendees]')?.focus(); }
  S.formErr = null;
  const needsApproval = f.execs.length && S.setup.approvalTypes.includes(f.type);
  const m = {
    id: `M${Date.now().toString(36)}`, event: LIVE_EVENT, segment: S.setup.segment, cohort: f.cohort,
    account: f.account, attendees: f.attendees, size: +f.size, type: f.type, rep: REP.name, execs: [...f.execs],
    approvals: Object.fromEntries(f.execs.map(e => [e, { s: needsApproval ? 'pending' : 'approved', at: null }])),
    why: f.why, day: f.day, time: f.time, requestedAt: Date.now(), stage: 'requested', nudges: 0, room: null,
  };
  let label = 'requested';
  if (!needsApproval) label = `requested, ${afterApproval(m)}`;
  S.form = blankForm();
  commit(m, label, REP.name);
}

function decide(id, execId, s) {
  const m = structuredClone(S.meetings.find(x => x.id === id));
  m.approvals[execId] = { s, at: Date.now() };
  const states = Object.values(m.approvals).map(a => a.s);
  let label = `${execById(execId).name} ${s}`;
  if (!states.includes('pending')) {
    if (states.includes('approved')) label += `; ${afterApproval(m)}`;
    else { m.stage = 'declined'; label += '; all execs declined, back to rep'; }
  }
  commit(m, label, execById(execId).name);
}

function assignRoom(id, roomId) {
  const m = structuredClone(S.meetings.find(x => x.id === id));
  m.room = roomId || null;
  let label = `room set to ${roomById(roomId)?.name || 'none'} by ops`;
  if (m.clash && roomId) { m.clash = false; m.stage = 'invited'; m.rsvp = 'pending'; label += '; invite sent'; }
  commit(m, label, 'Event ops');
}

function rsvp(id, answer) {
  const m = structuredClone(S.meetings.find(x => x.id === id));
  if (answer === 'accepted') { m.rsvp = 'accepted'; m.stage = 'accepted'; }
  if (answer === 'declined') { m.rsvp = 'declined'; m.stage = 'cancelled'; m.room = null; }
  if (answer === 'proposed') {
    const p = S.propose[id] || { day: m.day, time: SLOTS[(SLOTS.indexOf(m.time) + 2) % SLOTS.length] };
    m.rsvp = 'proposed'; m.proposed = p;
  }
  commit(m, `attendee ${answer}${answer === 'proposed' ? ` ${when(m.proposed)}` : ''}`, acct(m.account).ea || 'Attendee');
}

function acceptNewTime(id) {
  const m = structuredClone(S.meetings.find(x => x.id === id));
  Object.assign(m, m.proposed); delete m.proposed;
  let label = `moved to ${when(m)}`;
  if (roomTaken(m.room, m.day, m.time, m.id)) { m.room = suggestRoom(m); label += `, room changed to ${roomById(m.room)?.name || 'none: clash'}`; }
  m.clash = !m.room; m.rsvp = m.clash ? null : 'pending'; m.stage = m.clash ? 'approved' : 'invited';
  commit(m, `${label}; updated invite sent`, REP.name);
}

function setStage(id, stage, by) {
  const before = structuredClone(S.meetings.find(x => x.id === id));
  const m = structuredClone(before);
  m.stage = stage;
  if (stage !== 'cancelled') return commit(m, stage, by);
  // Cancelling frees the room, so offer an undo instead of a confirm.
  m.room = null;
  commit(m, 'cancelled by rep; room freed', by, () =>
    flash(`${m.account} cancelled; room freed.`, false, { label: 'Undo', fn: () => commit(before, 'cancel undone', by) }));
}

function nudge(id) {
  const m = structuredClone(S.meetings.find(x => x.id === id));
  m.nudges = (m.nudges || 0) + 1;
  commit(m, 'planned re-nudge sent', 'Event ops');
}

function saveOutcome(id) {
  const o = S.outcome[id] || {};
  if (!o.outcome || !o.next || !o.opp) return;
  const m = structuredClone(S.meetings.find(x => x.id === id));
  Object.assign(m, { stage: 'outcome', outcome: o.outcome, nextStep: o.next, opp: o.opp, oppValue: OPP[o.opp], oppDays: 0 });
  delete S.outcome[id];
  commit(m, `outcome logged, synced to ${CRM}`, 'Host');
}

function logWalkup(i) {
  const w = WALKUPS[i];
  const m = {
    id: `M${Date.now().toString(36)}`, event: LIVE_EVENT, segment: S.setup.segment, cohort: 'Ad hoc', account: w.account,
    attendees: w.name, size: +w.groupSize, type: w.type, rep: REP.name, execs: [], approvals: {}, day: w.day,
    time: w.time, requestedAt: Date.now(), stage: 'held', room: null,
  };
  commit(m, 'ad hoc meeting logged at booth', 'Booth staff');
}

// ---------- shared pieces

function flash(msg, bad, action) {
  S.status = { msg, bad, action };
  renderStatus();
  clearTimeout(flash.t);
  // Errors stay until dismissed; an undo gets longer to be noticed.
  if (!bad) flash.t = setTimeout(() => { S.status = ''; renderStatus(); }, action ? 8000 : 4000);
}

function renderStatus() {
  const s = S.status;
  $('#status').innerHTML = s ? `<div class="toast ${s.bad ? 'bad' : ''}">${ic(s.bad ? 'circle-x' : 'circle-check')}<span>${esc(s.msg)}</span>
    ${s.action ? `<button class="small ghost" data-act="toastAction">${esc(s.action.label)}</button>` : ''}
    ${s.bad ? `<button class="icon-btn" data-act="toastClose" aria-label="Dismiss">${ic('x')}</button>` : ''}</div>` : '';
}

function selectedMeeting() {
  // With nothing picked, follow the latest booked meeting; walk-ups skip most of the story.
  return S.meetings.find(m => m.id === S.selected) || S.meetings.filter(m => m.cohort !== 'Ad hoc').at(-1) || S.meetings.at(-1);
}

function nextHint(m) {
  if (!m) return 'Start as the rep: request a meeting. Or press Play demo to watch one go through.';
  const eas = Object.entries(m.approvals).filter(([, a]) => a.s === 'pending').map(([e]) => `${execById(e).ea} for ${execById(e).name}`);
  if (m.stage === 'requested') return `Next: ${eas.join(' and ')} check${eas.length > 1 ? '' : 's'} the calendar and repl${eas.length > 1 ? 'y' : 'ies'}.`;
  if (m.clash) return 'Next: event ops picks a room for it (Event ops, Approvals).';
  if (m.rsvp === 'proposed') return `Next: ${m.rep} accepts or ignores the new time.`;
  if (m.stage === 'invited') return `Next: ${firstGuest(m)} answers the invite. ${acct(m.account).owner} already knows it is booked.`;
  if (m.stage === 'accepted') return 'Next, on the day: the host marks it attended or a no-show.';
  if (m.stage === 'held') return 'Next, on the day: the host logs the outcome in three taps.';
  if (m.stage === 'outcome') return 'Done. It now counts on the results dashboard.';
  if (m.stage === 'declined') return 'All execs declined. The rep can revise and request again.';
  if (m.stage === 'cancelled') return 'Cancelled; the room was freed.';
  return '';
}

// Info icon: a real button so it is reachable by keyboard; the text shows in #tipbox.
const tip = (label, text) => `<button type="button" class="tip" data-tip="${esc(text)}" aria-label="About ${esc(label)}">${ic('info')}</button>`;

function stepper() {
  const m = selectedMeeting();
  if (!m) return `<div class="stepper empty" data-tour="stepper">${ic('info')}${esc(nextHint())}</div>`;
  const at = STAGE_STEP[m.stage] ?? -1;
  const steps = LIFECYCLE.map((s, i) => {
    const skipped = m.cohort === 'Ad hoc' && i < 4;
    const cls = skipped ? 'skip' : i < at || m.stage === 'outcome' ? 'done' : i === at ? 'now' : '';
    let label = s;
    if (i === 2 && m.stage === 'invited') label = 'Invite sent';
    if (i === 4 && m.stage === 'no_show') label = 'No-show';
    return `<li class="${cls}" ${cls === 'now' ? 'aria-current="step"' : ''}>${esc(label)}</li>`;
  }).join('');
  const ended = !active(m) ? pill(m.stage === 'declined' ? 'Declined' : 'Cancelled', m.stage === 'declined' ? 'bad' : 'muted') : '';
  return `<section class="stepper" data-tour="stepper" aria-label="Selected meeting">
    <div class="stepper-head"><strong>${esc(m.account)}</strong><span class="meta">${esc(m.type)} · ${esc(m.cohort)} · ${esc(when(m))}</span>${ended}
      ${tip('Meeting stages', 'Every booked meeting moves through these six stages. Booth walk-ups start at Checked in. Click any meeting name to follow it through the story.')}</div>
    <ol aria-label="Meeting stages">${steps}</ol>
    <p class="hint">${esc(nextHint(m))}</p></section>`;
}

const FRAME_ICON = { chat: 'message-square', mail: 'mail', cal: 'calendar-days', app: 'scan-line', form: 'link' };
const frame = (title, body, kind = 'form', sub = '') => `<div class="frame"><div class="frame-bar">${ic(FRAME_ICON[kind] || 'link')}<strong>${esc(title)}</strong>${sub ? `<span>${esc(sub)}</span>` : ''}</div><div class="frame-body">${body}</div></div>`;
const options = (list, cur) => list.map(v => { const [val, txt] = Array.isArray(v) ? v : [v, v]; return `<option value="${esc(val)}" ${val === cur ? 'selected' : ''}>${esc(txt)}</option>`; }).join('');
const meetingLine = m => `${m.history ? esc(m.account) : `<button class="link" data-act="select" data-id="${m.id}">${esc(m.account)}</button>`} <span class="meta">${esc(when(m))} · ${esc(roomById(m.room)?.name || 'no room')}</span>`;

// ---------- role views

function viewRep() {
  const f = S.form;
  const a = acct(f.account);
  const room = suggestRoom({ ...f, size: +f.size, execs: f.execs });
  const execRows = S.setup.execs.map(e => {
    const busy = execBusy(e.id, f.day, f.time);
    return `<label class="check ${busy ? 'muted' : ''}"><input type="checkbox" data-exec="${e.id}" ${f.execs.includes(e.id) ? 'checked' : ''} ${busy ? 'disabled' : ''}>
      <span>${esc(e.name)} <small>${esc(e.title)} · <span class="${busy ? 'busy' : 'free'}">${busy ? 'busy at this time' : 'free'}</span></small></span></label>`;
  }).join('');
  const mine = live().filter(m => m.rep === REP.name && m.cohort !== 'Ad hoc').slice().reverse();
  const list = mine.map(m => `<li><div class="li-main">${meetingLine(m)} ${statusPill(m)}</div>
    ${active(m) && !['held', 'outcome', 'no_show'].includes(m.stage) ? `<button class="link quiet" data-act="cancel" data-id="${m.id}">Cancel</button>` : ''}</li>`).join('');
  const err = S.formErr;
  return `<div class="cols">
    <section data-tour="request">${frame('Request a meeting', `
      <label data-tour="account">Account <small>from ${esc(CRM)}</small><select data-f="account">${options(ACCOUNTS.map(x => x.name), f.account)}</select></label>
      <p class="meta">${esc(a.tier)} · account manager ${esc(a.owner)} ${a.target ? pill('Target account', 'ok') : ''}</p>
      <label>External attendees <small>required</small><input data-f="attendees" value="${esc(f.attendees)}" ${err ? 'aria-invalid="true" aria-describedby="att-err"' : ''}></label>
      ${err ? `<p class="field-err" id="att-err">${ic('circle-x')}${esc(err)}</p>` : ''}
      <div class="grid3">
        <label>Type<select data-f="type">${options(MEETING_TYPES, f.type)}</select></label>
        <label>Group size ${tip('Group size', 'Used to suggest a room with enough seats.')}<input type="number" min="2" max="12" data-f="size" value="${f.size}"></label>
        <label>Booked ${tip('Booked', 'Pre-booked: arranged before the show. Booked onsite: arranged during it.')}<select data-f="cohort">${options(['Pre-booked', 'Booked onsite'], f.cohort)}</select></label>
      </div>
      <div class="grid2">
        <label>Day<select data-f="day">${options(DAYS, f.day)}</select></label>
        <label>Time<select data-f="time">${options(SLOTS, f.time)}</select></label>
      </div>
      <fieldset data-tour="execs"><legend>Executives <small>only those free at this time can be picked</small></legend>${execRows}</fieldset>
      <label>Why this meeting? <small>shown to execs</small><textarea data-f="why" rows="2" placeholder="What should the exec know before saying yes?">${esc(f.why)}</textarea></label>
      <p class="suggest">${ic('door-open')}<span>Suggested room: <strong id="suggested">${esc(roomById(room)?.name || 'none free at this size and time')}</strong>${f.execs.length && S.setup.approvalTypes.includes(f.type) ? ' · needs exec approval' : ' · no approval needed'}</span>
        ${tip('Suggested room', 'Picked by group size and meeting type. Event ops can change it later.')}</p>
      ${routing(f)}
      <button data-act="submit" data-tour="submit">${ic('send')}Send request</button>`, 'form', 'Opens from a link, no login')}</section>
    <section class="panel" data-tour="mine"><h2 class="h">${esc(REP.name)}'s meetings</h2>
      ${list ? `<ul class="list">${list}</ul>` : '<p class="meta">No requests yet.</p>'}
      <div data-tour="replies">${frame('Replies', repReplies() || '<p class="meta">No replies yet.</p>', 'mail', 'From execs and customers')}</div>
      <p class="meta">${ic('mail-check')} Invites go out from ${esc(REP.email)}, your own mailbox.</p></section></div>`;
}

// Before sending, the rep sees every person the request reaches and what each one gets.
function routing(f) {
  const a = acct(f.account), needs = f.execs.length && S.setup.approvalTypes.includes(f.type);
  const rows = [
    ...f.execs.map(id => { const e = execById(id); return [ic('crown'), `${e.ea}, assistant to ${e.name}`, needs ? 'approval ask; checks the calendar' : 'added to the calendar, no approval needed']; }),
    [ic('users'), `<span id="route-att">${esc(f.attendees || 'The attendees')}</span>`, needs ? 'invite from your mailbox, once approved' : 'invite from your mailbox'],
    ...(a.ea ? [[ic('calendar-check'), `${a.ea}, assistant to ${vipName(a)}`, "gets the invite and checks their calendar"]] : []),
    [ic('user-round'), `${esc(a.owner)}, account manager`, 'a note when it is booked, and every customer reply'],
  ];
  return `<div class="route" data-tour="route"><p class="step-label">Who hears about it</p><ul>${rows.map(([i, who, what]) =>
    `<li>${i}<span><strong>${who.startsWith('<') ? who : esc(who)}</strong> · ${esc(what)}</span></li>`).join('')}</ul></div>`;
}

function statusPill(m) {
  const map = { requested: ['Awaiting approval', ''], approved: ['Needs a room', 'bad'], invited: [m.rsvp === 'proposed' ? 'New time proposed' : 'Invite sent', m.rsvp === 'proposed' ? 'warn' : ''],
    accepted: ['Accepted', 'ok'], held: ['Held', 'ok'], no_show: ['No-show', 'bad'], outcome: ['Outcome logged', 'ok'], declined: ['Declined', 'bad'], cancelled: ['Cancelled', 'muted'] };
  const [t, k] = map[m.stage] || [m.stage, ''];
  return pill(t, k);
}

function viewExec() {
  const e = execById(S.execAs);
  const pending = live().filter(m => m.approvals[e.id]?.s === 'pending' && m.stage === 'requested');
  const cards = pending.map(m => {
    const a = acct(m.account), clash = execBusy(e.id, m.day, m.time, m.id);
    return `<div class="card">
      <p class="card-title">${esc(m.account)} ${pill(a.tier)} ${a.target ? pill('Target account', 'ok') : ''}</p>
      <p>${esc(m.type)} · ${esc(when(m))} · ${m.size} people · requested by ${esc(m.rep)}</p>
      <p class="meta">${ic('users')} ${esc(m.attendees)} ${execTags(m, e.id)}</p>
      <p class="why">${esc(m.why || 'No reason given')}</p>
      <p class="calcheck ${clash ? 'busy' : 'free'}">${ic(clash ? 'calendar-x' : 'calendar-check')}${esc(e.name)} is ${clash ? 'not free' : 'free'} at ${esc(when(m))}</p>
      ${m.nudges ? '<p class="meta">Event ops sent a planned reminder.</p>' : ''}
      <div class="row"><button data-act="decide" data-id="${m.id}" data-s="approved">${ic('check')}Approve</button>
      <button class="ghost" data-act="decide" data-id="${m.id}" data-s="declined">Decline</button></div></div>`;
  }).join('');
  const focus = pending.find(m => m.id === S.selected) || pending[0];
  const day = S.calDay || focus?.day || DAYS[0];
  const slots = dayCal(day, {
    booked: sameEventLive().filter(m => m.execs.includes(e.id) && m.approvals?.[e.id]?.s === 'approved' && active(m)),
    blocked: e.busy, asked: pending, ask: 'Asked', askName: x => x.account,
    ev: m => `<strong>${esc(m.account)}</strong> <span class="meta">${esc(roomById(m.room)?.name || '')}</span>
        <span class="who">${ic('users')} ${esc(guests(m))} ${execTags(m, e.id)}</span>`,
  });
  return `<div class="cols">
    <section>
      <label class="acting" data-tour="actingas">Acting as <small>an assistant can decide for their exec</small><select data-v="execAs">${options(S.setup.execs.map(x => [x.id, `${x.ea}, assistant to ${x.name} (${x.title})`]), S.execAs)}</select></label>
      <div data-tour="asks">${frame('Approval requests', cards || '<p class="meta">Nothing waiting for a decision.</p>', 'chat', 'In chat, one tap each')}</div>
    </section>
    <section data-tour="calendar">${frame(`${e.name}'s calendar`, `<label class="inline daypick">Day <select data-v="calDay">${options(DAYS, day)}</select></label>${slots}`, 'cal', `${LIVE_EVENT} meetings only`)}
      <p class="meta">${ic('shield-check')} Only conference meetings and blocked time appear here, never what the block is. Changes push one way to ${esc(CALENDAR)}.</p></section></div>`;
}

// One person's day: booked meetings, blocked time, and the slots being asked for, marked when they clash.
function dayCal(day, { booked, blocked, asked, ask, askName, ev }) {
  return `<ol class="daycal">${SLOTS.map(t => {
    const m = booked.find(x => x.day === day && x.time === t), b = blocked.includes(`${day} ${t}`);
    const body = [
      m ? `<div class="ev">${ev(m)}</div>` : '',
      b ? '<div class="ev blocked">Blocked · other commitment</div>' : '',
      ...asked.filter(x => x.day === day && x.time === t).map(x => `<div class="ev ask ${m || b ? 'clash' : ''}">${ic('hourglass')}${ask}: <strong>${esc(askName(x))}</strong>${m || b ? ' · clashes' : ''}</div>`),
    ].join('');
    return `<li class="slot"><time>${t}</time><div>${body || '<span class="free-slot">Free</span>'}</div></li>`;
  }).join('')}</ol>`;
}

// Who answers for the customer: their assistant when they have one.
const vipName = a => (a.contact || '').split(',')[0].trim();
const answerer = m => { const a = acct(m.account); return a.ea ? `${a.ea}, for ${firstGuest(m)},` : firstGuest(m); };

// What the customer's reply means, as the rep and the account manager read it: [kind, sentence].
function reply(m) {
  const who = answerer(m);
  if (!m.rsvp || m.rsvp === 'pending') return ['', `Invite sent to ${firstGuest(m)}${acct(m.account).ea ? ` via ${acct(m.account).ea}` : ''}. No reply yet.`];
  if (m.rsvp === 'proposed') return ['warn', `${who} proposed a new time: ${when(m.proposed)}.`];
  if (m.rsvp === 'declined') return ['bad', `${who} declined. The room was freed.`];
  if (m.rsvp === 'accepted' || ['held', 'outcome', 'no_show'].includes(m.stage)) return ['ok', `${who} accepted ${when(m)}.`];
  return ['', `Invite sent to ${who}. No reply yet.`];
}

// Every answer the rep gets: an exec declining, or the customer's reply to the invite.
function repReplies() {
  return live().filter(m => m.rep === REP.name && m.cohort !== 'Ad hoc').slice().reverse().flatMap(m => [
    ...Object.entries(m.approvals).filter(([, v]) => v.s === 'declined').map(([e]) => `<div class="card note bad"><p class="card-title">${esc(m.account)}</p>
      <p>${esc(execById(e).name)} declined${m.stage === 'declined' ? '; the request is back with you to revise' : '; the meeting goes ahead without them'}.</p></div>`),
    ...(m.rsvp ? [(([k, t]) => `<div class="card note ${k}"><p class="card-title">${esc(m.account)} ${statusPill(m)}</p><p>${esc(t)}</p>
      ${m.rsvp === 'proposed' ? `<div class="row"><button class="small" data-act="newtime" data-id="${m.id}">${ic('check')}Accept new time</button></div>` : ''}</div>`)(reply(m))] : []),
  ]).join('');
}

function viewOwner() {
  const mails = live().filter(m => m.cohort !== 'Ad hoc' && m.rsvp).slice().reverse().map(m => { const [k, t] = reply(m); return `<div class="card note ${k}"><p class="meta">To ${esc(acct(m.account).owner)} · meeting on your account</p>
    <p class="card-title">${esc(m.account)}</p><p>Meets ${esc(m.rep)} at ${esc(LIVE_EVENT)}: ${esc(when(m))}, ${esc(roomById(m.room)?.name || 'no room')}${m.execs.length ? `, with ${execTags(m)}` : ''}.</p>
    <p>${esc(t)}</p></div>`; }).join('');
  return `<section class="narrow" data-tour="alerts">${frame('Email alerts', mails || '<p class="meta">Nothing booked on your accounts yet.</p>', 'mail', 'One per booking, updated with each customer reply')}</section>`;
}

function viewAttendee() {
  const sent = live().filter(m => ['invited', 'accepted'].includes(m.stage) && m.cohort !== 'Ad hoc').slice().reverse();
  const a = [S.attAs, sent[0]?.account].map(acct).find(x => x.name) || ACCOUNTS[0];
  const invites = sent.filter(m => m.account === a.name);
  const body = invites.map(m => {
    const clash = a.ea && custBusy(a, m.day, m.time, m.id);
    return `<div class="card"><p class="meta">From ${esc(m.rep)} · to ${esc(m.attendees)}${a.ea ? `, managed by ${esc(a.ea)}` : ''}</p>
      <p class="card-title">${esc(COMPANY)} × ${esc(m.account)}</p>
      <p>${ic('clock')} ${esc(when(m))} · ${ic('map-pin')} ${esc(roomById(m.room)?.name)}, ${esc(LIVE_EVENT)}</p>
      ${m.execs.length ? `<p>With ${execTags(m)}</p>` : ''}
      ${a.ea && m.rsvp !== 'accepted' ? `<p class="calcheck ${clash ? 'busy' : 'free'}">${ic(clash ? 'calendar-x' : 'calendar-check')}${esc(vipName(a))} is ${clash ? 'not free' : 'free'} at ${esc(when(m))}</p>` : ''}
      ${m.rsvp === 'accepted' ? pill('You accepted', 'ok') : m.rsvp === 'proposed' ? pill(`You proposed ${when(m.proposed)}`, 'warn') : `
      <div class="row"><button data-act="rsvp" data-id="${m.id}" data-a="accepted">${ic('check')}Accept</button>
      <button class="ghost" data-act="rsvp" data-id="${m.id}" data-a="declined">Decline</button>
      <button class="ghost" data-act="pop" data-kind="propose" data-id="${m.id}">${ic('calendar-clock')}Suggest another time</button></div>`}</div>`;
  }).join('');
  const picker = `<label class="acting" data-tour="actingas">Acting as <small>${a.ea ? 'an assistant answers for their exec' : 'the person invited'}</small><select data-v="attAs">${options(ACCOUNTS.map(x => [x.name,
    x.ea ? `${x.ea}, assistant to ${x.contact} · ${x.name}` : `${x.contact} · ${x.name}`]), a.name)}</select></label>`;
  const inbox = `<div data-tour="invite">${frame(a.ea ? `Invites for ${vipName(a)}` : "Customer's calendar", body || '<p class="meta">No invites waiting.</p>', 'cal', 'Their own calendar, any provider')}</div>
    <p class="meta">The invite comes from the rep's own address, not a vendor domain; the reply goes back to the rep.</p>`;
  if (!a.ea) return `<section class="narrow">${picker}${inbox}</section>`;
  const day = S.calDay || invites[0]?.day || DAYS[0];
  const cal = dayCal(day, {
    booked: sameEventLive().filter(m => m.account === a.name && active(m) && m.rsvp === 'accepted'),
    blocked: a.busy, asked: invites.filter(m => m.rsvp !== 'accepted'), ask: 'Invite', askName: () => COMPANY,
    ev: m => `<strong>${esc(COMPANY)}</strong> <span class="meta">${esc(roomById(m.room)?.name || '')}</span><span class="who">${execTags(m)}</span>`,
  });
  return `<div class="cols"><section>${picker}${inbox}</section>
    <section data-tour="calendar">${frame(`${vipName(a)}'s calendar`, `<label class="inline daypick">Day <select data-v="calDay">${options(DAYS, day)}</select></label>${cal}`, 'cal', `Seen by ${a.ea}`)}
      <p class="meta">${ic('shield-check')} Only ${esc(a.ea)} sees this calendar. ${esc(COMPANY)} only sees the reply.</p></section></div>`;
}

function viewHost() {
  const day = live().filter(m => m.stage === 'accepted');
  const toLog = live().filter(m => m.stage === 'held');
  const chips = (id, key, label, list) => `<div class="chips" role="group" aria-label="${label}">${list.map(v => `<button class="chip" aria-pressed="${S.outcome[id]?.[key] === v}" data-act="chip" data-id="${id}" data-k="${key}" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>`;
  const ready = id => { const o = S.outcome[id] || {}; return o.outcome && o.next && o.opp; };
  return `<div class="cols">
    <section data-tour="checkin">${frame('Meetings to check in', day.length ? day.map(m => `<div class="card">${meetingLine(m)}
      <div class="row"><button class="small" data-act="stage" data-id="${m.id}" data-s="held">${ic('user-check')}Attended</button>
      <button class="ghost small" data-act="stage" data-id="${m.id}" data-s="no_show">No-show</button></div></div>`).join('') : '<p class="meta">No accepted meetings waiting.</p>', 'cal', 'Opens from a link after each slot')}</section>
    <section data-tour="outcome">${frame('Log outcomes', toLog.length ? toLog.map(m => `<div class="card">${meetingLine(m)} ${m.cohort === 'Ad hoc' ? pill('Walk-up') : ''}
      <p class="step-label">1 · How did it go?</p>${chips(m.id, 'outcome', 'How did it go', OUTCOMES)}
      <p class="step-label">2 · Next step</p>${chips(m.id, 'next', 'Next step', NEXT_STEPS)}
      <p class="step-label">3 · Opportunity ${tip('Opportunity', `Counts toward pipeline influenced when the opportunity moves within ${ATTRIBUTION_DAYS} days of the meeting.`)}</p>${chips(m.id, 'opp', 'Opportunity', Object.keys(OPP))}
      <button data-act="outcome" data-id="${m.id}" ${ready(m.id) ? '' : 'disabled'}>${ic('save')}Save to ${esc(CRM)}</button>
      ${ready(m.id) ? '' : '<p class="meta">Pick one answer in each row to save.</p>'}</div>`).join('') : '<p class="meta">No held meetings without an outcome.</p>', 'chat', 'In chat, three taps')}</section></div>`;
}

function viewBooth() {
  return `<section class="narrow"><p class="meta">Unplanned booth conversations need no request, approval or invite. They start at Checked in.</p>
    <div data-tour="walkups">${frame('Scanned badges', WALKUPS.map((w, i) => `<div class="card row spread"><span>${ic('user-round')} ${esc(w.name)} <span class="meta">· ${esc(w.account)}</span></span><button class="small" data-act="walkup" data-w="${i}">${ic('plus')}Log as meeting</button></div>`).join(''), 'app', 'Lead-capture app')}</div></section>`;
}

function opsApprovals() {
  const pending = live().filter(m => m.stage === 'requested');
  const rows = pending.map(m => {
    const waiting = Object.entries(m.approvals).filter(([, v]) => v.s === 'pending').map(([e]) => `${execById(e).name} (EA ${execById(e).ea})`).join(', ');
    const left = S.setup.renudges - (m.nudges || 0);
    return `<tr><td>${meetingLine(m)}</td><td>${esc(waiting)}</td><td>${Math.max(0, Math.round((Date.now() - m.requestedAt) / 6e4))} min</td>
      <td><button class="small ghost" data-act="nudge" data-id="${m.id}" data-tour="nudge" ${left > 0 ? '' : 'disabled'}>${ic('bell-ring')}Re-nudge (${left} left)</button></td></tr>`;
  }).join('');
  const clashes = live().filter(m => m.clash && active(m));
  return `${clashes.length ? `<section class="panel attention"><h2 class="h">Needs a room ${pill(String(clashes.length), 'bad')}</h2>${clashes.map(clashRow).join('')}</section>` : ''}
    <section class="panel" data-tour="queue"><h2 class="h">Waiting on execs ${tip('Re-nudges', 'No automatic reminders are sent. You can re-nudge only as often as set in Event setup; an unanswered ask counts toward the No RSVP rate.')}</h2>
    ${rows ? `<table><thead><tr><th>Meeting</th><th>Waiting on</th><th>Waiting for</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="meta">${ic('circle-check')} Nothing is waiting on an exec.</p>`}</section>`;
}

function roomsThatFit(m) {
  return S.setup.rooms.filter(r => r.cap >= m.size && (r.id === m.room || !roomTaken(r.id, m.day, m.time, m.id)));
}

function clashRow(m) {
  const fits = roomsThatFit(m);
  const pick = !fits.length ? `<span class="meta">No free room seats ${m.size}.</span> <button class="small ghost" data-act="openSetup">Add a room</button>`
    : fits.length <= 3 ? fits.map(r => `<button class="small ghost" data-act="pickRoom" data-id="${m.id}" data-r="${r.id}">${esc(r.name)} · ${r.cap}</button>`).join('')
      : `<button class="small" data-act="pop" data-kind="room" data-id="${m.id}">Pick a room</button>`;
  return `<div class="card row spread"><span>${meetingLine(m)} <span class="meta">${m.size} people</span></span><span class="row">${pick}</span></div>`;
}

function opsRooms() {
  const ms = sameEventLive().filter(m => active(m) && m.room && m.day === S.roomDay);
  const head = SLOTS.map(t => `<th scope="col">${t}</th>`).join('');
  const body = S.setup.rooms.map(r => `<tr><th scope="row">${esc(r.name)}<small>${r.cap} seats · ${r.kind}</small></th>${SLOTS.map(t => {
    const m = ms.find(x => x.room === r.id && x.time === t);
    if (!m) return '<td></td>';
    const exec = m.execs.some(id => m.approvals?.[id]?.s !== 'declined');
    const who = `<span class="who">${exec ? `${ic('crown')}<span class="sr">With an exec. </span>` : ''}${esc(firstGuest(m))}</span>`;
    const full = `Attendees: ${guests(m)}${exec ? ` · with ${execNames(m)}` : ''}`;
    if (m.history) return `<td class="hist" data-tip="${esc(full)}"><span class="sr">Booked earlier: </span>${esc(m.account)}${who}</td>`;
    return `<td class="booked ${m.id === S.selected ? 'sel' : ''}" data-tip="${esc(full)}"><button class="link" data-act="pop" data-kind="room" data-id="${m.id}" aria-label="${esc(m.account)}, ${t}: change room">${esc(m.account)}</button>${who}</td>`;
  }).join('')}</tr>`).join('');
  const clashes = live().filter(m => m.clash && active(m));
  return `${clashes.length ? `<section class="panel attention"><h2 class="h">Needs a room</h2>${clashes.map(clashRow).join('')}</section>` : ''}
    <div class="row spread toolbar"><label class="inline">Day <select data-v="roomDay">${options(DAYS, S.roomDay)}</select></label>
    <p class="legend-row" data-tour="legend"><span><i class="sw booked"></i>Booked in this demo</span><span><i class="sw hist"></i>Booked earlier</span><span>${ic('crown')}An exec attends</span>
      ${tip('Room kinds', 'Dedicated rooms are kept for one purpose, such as the CEO or media. Pooled rooms go to any meeting that fits.')}</p></div>
    <div class="scroll" data-tour="grid"><table class="roomgrid"><thead><tr><th scope="col"><span class="sr">Room</span></th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// Event setup edits a draft copy; Save applies it, Cancel throws it away.
function opsSetup(s) {
  const rooms = s.rooms.map((r, i) => `<tr><td><input aria-label="Room name" data-room-f="name" data-i="${i}" value="${esc(r.name)}"></td>
    <td><input aria-label="Seats" type="number" min="1" data-room-f="cap" data-i="${i}" value="${r.cap}"></td>
    <td><select aria-label="Kind" data-room-f="kind" data-i="${i}">${options(['Pooled', 'Dedicated'], r.kind)}</select></td>
    <td><select aria-label="Only for" data-room-f="onlyFor" data-i="${i}">${options([['', 'Any meeting'], ...s.execs.map(e => [e.id, e.name]), ...MEETING_TYPES], r.onlyFor)}</select></td>
    <td><input aria-label="Note" data-room-f="note" data-i="${i}" value="${esc(r.note)}"></td></tr>`).join('');
  const execs = s.execs.map(e => `<tr><td>${esc(e.name)}</td><td>${esc(e.title)}</td><td>${esc(e.ea)}</td><td>${e.busy.length} blocked slots</td></tr>`).join('');
  return `<p class="meta">${esc(s.company)} at ${esc(s.event)} · ${esc(s.segment)} event</p>
    <h3 class="h">Goals and reminders</h3>
    <div class="grid3"><label>Meeting target<input type="number" data-s="target" value="${s.target}"></label>
      <label>Slot length <small>minutes</small><input type="number" data-s="slotMinutes" value="${s.slotMinutes}"></label>
      <label>Planned re-nudges ${tip('Planned re-nudges', 'How many times event ops may remind an exec about one request. Nothing is sent automatically.')}<input type="number" min="0" max="3" data-s="renudges" value="${s.renudges}"></label></div>
    <fieldset><legend>Meeting types that need exec approval</legend>${MEETING_TYPES.map(t => `<label class="check"><input type="checkbox" data-type="${esc(t)}" ${s.approvalTypes.includes(t) ? 'checked' : ''}> ${esc(t)}</label>`).join('')}</fieldset>
    <h3 class="h">Rooms, tables and stations ${tip('Room kinds', 'Dedicated rooms are kept for one purpose, such as the CEO or media. Pooled rooms go to any meeting that fits.')}</h3>
    <table><thead><tr><th>Name</th><th>Seats</th><th>Kind</th><th>Only for</th><th>Note</th></tr></thead><tbody>${rooms}</tbody></table>
    <button class="ghost small" data-act="addRoom">${ic('plus')}Add room</button>
    <h3 class="h">Execs and their assistants</h3>
    <table><thead><tr><th>Exec</th><th>Title</th><th>Assistant</th><th>Availability</th></tr></thead><tbody>${execs}</tbody></table>`;
}

// ---------- results dashboard

function kpis(ms) {
  const held = ms.filter(m => ['held', 'outcome'].includes(m.stage));
  const noShow = ms.filter(m => m.stage === 'no_show').length;
  const booked = ms.filter(m => m.cohort !== 'Ad hoc');
  const events = [...new Set(ms.map(m => m.event))];
  const target = events.reduce((t, e) => t + targetFor(e), 0);
  let asks = 0, unanswered = 0;
  booked.forEach(m => {
    Object.values(m.approvals || {}).forEach(a => { asks++; if (a.s === 'pending') unanswered++; });
    if (m.rsvp) { asks++; if (m.rsvp === 'pending') unanswered++; }
  });
  const pipeline = ms.reduce((t, m) => t + (m.oppValue && m.oppDays <= ATTRIBUTION_DAYS ? m.oppValue : 0), 0);
  const funnel = [
    ['Requested', booked.length],
    ['Approved', booked.filter(m => !['requested', 'declined'].includes(m.stage)).length],
    ['Accepted', booked.filter(m => ['accepted', 'held', 'no_show', 'outcome'].includes(m.stage)).length],
    ['Held', booked.filter(m => ['held', 'outcome'].includes(m.stage)).length],
    ['Outcome logged', booked.filter(m => m.stage === 'outcome').length],
  ];
  const turnaround = S.setup.execs.map(e => {
    const hrs = ms.filter(m => m.approvals?.[e.id]?.at && m.approvals[e.id].s !== 'pending')
      .map(m => (m.approvals[e.id].at - m.requestedAt) / 36e5).sort((a, b) => a - b);
    return [e.name, hrs.length ? hrs[Math.floor(hrs.length / 2)] : null];
  });
  const allHrs = ms.flatMap(m => Object.values(m.approvals || {}).filter(a => a.at && a.s !== 'pending').map(a => (a.at - m.requestedAt) / 36e5)).sort((a, b) => a - b);
  // Only the live show has its room schedule in the data, so room use covers that event alone.
  const slots = events.includes(LIVE_EVENT) ? S.setup.rooms.length * SLOTS.length * DAYS.length : 0;
  return {
    held: held.length, target, showRate: held.length + noShow ? held.length / (held.length + noShow) : 0,
    noRsvp: asks ? unanswered / asks : 0, pipeline, funnel, turnaround, approvalMedian: allHrs.length ? allHrs[Math.floor(allHrs.length / 2)] : null,
    roomUtil: slots ? booked.filter(m => m.event === LIVE_EVENT && m.room && active(m)).length / slots : null,
    outcomeRate: held.length ? ms.filter(m => m.stage === 'outcome').length / held.length : 0,
  };
}

// The live show's target comes from Event setup; past events keep theirs.
const pct = x => `${Math.round(x * 100)}%`;
const targetFor = e => (e === LIVE_EVENT ? S.setup.target : TARGETS[e] || 0);

function viewDash() {
  const f = S.filters;
  // An event with no date in the events tab is never dropped by the date filter.
  const inDates = e => !EVENT_DATES[e] || ((!f.from || EVENT_DATES[e] >= f.from) && (!f.to || EVENT_DATES[e] <= f.to));
  const events = [...new Set(all().map(m => m.event))].filter(inDates);
  const ms = all().filter(m => inDates(m.event) && (f.event === 'All' || m.event === f.event) && (f.segment === 'All' || m.segment === f.segment) && (f.cohort === 'All' || m.cohort === f.cohort));
  const k = kpis(ms);
  const maxF = Math.max(1, ...k.funnel.map(x => x[1]));
  const cohorts = ['Pre-booked', 'Booked onsite', 'Ad hoc'];
  const byEvent = events.map(e => all().filter(m => m.event === e && (f.segment === 'All' || m.segment === f.segment)));
  const maxE = Math.max(1, ...byEvent.map(x => x.length));
  const filt = (key, label, list) => `<label>${label}<select data-filter="${key}">${options(['All', ...list], f[key])}</select></label>`;
  const mini = (label, value, note) => `<div class="mini"><span class="tile-label">${label}</span><strong>${value}</strong><small>${note}</small></div>`;
  const slowest = k.turnaround.filter(x => x[1] != null).sort((a, b) => b[1] - a[1])[0];
  const tile = (label, value, help, extra = '') => `<div class="tile"><span class="tile-label">${label} ${tip(label, help)}</span><strong>${value}</strong>${extra}</div>`;
  const dates = Object.values(EVENT_DATES).filter(Boolean).sort(), span = `min="${dates[0] || ''}" max="${dates.at(-1) || ''}"`;
  return `<div class="filters" data-tour="filters">${filt('event', 'Event', events)}${filt('segment', 'Event type', [...new Set(Object.values(SEGMENTS))])}${filt('cohort', 'Booked', cohorts)}
      <label class="held">Held <input type="date" data-filter="from" value="${f.from}" ${span} aria-label="Held from"><span>to</span><input type="date" data-filter="to" value="${f.to}" ${span} aria-label="Held to"></label></div>
    <div class="tiles" data-tour="tiles">
      ${tile('Held vs target', `${k.held} / ${k.target}`, 'Meetings that took place, booth walk-ups included, against the target set for each event.', `<div class="bar" role="img" aria-label="${Math.round(k.target ? (k.held / k.target) * 100 : 0)}% of target"><i style="width:${Math.min(100, k.target ? (k.held / k.target) * 100 : 0)}%"></i></div>`)}
      ${tile('Pipeline influenced', money(k.pipeline), `Value of opportunities created or moved forward within ${ATTRIBUTION_DAYS} days of a meeting.`, `<small>within ${ATTRIBUTION_DAYS} days of the meeting</small>`)}
      ${tile('Show rate', pct(k.showRate), 'Attended meetings divided by attended plus no-shows.', '<small>attended vs no-show</small>')}
      ${tile('No RSVP', pct(k.noRsvp), 'Share of invites and approval requests that never got an answer. Nobody is chased automatically.', '<small>unanswered invites and approval asks</small>')}
    </div>
    <div class="cols">
      <section class="panel" data-tour="changes"><h2 class="h">Activity by customer ${tip('Activity by customer', 'Every step a meeting takes, folded by customer, latest activity first. The arrow shows where the invite stands.')}</h2>${changeFeed()}</section>
      <section class="panel" data-tour="funnel"><h2 class="h">Funnel by stage</h2>${k.funnel.map(([n, v]) => `<div class="hbar"><span>${n}</span><div><i style="width:${(v / maxF) * 100}%"></i></div><b>${v}</b></div>`).join('')}
        <p class="meta">Booked meetings only. ${ms.filter(m => m.cohort === 'Ad hoc').length} booth walk-ups skip these stages and count in Held vs target.</p></section>
    </div>
    <div class="cols">
      <section class="panel"><h2 class="h">Meetings by how they were booked</h2>${byEvent.map((ms2, i) => `<div class="hbar"><span>${esc(events[i])}</span><div class="stack" style="width:${(ms2.length / maxE) * 100}%">${cohorts.map((c, j) => { const n = ms2.filter(m => m.cohort === c).length; return n ? `<i class="c${j}" style="flex:${n}" title="${c}: ${n}"></i>` : ''; }).join('')}</div><b>${ms2.length}</b></div>`).join('')}
        <p class="legend">${cohorts.map((c, j) => `<i class="c${j}"></i>${c}`).join(' ')}</p></section>
      <section class="panel"><h2 class="h">By event</h2><table><thead><tr><th>Event</th><th>Type</th><th>Held vs target</th><th>Show rate</th><th>No RSVP</th><th>Pipeline</th></tr></thead><tbody>
        ${events.map((e, i) => { const x = kpis(byEvent[i]); return `<tr><td>${esc(e)}</td><td>${SEGMENTS[e]}</td><td>${x.held} / ${targetFor(e)}</td><td>${pct(x.showRate)}</td><td>${pct(x.noRsvp)}</td><td>${money(x.pipeline)}</td></tr>`; }).join('')}</tbody></table></section>
    </div>
    <section class="panel"><h2 class="h">Exec staff and ops</h2><div class="minis">
      ${mini('Approval time', k.approvalMedian == null ? '–' : `${Math.round(k.approvalMedian)} h`, slowest ? `slowest: ${esc(slowest[0])}, ${Math.round(slowest[1])} h` : 'median, all execs')}
      ${mini(`Room use ${tip('Room use', 'Share of room time slots at the live show that hold a booked meeting.')}`, k.roomUtil == null ? '–' : pct(k.roomUtil), esc(LIVE_EVENT))}
      ${mini('Outcomes logged', pct(k.outcomeRate), 'of meetings held')}</div></section>`;
}

// The log tab, newest first. Older rows may name an exec by id, so names are looked up.
// Where a meeting's invite stands, as leadership reads it: [kind, label, arrow].
const RSVP_STATE = { ok: ['Accepted', 'arrow-up-right'], warn: ['New time proposed', 'arrow-left-right'], bad: ['Declined', 'arrow-down-right'], none: ['No reply', 'arrow-right'] };
function rsvpState(m) {
  if (m.rsvp === 'proposed') return 'warn';
  if (m.rsvp === 'declined' || ['declined', 'cancelled'].includes(m.stage)) return 'bad';
  if (m.rsvp === 'accepted' || ['held', 'outcome', 'no_show'].includes(m.stage)) return 'ok';
  return 'none';
}
const rsvpChip = m => { const k = rsvpState(m), [label, icon] = RSVP_STATE[k]; return `<span class="rs ${k}">${ic(icon)}${label}</span>`; };

// The log, folded by customer: newest activity first, each step inside the customer's fold.
function changeFeed() {
  const at = v => new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const groups = new Map();
  S.log.forEach(l => {
    const m = all().find(x => x.id === l.meetingId);
    if (!m) return;
    const g = groups.get(m.account) || { meetings: new Map(), rows: [], last: '' };
    g.meetings.set(m.id, m); g.rows.push(l); g.last = l.at > g.last ? l.at : g.last;
    groups.set(m.account, g);
  });
  if (!groups.size) return '<p class="meta">No changes yet.</p>';
  const legend = `<p class="legend-row rs-legend">${Object.keys(RSVP_STATE).map(k => `<span class="rs ${k}">${ic(RSVP_STATE[k][1])}${RSVP_STATE[k][0]}</span>`).join('')}</p>`;
  return legend + [...groups].sort((a, b) => b[1].last.localeCompare(a[1].last)).map(([name, g]) => {
    const ms = [...g.meetings.values()].reverse();
    const step = l => `<li><time>${esc(at(l.at))}</time><span>${esc(l.stage)} <span class="meta">· ${esc(execById(l.by)?.name || l.by)}</span></span></li>`;
    // One block per meeting, so two meetings with the same customer never interleave.
    const steps = ms.map(m => `${ms.length > 1 ? `<p class="acc-mtg">${esc(m.type)} · ${esc(when(m))} ${rsvpChip(m)}</p>` : ''}
      <ol class="feed">${g.rows.filter(l => l.meetingId === m.id).reverse().map(step).join('')}</ol>`).join('');
    return `<details class="acc" data-acct="${esc(name)}" ${S.openAccts.includes(name) ? 'open' : ''}>
      <summary>${ic('chevron-right')}<strong>${esc(name)}</strong><span class="meta">${ms.length > 1 ? `${ms.length} meetings · ` : ''}${g.rows.length} update${g.rows.length > 1 ? 's' : ''} · ${esc(at(g.last))}</span>
        <span class="grow"></span>${ms.map(rsvpChip).join('')}</summary>
      ${steps}</details>`;
  }).join('');
}

// ---------- app shell

const VIEW_FN = { approvals: opsApprovals, rooms: opsRooms, rep: viewRep, exec: viewExec, owner: viewOwner, attendee: viewAttendee, host: viewHost, booth: viewBooth, dash: viewDash };

function pageHead() {
  const [, label, icon, desc] = VIEW[S.view];
  const ops = ['approvals', 'rooms'].includes(S.view) ? `<button class="ghost small" data-act="openSetup" data-tour="setup">${ic('sliders-horizontal')}Event setup</button>` : '';
  return `<header class="pagehead"><div><h1 id="page-title" tabindex="-1">${ic(icon)}${esc(label)}</h1><p>${esc(desc)}</p></div>
    <div class="row">${ops}<button class="small play" data-act="demo" data-tour="demo">${ic('play')}Play demo</button><button class="ghost small" data-act="tour" data-tour="guide">${ic('compass')}Guide me</button></div></header>`;
}

function render() {
  const key = focusKey();
  hideTip();
  const url = api.getUrl();
  $('#app').innerHTML = `<div class="shell ${S.rail ? 'rail' : ''}">
    <aside class="side">
      <div class="brand"><span class="logo">${ic('calendar-check')}</span><strong class="lbl">Rendezvue</strong></div>
      <nav aria-label="Roles" data-tour="nav">${NAV.map(([g, items]) => `<div class="navgroup"><p class="navlabel">${g}</p>${items.map(([k, t, i, d]) => `
        <button class="navitem ${S.view === k ? 'on' : ''}" data-act="nav" data-k="${k}" ${S.view === k ? 'aria-current="page"' : ''} aria-label="${t}" data-tip="${esc(`${t}: ${d}`)}" data-tip-side="right">${ic(i)}<span class="lbl">${t}</span></button>`).join('')}</div>`).join('')}</nav>
      <div class="side-foot">
        <button class="navitem" data-act="pop" data-kind="backend" aria-label="${url ? 'Saving to Google Sheet' : 'Saving in this browser'}" data-tip="Where this demo saves its data. Click to change." data-tip-side="right"><span class="dot ${url ? 'on' : ''}"></span><span class="lbl">${url ? 'Saving to Google Sheet' : 'Saving in this browser'}</span></button>
        <button class="navitem" data-act="askReset" aria-label="Reset demo" data-tip="Restore the sample data in the Google Sheet." data-tip-side="right">${ic('rotate-ccw')}<span class="lbl">Reset demo</span></button>
        <button class="navitem" data-act="rail" data-tip="${S.rail ? 'Expand' : 'Collapse'} the sidebar" data-tip-side="right" aria-label="${S.rail ? 'Expand' : 'Collapse'} sidebar">${ic(S.rail ? 'panel-left-open' : 'panel-left-close')}<span class="lbl">Collapse</span></button>
      </div>
    </aside>
    <div class="content">${pageHead()}${S.view === 'dash' ? '' : stepper()}<main id="main">${VIEW_FN[S.view]()}</main></div></div>`;
  renderStatus();
  restoreFocus(key);
  if (S.tour) placeTour();
  if (S.demo) placeDemo();
}

// The page is rebuilt on most actions, so focus is restored by the control's data attributes.
const FOCUS_ATTRS = ['act', 'id', 'k', 's', 'a', 'v', 'f', 'exec', 'filter', 'w', 'r', 'kind'];
function focusKey(el = document.activeElement) {
  if (!el || el === document.body || !el.closest?.('#app')) return null;
  return FOCUS_ATTRS.filter(a => el.dataset[a] !== undefined).map(a => `[data-${a}="${CSS.escape(el.dataset[a])}"]`).join('') || null;
}
// Back to the control that opened an overlay, or the page heading if that control is gone.
const refocus = sel => (document.querySelector(`#app ${sel}`) || $('#page-title'))?.focus({ preventScroll: true });
const restoreFocus = key => key && refocus(key);

// ---------- overlays: popovers for quick choices, a drawer for Event setup, a dialog for reset

function positionNear(el, r) {
  const b = el.getBoundingClientRect();
  const left = Math.min(Math.max(8, r.left), innerWidth - b.width - 8);
  const top = r.bottom + 6 + b.height < innerHeight ? r.bottom + 6 : Math.max(8, r.top - b.height - 6);
  Object.assign(el.style, { left: `${left}px`, top: `${top}px` });
}

function popBody(kind, id) {
  if (kind === 'backend') {
    const url = api.getUrl();
    return `<h2 class="h">Where data is saved</h2>
      <p class="meta">${url ? 'Connected to a Google Sheet. Every change is saved there.' : 'Changes are saved in this browser only.'}</p>
      <label>Apps Script web app URL<input id="sheetUrl" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(url)}"></label>
      <div class="row end">${url ? '<button class="ghost small" data-act="useLocal">Use this browser</button>' : ''}<button class="small" data-act="saveUrl">${ic('link')}Connect</button></div>`;
  }
  const m = S.meetings.find(x => x.id === id);
  if (kind === 'room') {
    const fits = roomsThatFit(m);
    return `<h2 class="h">Room for ${esc(m.account)}</h2><p class="meta">${m.size} people · ${esc(when(m))}</p>
      ${fits.length ? `<div class="roomlist">${fits.map(r => `<button class="roomopt" data-act="pickRoom" data-id="${m.id}" data-r="${r.id}" aria-pressed="${r.id === m.room}">
        <strong>${esc(r.name)}</strong><span class="meta">${r.cap} seats · ${r.kind}${r.note ? ` · ${esc(r.note)}` : ''}</span></button>`).join('')}</div>`
        : `<p>No free room seats ${m.size} at this time.</p><button class="small ghost" data-act="openSetup">Add a room in Event setup</button>`}`;
  }
  if (kind === 'propose') {
    const a = acct(m.account), free = SLOTS.filter(t => !a.ea || !custBusy(a, S.propose[id]?.day || m.day, t, m.id));
    const p = S.propose[id] || (S.propose[id] = { day: m.day, time: free.find(t => t > m.time) || free[0] || m.time });
    if (!free.includes(p.time)) p.time = free[0] || p.time;
    return `<h2 class="h">Suggest another time</h2><p class="meta">Now: ${esc(when(m))}</p>
      <div class="grid2"><label>Day<select data-p="day" data-id="${id}">${options(DAYS, p.day)}</select></label>
      <label>Time<select data-p="time" data-id="${id}">${options(free, p.time)}</select></label></div>
      <p class="meta">${a.ea ? `Only times ${esc(vipName(a))} is free. ` : ''}The rep can accept it in one tap.</p>
      <div class="row end"><button class="small" data-act="sendPropose" data-id="${id}">${ic('send')}Send suggestion</button></div>`;
  }
  return '';
}

function openPop(kind, id, rect, key) {
  const pop = $('#pop');
  S.pop = { key };
  pop.innerHTML = popBody(kind, id);
  if (!pop.matches(':popover-open')) pop.showPopover();
  positionNear(pop, rect);
  pop.querySelector('input, select, button')?.focus();
}
function closePop() { const pop = $('#pop'); if (pop.matches(':popover-open')) pop.hidePopover(); }

function renderDrawer() {
  $('#drawer').innerHTML = `<header class="drawer-head"><h2 id="drawer-title">Event setup</h2>
      <button class="icon-btn" data-act="closeSetup" aria-label="Close">${ic('x')}</button></header>
    <div class="drawer-body">${opsSetup(S.draft)}</div>
    <footer class="drawer-foot">${S.confirmDiscard
      ? `<span class="meta">Discard your unsaved changes?</span><button class="ghost small" data-act="keepEditing">Keep editing</button><button class="danger small" data-act="discard">Discard</button>`
      : `<button class="ghost" data-act="closeSetup">Cancel</button><button data-act="saveSetup">${ic('save')}Save setup</button>`}</footer>`;
}
function openSetup() {
  closePop();
  S.draft = structuredClone(S.setup); S.dirty = false; S.confirmDiscard = false;
  renderDrawer();
  $('#drawer').showModal();
}
function closeSetup(force) {
  if (S.dirty && !force) { S.confirmDiscard = true; renderDrawer(); return $('#drawer [data-act=keepEditing]').focus(); }
  $('#drawer').close();
}

function askReset() {
  $('#confirm').innerHTML = api.getUrl()
    ? `<h2 id="confirm-title">Restore the sample data?</h2><p>This rewrites the connected Google Sheet with the sample data. Meetings made in this demo are removed.</p>
    <div class="row end"><button class="ghost" data-act="cancelReset" autofocus>Cancel</button><button class="danger" data-act="doReset">Restore sample data</button></div>`
    : `<h2 id="confirm-title">Connect the Sheet first</h2><p>The sample data lives in the Google Sheet, so restoring it needs the Sheet connected.</p>
    <div class="row end"><button data-act="cancelReset" autofocus>OK</button></div>`;
  $('#confirm').showModal();
}

// ---------- info tips: hover after a short delay, focus at once, Esc to hide

const tipBox = $('#tipbox');
let tipEl = null, tipTimer;
function showTip(el) {
  clearTimeout(tipTimer);
  tipEl = el;
  // Inside a modal dialog or popover the tip must live in that top layer to be seen.
  (el.closest('dialog, [popover]') || document.body).append(tipBox);
  tipBox.textContent = el.dataset.tip;
  tipBox.classList.add('on');
  el.setAttribute('aria-describedby', 'tipbox');
  const r = el.getBoundingClientRect(), b = tipBox.getBoundingClientRect();
  let left, top;
  if (el.dataset.tipSide === 'right') { left = r.right + 10; top = r.top + r.height / 2 - b.height / 2; }
  else { left = r.left + r.width / 2 - b.width / 2; top = r.top - b.height - 8 < 8 ? r.bottom + 8 : r.top - b.height - 8; }
  Object.assign(tipBox.style, { left: `${Math.min(Math.max(8, left), innerWidth - b.width - 8)}px`, top: `${Math.max(8, top)}px` });
}
function hideTip() {
  clearTimeout(tipTimer);
  tipBox.classList.remove('on');
  tipEl?.removeAttribute('aria-describedby');
  tipEl = null;
}
document.addEventListener('mouseover', e => {
  if (e.target.closest('#tipbox')) return;
  const el = e.target.closest('[data-tip]');
  if (el === tipEl) return;
  hideTip();
  if (el) tipTimer = setTimeout(() => showTip(el), 350);
});
document.addEventListener('focusin', e => { const el = e.target.closest?.('[data-tip]'); if (el && el.matches(':focus-visible')) showTip(el); });
document.addEventListener('focusout', hideTip);

// ---------- guided tour: once on first visit, then on demand per screen

const TOURS = {
  welcome: [
    ['nav', 'Switch roles here', 'Each item is one person in a meeting program, top to bottom in the order a meeting reaches them.'],
    ['demo', 'Watch it play', 'Play demo fills in the screens chapter by chapter and says whose screen each one is. Nothing is saved.'],
    ['stepper', 'Track the selected meeting', 'This bar shows which stage the meeting is at, and the line under it says who acts next.'],
    ['guide', 'Help on every screen', 'Use Guide me for a short tour of any screen, and hover an info icon to see what an item does.'],
  ],
  rep: [
    ['account', 'Start with the account', 'Accounts come from your CRM, and target accounts are flagged.'],
    ['execs', 'Add executives', 'Only execs free at that time can be picked, and each one approves on their own.'],
    ['route', 'Who hears about it', 'Each exec\'s assistant, the attendees and the account manager, and what each one gets.'],
    ['submit', 'Send it', 'If no approval is needed, the room is booked and the invite goes out from your own mailbox.'],
    ['replies', 'Every answer comes back', 'Exec declines and customer replies land here; accept a new time in one tap.'],
  ],
  exec: [
    ['actingas', 'Exec or assistant', "An assistant can decide on their exec's behalf."],
    ['asks', 'One tap to decide', 'Each request shows the account, the time and why the rep wants the meeting.'],
    ['calendar', "The exec's day", 'Meetings with their guests, blocked time, and the asked slot, so a clash shows before approving. A crown marks an exec.'],
  ],
  owner: [['alerts', 'No surprises', 'One email per booking on your accounts, updated when the customer replies.']],
  attendee: [['invite', 'A normal calendar invite', 'The customer can accept, decline or suggest another time from their own calendar.']],
  host: [
    ['checkin', 'Check meetings in', 'After each slot, mark the meeting attended or a no-show.'],
    ['outcome', 'Log the outcome', 'Three taps record how it went, the next step and any opportunity.'],
  ],
  booth: [['walkups', 'Walk-ups count too', 'One tap turns a scanned badge into a logged meeting.']],
  approvals: [
    ['queue', 'Waiting on execs', 'See who each request is waiting on and for how long.'],
    ['nudge', 'Planned re-nudges only', 'You can re-nudge only as often as set in Event setup; nothing is sent automatically.'],
    ['setup', 'Event setup', 'Set the target, rooms, execs and which meetings need approval.'],
  ],
  rooms: [
    ['grid', 'Every room by time slot', 'Click a highlighted meeting to move it to another room.'],
    ['legend', 'Reading the grid', 'Striped slots were booked earlier and are taken.'],
  ],
  dash: [
    ['filters', 'Slice the results', 'Filter by event, sponsored or owned, and how the meeting was booked.'],
    ['tiles', 'Headline numbers', 'Hover the info icon on each card to see exactly how it is counted.'],
    ['changes', 'Every customer at a glance', 'Activity is folded by customer; the arrow shows whether the invite was accepted, declined, moved or not answered. Open one to see each step.'],
    ['funnel', 'Where meetings drop off', 'Booked meetings at each stage, from request to logged outcome.'],
  ],
};

function startTour(name) {
  if ($('#drawer').open || S.demo) return;
  closePop();
  const steps = (TOURS[name] || []).filter(([a]) => document.querySelector(`[data-tour="${a}"]`));
  if (!steps.length) return;
  S.tour = { steps, i: 0 };
  showTourStep();
}
function showTourStep() {
  const t = S.tour, [anchor, title, text] = t.steps[t.i], n = t.steps.length;
  document.querySelector(`[data-tour="${anchor}"]`)?.scrollIntoView({ block: 'center' });
  $('#coach').innerHTML = `<div class="coach-catch"></div><div class="coach-ring"></div>
    <div class="coach" role="dialog" aria-modal="true" aria-labelledby="coach-t" aria-describedby="coach-d">
      <p class="coach-n">${t.i + 1} of ${n}</p><h2 id="coach-t">${esc(title)}</h2><p id="coach-d">${esc(text)}</p>
      <div class="row"><button class="link" data-act="tourSkip">${t.i === n - 1 ? 'Close' : 'Skip tour'}</button><span class="grow"></span>
        ${t.i ? '<button class="ghost small" data-act="tourBack">Back</button>' : ''}<button class="small" data-act="tourNext">${t.i === n - 1 ? 'Done' : 'Next'}</button></div></div>`;
  placeTour();
  $('.coach [data-act=tourNext]').focus();
}
function placeTour() {
  const t = S.tour;
  placeCoach(t && document.querySelector(`[data-tour="${t.steps[t.i][0]}"]`), $('.coach'));
}
function placeCoach(el, pop) {
  const ring = $('.coach-ring');
  if (!el || !ring || !pop) return;
  const r = el.getBoundingClientRect(), b = pop.getBoundingClientRect();
  Object.assign(ring.style, { top: `${r.top - 6}px`, left: `${r.left - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
  let left, top;
  if (r.right + b.width + 24 < innerWidth && r.width < innerWidth / 3) { left = r.right + 18; top = r.top; }
  else { left = r.left; top = r.bottom + 18 + b.height < innerHeight ? r.bottom + 18 : r.top - b.height - 18; }
  Object.assign(pop.style, { left: `${Math.min(Math.max(12, left), innerWidth - b.width - 12)}px`, top: `${Math.min(Math.max(12, top), innerHeight - b.height - 12)}px` });
}
function endTour() {
  S.tour = null;
  localStorage.setItem('zmp-tour-seen', '1');
  $('#coach').innerHTML = '';
  $('#app [data-act=tour]')?.focus({ preventScroll: true });
}
addEventListener('resize', () => { if (S.tour) placeTour(); if (S.demo) placeDemo(); });
addEventListener('scroll', () => { if (S.tour) placeTour(); if (S.demo) placeDemo(); }, { passive: true });

// ---------- play demo: one meeting told in four chapters, filled in on the real screens.
// It runs on a copy: Exit puts every meeting, log line and form back, and nothing reaches the Sheet.

const CHAPTERS = ['The rep plans the meeting', 'The EA checks the calendar and replies', 'The rep and account manager hear the RSVP', 'Leadership tracks the results'];
const pause = ms => new Promise(r => setTimeout(r, ms));

// The demo's meeting comes from the data: the first target account, the first two execs and a slot all of them have free.
function demoPlan() {
  const [e1, e2] = S.setup.execs;
  const acc = ACCOUNTS.find(a => a.target) || ACCOUNTS[0];
  const type = S.setup.approvalTypes[0] || MEETING_TYPES[0];
  const ids = [e1, e2].filter(Boolean).map(e => e.id);
  let day = DAYS[0], time = SLOTS[0];
  outer: for (const d of DAYS) for (const t of SLOTS) {
    if (!ids.some(id => execBusy(id, d, t)) && suggestRoom({ size: DEFAULT_SIZE, execs: ids, approvals: {}, type, day: d, time: t })) { day = d; time = t; break outer; }
  }
  return { e1, e2, acc, type, day, time, guest: (acc.contact || '').split(',')[0] };
}

function demoSteps(p) {
  const { e1, e2, acc, guest } = p, rep = `${REP.name} · sales rep`, ea = `${e1.ea} · assistant to ${e1.name}`;
  const lead = LEAD.name ? `${LEAD.name} · ${LEAD.title || LEAD.role}` : 'Sales leadership';
  const id = () => S.demo.id;
  const open = () => { S.openAccts = [...new Set([...S.openAccts, acc.name])]; };
  return [
    { ch: 1, who: rep, view: 'rep', anchor: 'request', title: 'The rep fills in the request',
      text: `${REP.name} wants ${e1.name} (${e1.title}) and ${e2.name} (${e2.title}) in a meeting with ${acc.name}. The account and its contact come from the CRM.`,
      run: async () => {
        await demoFill('account', acc.name); await demoFill('type', p.type); await demoFill('day', p.day); await demoFill('time', p.time);
        await demoTick(e1.id); await demoTick(e2.id);
        await demoType('why', `${guest} wants leadership in the room before the ${acc.name} decision.`);
      } },
    { ch: 1, who: rep, view: 'rep', anchor: 'route', title: 'Everyone who needs to know is on it',
      text: `Before sending, ${REP.name} sees who it reaches: each exec's assistant for approval, ${guest} for the invite, and ${acc.owner}, the account manager.` },
    { ch: 1, who: rep, view: 'rep', anchor: 'stepper', title: 'Sent in one click',
      text: `The request now waits on ${e1.ea} and ${e2.ea}. The tracker shows the stage and who acts next.`,
      run: () => { submitRequest(); S.demo.id = S.selected; } },
    { ch: 2, who: ea, view: 'exec', execAs: e1.id, anchor: 'asks', title: 'The EA gets the request',
      text: `${e1.ea} sees the account, who asked, why, and whether ${e1.name} is free at ${p.day} ${p.time}.` },
    { ch: 2, who: ea, view: 'exec', execAs: e1.id, anchor: 'calendar', title: "Checks the exec's calendar",
      text: `The asked slot sits inside ${e1.name}'s day, next to blocked time and other meetings, so a clash would show before saying yes.` },
    { ch: 2, who: ea, view: 'exec', execAs: e1.id, anchor: 'calendar', title: 'Replies: approved',
      text: `${e1.ea} approves for ${e1.name}, and ${e2.ea} does the same for ${e2.name}. A room is assigned and the invite goes out from ${REP.name}'s mailbox. It is now on the calendar with its guests; the crown marks an exec.`,
      run: () => { decide(id(), e1.id, 'approved'); decide(id(), e2.id, 'approved'); } },
    { ch: 3, who: `${guest} · the customer`, view: 'attendee', attAs: acc.name, anchor: 'invite', title: "The invite lands in the customer's calendar",
      text: `It comes from ${REP.name}'s own address, with the time, the room and the execs attending. ${guest} accepts.`,
      run: async () => { await pause(900); rsvp(id(), 'accepted'); } },
    { ch: 3, who: `${acc.owner} · account manager`, view: 'owner', anchor: 'alerts', title: 'The account manager is told',
      text: `${acc.owner} gets one email for the booking on ${acc.name}, updated with ${guest}'s answer.` },
    { ch: 3, who: rep, view: 'rep', anchor: 'replies', title: 'So is the rep',
      text: `${REP.name} sees the acceptance next to their meetings. Had ${guest} proposed another time, one tap would accept it.` },
    { ch: 4, who: lead, view: 'dash', anchor: 'changes', title: 'Every customer at a glance',
      text: `Activity is folded by customer, each with an arrow for where the invite stands. Opening ${acc.name} shows every step just taken: request, approvals, invite and reply.`,
      run: open },
    { ch: 4, who: lead, view: 'dash', anchor: 'tiles', title: 'And the results',
      text: 'Meetings held against target, pipeline influenced, show rate and unanswered asks, across every event.' },
  ];
}

function startDemo() {
  closePop();
  if (S.tour) endTour();
  S.demo = { saved: demoState(), snaps: [], steps: demoSteps(demoPlan()), i: -1, busy: false };
  S.form = blankForm(); S.selected = null;
  demoGo(0);
}

// What a step can change; snapshotted before each step so Back undoes it.
const DEMO_KEEP = ['meetings', 'log', 'form', 'selected', 'view', 'execAs', 'attAs', 'calDay', 'outcome', 'propose', 'openAccts'];
const demoState = () => structuredClone(Object.fromEntries(DEMO_KEEP.map(k => [k, S[k]])));

const demoNext = () => S.demo && demoGo(S.demo.i + 1);
const demoBack = () => S.demo && S.demo.i > 0 && demoGo(S.demo.i - 1);

async function demoGo(i) {
  const d = S.demo;
  if (!d || d.busy) return;
  if (i >= d.steps.length) return endDemo();
  // Going back restores the screen as it was before that step, then plays the step again.
  if (d.snaps[i]) { Object.assign(S, structuredClone(d.snaps[i].state)); d.id = d.snaps[i].id; }
  else d.snaps[i] = { state: demoState(), id: d.id };
  d.snaps.length = i + 1;
  d.i = i;
  const st = d.steps[i];
  d.busy = true;
  Object.assign(S, { view: st.view, calDay: null }, st.execAs ? { execAs: st.execAs } : {}, st.attAs ? { attAs: st.attAs } : {});
  render(); showDemo(); scrollTo(0, 0);
  await pause(250);
  await st.run?.();
  d.busy = false;
  render(); showDemo();
}

function endDemo() {
  if (!S.demo) return;
  Object.assign(S, S.demo.saved);
  S.demo = null;
  $('#coach').innerHTML = '';
  render();
  $('#app [data-act=demo]')?.focus({ preventScroll: true });
}

function showDemo() {
  const d = S.demo, st = d.steps[d.i], last = d.i === d.steps.length - 1;
  const dots = d.steps.map((x, i) => `<i class="${i < d.i ? 'done' : i === d.i ? 'now' : ''}" style="--c: var(--ch${x.ch})"></i>`).join('');
  $('#coach').innerHTML = `<div class="coach-catch"></div><div class="coach-ring demo"></div>
    <div class="coach demo-card" role="dialog" aria-modal="true" aria-labelledby="demo-t" aria-describedby="demo-d" style="--c: var(--ch${st.ch})">
      <p class="coach-n">Chapter ${st.ch} of ${CHAPTERS.length} · ${esc(CHAPTERS[st.ch - 1])}</p>
      <p class="persona">${ic('user-round')}<span>Whose screen: <strong>${esc(st.who)}</strong></span></p>
      <h2 id="demo-t">${esc(st.title)}</h2><p id="demo-d">${esc(st.text)}</p>
      <div class="dots" aria-hidden="true">${dots}</div>
      <div class="row"><button class="link" data-act="demoExit">Exit demo</button><span class="grow"></span>
        <span class="meta">${d.i + 1} of ${d.steps.length}</span>
        ${d.i ? `<button class="ghost small" data-act="demoBack" ${d.busy ? 'disabled' : ''}>${ic('arrow-left')}Back</button>` : ''}
        <button class="small" data-act="demoNext" ${d.busy ? 'disabled' : ''}>${d.busy ? 'Filling in…' : last ? 'Finish' : 'Next'}</button></div>
      <p class="meta demo-note">${ic('info')} Demo only: nothing is saved to the Sheet.</p></div>`;
  placeDemo(true);
  if (!d.busy) $('.demo-card [data-act=demoNext]').focus({ preventScroll: true });
}

function placeDemo(scroll) {
  const d = S.demo, el = d && document.querySelector(`[data-tour="${d.steps[d.i].anchor}"]`);
  if (scroll && el) el.scrollIntoView({ block: 'center' });
  const card = $('.demo-card');
  placeCoach(el, card);
  if (!el || !card) return;
  // Dock in a bottom corner, on the side away from what it points at, so the highlighted screen stays clear.
  const r = el.getBoundingClientRect(), b = card.getBoundingClientRect();
  const onRight = r.width < innerWidth * 0.6 && r.left + r.width / 2 > innerWidth * 0.6;
  Object.assign(card.style, { left: `${onRight ? 16 : innerWidth - b.width - 16}px`, top: `${innerHeight - b.height - 16}px` });
}

// Autofill: change the form the way a person would, one field at a time, with the field flashed.
async function demoFill(f, v) {
  S.form[f] = v;
  if (f === 'account') S.form.attendees = acct(v).contact;
  render(); placeDemo();
  $(`[data-f=${f}]`)?.classList.add('autofilled');
  await pause(350);
}
async function demoTick(execId) {
  if (!S.form.execs.includes(execId)) S.form.execs = [...S.form.execs, execId];
  render(); placeDemo();
  $(`[data-exec=${execId}]`)?.closest('label').classList.add('autofilled');
  await pause(350);
}
async function demoType(f, text) {
  const el = $(`[data-f=${f}]`);
  el?.classList.add('autofilled');
  const words = text.split(' ');
  for (let i = 1; i <= words.length; i++) { S.form[f] = words.slice(0, i).join(' '); if (el) el.value = S.form[f]; await pause(70); }
  S.form[f] = text;
  render(); placeDemo();
}

// ---------- events

document.addEventListener('click', e => {
  const t = e.target.closest('.tip');
  if (t) { tipEl === t ? hideTip() : showTip(t); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const { act, id, k } = b.dataset;
  if (act === 'nav') { S.view = k; render(); $('#page-title').focus({ preventScroll: true }); scrollTo(0, 0); }
  else if (act === 'select') { S.selected = id; render(); }
  else if (act === 'submit') submitRequest();
  else if (act === 'decide') decide(id, S.execAs, b.dataset.s);
  else if (act === 'rsvp') rsvp(id, b.dataset.a);
  else if (act === 'newtime') acceptNewTime(id);
  else if (act === 'cancel') setStage(id, 'cancelled', REP.name);
  else if (act === 'stage') setStage(id, b.dataset.s, 'Host');
  else if (act === 'nudge') nudge(id);
  else if (act === 'chip') { S.outcome[id] = { ...S.outcome[id], [k]: b.dataset.v }; render(); }
  else if (act === 'outcome') saveOutcome(id);
  else if (act === 'walkup') logWalkup(+b.dataset.w);
  else if (act === 'pop') {
    const rect = b.getBoundingClientRect(), key = focusKey(b);
    if (b.dataset.kind === 'room') { S.selected = id; render(); }
    openPop(b.dataset.kind, id, rect, key);
  }
  else if (act === 'pickRoom') { closePop(); assignRoom(id, b.dataset.r); }
  else if (act === 'sendPropose') { closePop(); rsvp(id, 'proposed'); }
  else if (act === 'saveUrl') { api.setUrl($('#sheetUrl').value); closePop(); boot(); }
  else if (act === 'useLocal') { api.setUrl(''); closePop(); boot(); }
  else if (act === 'openSetup') openSetup();
  else if (act === 'closeSetup') closeSetup();
  else if (act === 'keepEditing') { S.confirmDiscard = false; renderDrawer(); }
  else if (act === 'discard') closeSetup(true);
  else if (act === 'addRoom') { S.draft.rooms.push({ id: `R${Date.now().toString(36)}`, name: 'New room', cap: DEFAULT_SIZE, kind: 'Pooled', onlyFor: '', note: '' }); S.dirty = true; renderDrawer(); $('#drawer tbody tr:last-child input')?.focus(); }
  else if (act === 'saveSetup') {
    const tables = setupTables(S.draft);
    applyData({ tables: { ...TABLES, ...tables }, meetings: [...S.history, ...S.meetings] });
    S.dirty = false; $('#drawer').close(); render();
    api.saveTables(tables).then(() => flash('Event setup saved')).catch(err => flash(`Could not save setup: ${err.message}`, true));
  }
  else if (act === 'askReset') askReset();
  else if (act === 'cancelReset') $('#confirm').close();
  else if (act === 'doReset') { $('#confirm').close(); api.reset().then(boot).then(() => flash('Sample data restored')).catch(err => flash(err.message, true)); }
  else if (act === 'retry') boot();
  else if (act === 'rail') { S.rail = !S.rail; localStorage.setItem('zmp-rail', S.rail ? '1' : '0'); render(); }
  else if (act === 'tour') startTour(S.view);
  else if (act === 'demo') startDemo();
  else if (act === 'demoNext') demoNext();
  else if (act === 'demoBack') demoBack();
  else if (act === 'demoExit') endDemo();
  else if (act === 'tourNext') { if (++S.tour.i >= S.tour.steps.length) endTour(); else showTourStep(); }
  else if (act === 'tourBack') { S.tour.i--; showTourStep(); }
  else if (act === 'tourSkip') endTour();
  else if (act === 'toastAction') { const fn = S.status.action.fn; S.status = ''; renderStatus(); fn(); }
  else if (act === 'toastClose') { S.status = ''; renderStatus(); }
});

document.addEventListener('toggle', e => {
  const name = e.target.dataset?.acct;
  if (name === undefined) return;
  S.openAccts = e.target.open ? [...new Set([...S.openAccts, name])] : S.openAccts.filter(x => x !== name);
}, true);

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (tipEl) { hideTip(); e.preventDefault(); return; }
  if (S.tour) { endTour(); e.preventDefault(); }
  if (S.demo) { endDemo(); e.preventDefault(); }
});

// Group size changes the suggested room; update just that line so typing never re-renders the form.
document.addEventListener('input', e => {
  const d = e.target.dataset;
  if (d.f === 'attendees' && S.formErr && e.target.value.trim()) { S.formErr = null; $('#att-err')?.remove(); e.target.removeAttribute('aria-invalid'); }
  if (d.f === 'attendees') $('#route-att').textContent = e.target.value || 'The attendees';
  if (d.f !== 'size') return;
  S.form.size = e.target.value;
  const room = suggestRoom({ ...S.form, size: +S.form.size });
  $('#suggested').textContent = roomById(room)?.name || 'none free at this size and time';
});

document.addEventListener('change', e => {
  const t = e.target, d = t.dataset;
  // Event setup fields edit the draft only; nothing outside the drawer changes until Save.
  if (t.closest('#drawer')) {
    if (d.s) S.draft[d.s] = +t.value;
    else if (d.roomF) S.draft.rooms[d.i][d.roomF] = d.roomF === 'cap' ? +t.value : t.value;
    else if (d.type) S.draft.approvalTypes = t.checked ? [...S.draft.approvalTypes, d.type] : S.draft.approvalTypes.filter(x => x !== d.type);
    S.dirty = true;
    return;
  }
  if (d.f) { S.form[d.f] = t.value; if (d.f === 'account') S.form.attendees = acct(t.value).contact; }
  else if (d.exec) S.form.execs = t.checked ? [...S.form.execs, d.exec] : S.form.execs.filter(x => x !== d.exec);
  else if (d.v) { S[d.v] = t.value; if (d.v === 'execAs' || d.v === 'attAs') S.calDay = null; }
  else if (d.filter) S.filters[d.filter] = t.value;
  else if (d.p) { S.propose[d.id] = { ...S.propose[d.id], [d.p]: t.value }; if (d.p === 'day') $('#pop').innerHTML = popBody('propose', d.id); return; }
  else return;
  // Typed fields keep their value without a re-render, so the click that blurred them still lands.
  if (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !['checkbox', 'date'].includes(t.type))) return;
  render();
});

// Esc on the drawer asks before dropping unsaved edits; the reset dialog only closes by its buttons.
$('#drawer').addEventListener('cancel', e => { if (S.dirty) { e.preventDefault(); closeSetup(); } });
$('#drawer').addEventListener('close', () => { if ($('#drawer').open) return; S.draft = null; S.confirmDiscard = false; refocus('[data-act=openSetup]'); }); // close fires late; skip if already reopened
$('#confirm').addEventListener('cancel', e => e.preventDefault());
$('#confirm').addEventListener('close', () => refocus('[data-act=askReset]'));
$('#pop').addEventListener('toggle', e => { if (e.newState === 'closed' && S.pop?.key && (document.activeElement === document.body || $('#pop').contains(document.activeElement))) refocus(S.pop.key); });

// Without data there is nothing to show but how to get it.
function renderNoData(err) {
  const [title, text] = !(err instanceof api.DataError) ? ['Could not reach the Google Sheet', err.message]
    : err.message === 'old-script' ? ['The Sheet script needs updating', "Paste the latest apps-script/Code.gs into the Sheet's Apps Script, then deploy a new version."]
      : ['No data yet', 'All data lives in the Google Sheet backend. Connect it and the sample data loads from there.'];
  $('#app').innerHTML = `<section class="panel empty-state"><h1>${ic('database')}${esc(title)}</h1><p>${esc(text)}</p>
    <div class="row"><button data-act="pop" data-kind="backend">${ic('link')}Connect the Google Sheet</button><button class="ghost" data-act="retry">Try again</button></div></section>`;
}

async function boot() {
  $('#app').innerHTML = '<p class="meta pad">Loading…</p>';
  let d;
  try { d = await api.load(); } catch (err) { return renderNoData(err); }
  applyData(d);
  Object.assign(S, { form: blankForm(), execAs: S.setup.execs[0]?.id, calDay: null, roomDay: DAYS[0], selected: null });
  render();
  if (!localStorage.getItem('zmp-tour-seen')) startTour('welcome');
}

boot();
