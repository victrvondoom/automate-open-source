import { h, toast, fmtDateTime, localToIso } from '../dom.js';
import { api } from '../api.js';
import { session } from '../state.js';
import { empty, chips, stars } from '../ui.js';

export default async function mentors({ rerender }) {
  const me = session.me.user;
  const [{ mentors: list, slotMinutes }, mine, catalog] = await Promise.all([
    api.get('/api/mentors'),
    me ? api.get('/api/my/sessions') : { sessions: [] },
    api.get('/api/catalog'),
  ]);
  const canOffer = me && (me.role === 'mentor' || session.me.stats?.mentorEligible);
  const root = h('div', { 'data-title': 'Mentors' });
  const run = (fn, ok) => async () => { try { await fn(); toast(ok); await rerender(); } catch (e) { toast(e.message, 'bad'); } };

  const offer = (() => {
    if (!canOffer) return null;
    const when = h('input', { type: 'datetime-local', required: true, 'aria-label': 'Start time' });
    const area = h('select', { 'aria-label': 'Skill area' }, catalog.skills.map((s) => h('option', { value: s }, s)));
    return h('form', { class: 'card form', onSubmit: (e) => { e.preventDefault(); run(() => api.post('/api/slots', { starts_at: localToIso(when.value), skill_area: area.value }), 'Session offered.')(); } },
      h('h3', null, 'Offer a session'),
      h('p', { class: 'mute' }, `Sessions are ${slotMinutes} minutes. Mentors commit at least 1 hour a week.`),
      h('div', { class: 'two' }, h('label', { class: 'field' }, h('span', null, 'Starts'), when), h('label', { class: 'field' }, h('span', null, 'Skill area'), area)),
      h('button', { class: 'btn' }, 'Offer session'));
  })();

  const sessionRow = (s) => {
    const other = s.as_mentor ? (s.mentee_name ? `with ${s.mentee_name}` : 'not booked yet') : `with ${s.mentor_name}`;
    const started = Date.parse(s.starts_at) <= Date.now();
    const controls = [];
    if (s.status !== 'done') controls.push(h('button', { class: 'btn small ghost', onClick: run(() => api.post(`/api/slots/${s.id}/cancel`), s.as_mentor ? 'Session removed.' : 'Booking cancelled.') }, s.as_mentor ? 'Remove' : 'Cancel booking'));
    if (s.as_mentor && s.status === 'booked' && started) controls.unshift(h('button', { class: 'btn small', onClick: run(() => api.post(`/api/slots/${s.id}/complete`), 'Marked complete.') }, 'Mark complete'));
    if (!s.as_mentor && s.status === 'done' && !s.rating) controls.push(stars(0, (n) => run(() => api.post(`/api/slots/${s.id}/feedback`, { rating: n }), 'Thanks for the feedback.')()));
    if (s.rating) controls.push(stars(s.rating));
    return h('div', { class: 'issue' }, h('div', null, h('b', null, `${s.skill_area} · ${fmtDateTime(s.starts_at)}`), h('div', { class: 'mono mute' }, `${other} · ${s.status}`)), h('div', { class: 'row' }, controls));
  };

  root.append(
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Book a mentor'), h('p', null, `Pick a ${slotMinutes}-minute session by skill. No cold messages, no waiting on a Discord reply.`))),
    h('div', { class: 'split' },
      h('div', { class: 'stack' },
        list.length
          ? list.map((m) => h('article', { class: 'card' },
              h('div', { class: 'row between' }, h('h3', null, m.name), m.tag ? h('span', { class: 'badge tag' }, m.tag) : null),
              h('p', { class: 'mono mute' }, `@${m.github_username} · ${m.mergedPrs} merged PRs · ${m.average ? `${m.average} / 5 from ${m.votes} ratings` : 'no ratings yet'} · ${m.sessions} sessions`),
              m.topSkills.length ? chips(m.topSkills) : null,
              h('hr', { class: 'hr' }),
              m.slots.length
                ? h('div', { class: 'row' }, m.slots.map((s) => h('button', { class: 'btn small alt', disabled: me?.id === m.id, title: `Book ${s.skill_area}`, onClick: me ? run(() => api.post(`/api/slots/${s.id}/book`), 'Booked. It shows under My sessions.') : () => (location.hash = '/auth?mode=login&next=%2Fmentors') }, `${s.skill_area} · ${fmtDateTime(s.starts_at)}`)))
                : h('p', { class: 'mute' }, 'No open sessions right now.')))
          : empty('No mentors yet', 'Mentor accounts and contributors with three merged pull requests appear here.', null)),
      h('aside', { class: 'stack sticky' },
        offer,
        me ? h('section', { class: 'card' }, h('h3', null, 'My sessions'), mine.sessions.length ? mine.sessions.map(sessionRow) : h('p', { class: 'mute' }, 'Nothing booked or offered yet.')) : h('div', { class: 'card' }, h('p', null, 'Sign in to book sessions.'), h('a', { class: 'btn', href: '#/auth?mode=login&next=%2Fmentors', style: { 'margin-top': '8px' } }, 'Sign in')),
        me && !canOffer ? h('div', { class: 'note' }, 'Earn the Meridian Mentor tag with 3 merged pull requests to offer sessions yourself.') : null)));
  return root;
}
