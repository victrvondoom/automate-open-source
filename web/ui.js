import { h, ago } from './dom.js';

export const vitalityBadge = (v) => h('span', { class: `badge ${v}`, title: VITALITY_HELP[v] }, v);

const VITALITY_HELP = {
  Active: 'Recent commits and quick reviews',
  Slow: 'Commits within 60 days, or reviews are slow',
  'Needs Help': 'No commits for 60+ days. Maintainers likely want contributors.',
  Archived: 'Closed to new contributors',
  Unknown: 'No activity received yet',
};

export const chips = (list, cls = '') => h('div', { class: 'chips' }, list.map((x) => h('span', { class: `chip ${cls}` }, x)));

export const stackChips = (stack, { have = [], gap = [] } = {}) =>
  h('div', { class: 'chips' }, stack.map((s) => h('span', { class: `chip ${gap.includes(s) ? 'gap' : have.some((x) => x.name === s) ? 'have' : ''}`, title: gap.includes(s) ? 'Not in your skills yet' : '' }, s)));

export function empty(title, text, action) {
  return h('div', { class: 'empty' }, h('h3', null, title), h('p', null, text), action ?? null);
}

export function errorPanel(err, retry) {
  return h('div', { class: 'empty' }, h('h3', null, err.status === 404 ? 'We could not find that' : 'That did not load'), h('p', null, err.message), retry ? h('button', { class: 'btn', onClick: retry }, 'Try again') : h('a', { class: 'btn', href: '#/' }, 'Back home'));
}

export const scoreRing = (score) => h('div', { class: 'score', style: { '--p': score }, role: 'img', 'aria-label': `${score} percent match` }, h('span', null, score));

export function bars(values) {
  const max = Math.max(1, ...values);
  return h('div', { class: 'bars', role: 'img', 'aria-label': `Commits per week, last 12 weeks: ${values.join(', ')}` }, values.map((v) => h('i', { style: { height: `${Math.max(4, (v / max) * 100)}%` }, title: `${v} commits` })));
}

/** 26-week activity grid. Day keys are UTC dates, matching the server. */
export function heatmap(counts) {
  const today = new Date();
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  let start = end - 181 * 864e5;
  start -= new Date(start).getUTCDay() * 864e5;
  const cells = [];
  for (let t = start; t <= end; t += 864e5) {
    const key = new Date(t).toISOString().slice(0, 10);
    const n = counts[key] ?? 0;
    const level = n === 0 ? 0 : n < 2 ? 1 : n < 4 ? 2 : n < 7 ? 3 : 4;
    cells.push(h('i', { 'data-l': level, title: `${key}: ${n} ${n === 1 ? 'event' : 'events'}` }));
  }
  return h('div', { class: 'heat', role: 'img', 'aria-label': 'Activity over the last 26 weeks' }, cells);
}

export function healthFacts(health) {
  return h(
    'dl',
    { class: 'kv' },
    h('dt', null, 'Last commit'), h('dd', null, health.lastCommitAt ? ago(health.lastCommitAt) : 'None yet'),
    h('dt', null, 'First review takes'), h('dd', null, health.medianReviewHours == null ? 'No PRs yet' : health.medianReviewHours < 48 ? `${health.medianReviewHours} h (median)` : `${Math.round(health.medianReviewHours / 24)} days (median)`),
    h('dt', null, 'Maintainer rating'), h('dd', null, health.responsiveness ? `${health.responsiveness.average} / 5 (${health.responsiveness.votes})` : 'Not rated yet'),
    h('dt', null, 'Active people, 90 days'), h('dd', null, String(health.contributors90d))
  );
}

export function projectCard(p) {
  return h(
    'a', { class: 'card-link', href: `#/projects/${p.id}` },
    h('article', { class: 'card proj' },
      h('div', { class: 'row between' }, vitalityBadge(p.health.vitality), p.match ? h('span', { class: 'mono' }, `${p.match.score}% match`) : null),
      h('h3', null, p.name),
      h('p', { class: 'desc' }, p.description),
      stackChips(p.stack, { gap: p.match?.gap ?? [] }),
      h('div', { class: 'facts' },
        h('span', null, `${p.openIssues} open ${p.openIssues === 1 ? 'issue' : 'issues'}`),
        p.friendlyIssues ? h('span', null, `${p.friendlyIssues} beginner-friendly`) : null,
        h('span', null, p.health.lastCommitDays == null ? 'no commits seen' : `last commit ${p.health.lastCommitDays}d ago`),
        h('span', null, `by ${p.owner.name}`))
    )
  );
}

export const effortName = { S: 'Small', M: 'Medium', L: 'Large' };

export function stars(value, onPick) {
  return h('span', { class: 'stars', role: onPick ? 'group' : 'img', 'aria-label': onPick ? 'Rate from 1 to 5' : `${value} out of 5` },
    [1, 2, 3, 4, 5].map((n) => h(onPick ? 'button' : 'span', { class: n <= Math.round(value ?? 0) ? 'on' : '', type: onPick ? 'button' : null, 'aria-label': onPick ? `${n} out of 5` : null, onClick: onPick ? () => onPick(n) : null }, '★')));
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function loading() {
  return h('div', { class: 'stack', 'aria-busy': 'true', 'aria-label': 'Loading' }, h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }));
}
