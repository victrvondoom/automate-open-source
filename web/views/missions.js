import { h, toast } from '../dom.js';
import { api } from '../api.js';
import { session } from '../state.js';
import { empty, effortName, chips } from '../ui.js';

const STATUS = { open: 'Open', claimed: 'In progress', submitted: 'Waiting for review', done: 'Completed' };

export default async function missions({ rerender, query, navigate }) {
  const me = session.me.user;
  const filter = query.status ?? 'open';
  const server = filter === 'all' || filter === 'mine' ? '' : `?status=${filter}`;
  const { missions: all } = await api.get(`/api/missions${server}`);
  const list = all.filter((m) => m.status !== 'cancelled' && (filter !== 'mine' || m.claimed_by?.id === me?.id));
  const root = h('div', { 'data-title': 'Missions' });

  const run = (fn, ok) => async () => {
    try { await fn(); toast(ok); await rerender(); } catch (e) { toast(e.message, 'bad'); }
  };

  const mine = (m) => m.claimed_by?.id === me?.id;

  function actions(m) {
    if (!me) return h('a', { class: 'btn small', href: `#/auth?mode=login&next=${encodeURIComponent('/missions')}` }, 'Sign in to claim');
    const out = [];
    if (m.status === 'open') out.push(h('button', { class: 'btn small', onClick: async () => { try { await api.post(`/api/missions/${m.id}/claim`); toast('Claimed. It is yours until you submit or release it.'); navigate('/missions?status=mine'); } catch (e) { toast(e.message, 'bad'); } } }, 'Claim'));
    if (mine(m) && m.status === 'claimed') {
      const input = h('input', { type: 'url', placeholder: 'https://github.com/owner/repo/pull/12', 'aria-label': 'Pull request link', required: true });
      out.push(h('form', { class: 'row', onSubmit: (e) => { e.preventDefault(); run(() => api.post(`/api/missions/${m.id}/submit`, { pr_url: input.value }), 'Submitted for review.')(); } }, input, h('button', { class: 'btn small' }, 'Submit work')));
      out.push(h('button', { class: 'btn small ghost', onClick: run(() => api.post(`/api/missions/${m.id}/release`), 'Released. Someone else can take it.') }, 'Release'));
    }
    if (m.status === 'submitted') {
      out.push(h('a', { href: m.pr_url, target: '_blank', rel: 'noopener noreferrer' }, 'View submitted work'));
      if (m.owner_id === me.id) {
        const note = h('input', { placeholder: 'What needs to change?', 'aria-label': 'Change request', maxlength: 500 });
        out.push(h('button', { class: 'btn small', onClick: run(() => api.post(`/api/missions/${m.id}/approve`), `Approved. ${m.points} points awarded.`) }, 'Approve and award points'));
        out.push(h('form', { class: 'row', onSubmit: (e) => { e.preventDefault(); run(() => api.post(`/api/missions/${m.id}/request-changes`, { note: note.value }), 'Sent back with your note.')(); } }, note, h('button', { class: 'btn small alt' }, 'Request changes')));
      }
    }
    return h('div', { class: 'stack' }, out);
  }

  root.append(
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, 'Missions'), h('p', null, 'Scoped tasks from maintainers. Finish one, get it approved, and the points go on your public profile. Points unlock the mentor tag, a place on the leaderboard and early access to busy projects.')),
      h('div', { class: 'chips' }, [['open', 'Open'], ...(me ? [['mine', 'Mine']] : []), ['claimed', 'In progress'], ['submitted', 'In review'], ['done', 'Completed'], ['all', 'All']].map(([v, t]) => h('a', { class: 'chip', href: `#/missions?status=${v}`, 'aria-current': filter === v ? 'true' : null, style: filter === v ? { background: 'var(--ink)', color: 'var(--paper)' } : {} }, t)))),
    list.length
      ? h('div', { class: 'grid cols-2' }, list.map((m) =>
          h('article', { class: 'card mission' },
            h('div', { class: 'row between' }, h('div', { class: 'row' }, h('span', { class: 'effort', title: effortName[m.effort] }, m.effort), h('span', { class: 'badge' }, STATUS[m.status])), h('div', { class: 'pts-big' }, `${m.points}`, h('span', { class: 'mono mute' }, ' pts'))),
            h('h3', null, m.title),
            h('p', null, m.description),
            m.skills.length ? chips(m.skills) : null,
            h('div', { class: 'mono mute' }, h('a', { href: `#/projects/${m.project_id}` }, m.project_name), m.claimed_by ? ` · @${m.claimed_by.github_username}` : ''),
            m.review_note && mine(m) ? h('div', { class: 'note' }, `Maintainer note: ${m.review_note}`) : null,
            actions(m))))
      : empty(filter === 'open' ? 'No open missions' : filter === 'mine' ? 'You have not claimed anything' : 'Nothing here', 'Maintainers post missions from their project dashboard.', me?.role === 'mentor' ? h('a', { class: 'btn', href: '#/manage' }, 'Post a mission') : h('a', { class: 'btn', href: '#/projects' }, 'Browse projects')),
    h('p', { class: 'mute', style: { 'margin-top': '20px' } }, 'Rewards are reputation points. Paid bounties are not part of this version.'));
  return root;
}
