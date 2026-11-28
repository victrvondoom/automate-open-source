import { h, toast, fmtDate } from '../dom.js';
import { api } from '../api.js';
import { session } from '../state.js';
import { empty, copyText } from '../ui.js';

const KIND = { pr_merged: 'Merged PR', review: 'Review', issue_resolved: 'Issue', mission: 'Mission' };

function board(rows, { compact = false } = {}) {
  return h('table', { class: 'table' },
    h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Contributor'), h('th', { class: 'num' }, 'Merged'), h('th', { class: 'num' }, 'Points'))),
    h('tbody', null, (compact ? rows.slice(0, 10) : rows).map((r) =>
      h('tr', { class: r.isMe ? 'me' : '' }, h('td', null, h('span', { class: 'rank' }, r.rank)), h('td', null, h('a', { href: `#/u/${r.github_username}` }, r.name), h('span', { class: 'mono mute' }, ` @${r.github_username}`)), h('td', { class: 'num' }, r.merged_prs), h('td', { class: 'num' }, r.points)))));
}

export async function leaderboard() {
  const { leaderboard: rows } = await api.get('/api/leaderboard');
  return h('div', { 'data-title': 'Leaderboard' },
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Leaderboard'), h('p', null, 'Ranked by points from merged pull requests, reviews, resolved issues and approved missions.'))),
    rows.length ? board(rows) : empty('No points yet', 'Points appear once a project\'s webhook reports a merged pull request or a mission is approved.', h('a', { class: 'btn', href: '#/projects' }, 'Find something to ship')));
}

export const me = ({ navigate }) => profile({ params: { username: session.me.user.github_username }, own: true, navigate });

export async function profile({ params, own }) {
  const [data, lb] = await Promise.all([api.get(`/api/profile/${encodeURIComponent(params.username)}`), api.get('/api/leaderboard')]);
  const isMe = own || session.me.user?.github_username.toLowerCase() === data.user.github_username.toLowerCase();
  const shareUrl = `${location.origin}/#/u/${data.user.github_username}`;
  const v = data.verification;

  return h('div', { 'data-title': data.user.name },
    h('div', { class: 'page-head' },
      h('div', null,
        h('div', { class: 'row' }, data.stats.badges.map((b) => h('span', { class: `badge ${b.id === 'meridian-mentor' ? 'tag' : ''}` }, b.label))),
        h('h1', { style: { 'margin-top': '10px' } }, data.user.name),
        h('p', { class: 'mono' }, `@${data.user.github_username} · ${data.user.role === 'mentor' ? 'Mentor' : 'Contributor'} · joined ${fmtDate(data.user.joined)}`)),
      h('div', { class: 'row' },
        h('button', { class: 'btn alt', onClick: async () => toast((await copyText(shareUrl)) ? 'Profile link copied.' : `Copy this link: ${shareUrl}`) }, 'Copy share link'),
        isMe ? h('a', { class: 'btn alt', href: '#/onboarding' }, 'Edit skills and goals') : null)),
    h('div', { class: 'split' },
      h('div', { class: 'stack' },
        h('div', { class: v.valid ? 'seal' : 'seal bad', role: 'status' },
          h('div', null, h('b', null, v.valid ? (v.length ? 'History verified' : 'Nothing to verify yet') : 'History does not verify'),
            h('div', { class: 'mono' }, v.valid ? (v.length ? `${v.length} entries, each hashed with the one before. Latest ${v.head.slice(0, 12)}` : 'Entries appear once work is merged.') : `Entry ${v.brokenAt} was altered after it was recorded.`))),
        h('section', { class: 'card' },
          h('h3', null, 'Contributions'),
          data.contributions.length
            ? h('div', { class: 'timeline' }, data.contributions.map((c) =>
                h('div', { class: 'tl' }, h('span', { class: 'mono kind' }, KIND[c.kind] ?? c.kind),
                  h('div', null, c.url ? h('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer' }, c.title) : h('span', null, c.title), h('div', { class: 'mono mute' }, h('a', { href: `#/projects/${c.project_id}` }, c.project_name), ` · ${fmtDate(c.occurred_at)} · `, h('span', { class: 'hash', title: c.hash }, c.hash.slice(0, 10)))),
                  h('span', { class: 'pts' }, `+${c.points}`))))
            : isMe ? empty('Your record starts with the first merge', 'Join a project, pick a mission and ship. Verified work shows up here by itself.', h('a', { class: 'btn', href: '#/matches' }, 'See my five')) : h('p', { class: 'mute' }, 'No contributions yet.'))),
      h('aside', { class: 'stack sticky' },
        h('section', { class: 'card' },
          h('div', { class: 'label' }, 'Points'), h('div', { class: 'pts-big', style: { 'font-size': '3.4rem' } }, String(data.stats.points)),
          h('p', { class: 'mono mute' }, `${data.stats.rank ? `Rank ${data.stats.rank}` : 'Unranked'} · ${data.stats.mergedPrs} merged · ${data.stats.reviews} reviews · ${data.stats.missions} missions`),
          !data.stats.mentorEligible && isMe ? h('p', { class: 'note', style: { 'margin-top': '10px' } }, `${3 - data.stats.mergedPrs} more merged ${3 - data.stats.mergedPrs === 1 ? 'PR' : 'PRs'} to earn the Meridian Mentor tag.`) : null),
        h('section', { class: 'card' }, h('h3', null, 'Skill graph'), h('p', { class: 'mono mute' }, 'From shipped work, not self-rating.'),
          data.skillGraph.length ? data.skillGraph.map((s) => h('div', { class: 'bar-row' }, h('span', null, s.name), h('div', { role: 'img', 'aria-label': `${s.name}: ${s.share}%` }, h('i', { style: { width: `${s.share}%` } })))) : h('p', { class: 'mute' }, 'Appears after your first merged contribution.')),
        h('section', { class: 'card' }, h('div', { class: 'row between' }, h('h3', null, 'Leaderboard'), h('a', { href: '#/leaderboard' }, 'Full table')), lb.leaderboard.length ? board(lb.leaderboard, { compact: true }) : h('p', { class: 'mute' }, 'No ranked contributors yet.')))));
}
