import { h, toast, ago, fmtDateTime } from '../dom.js';
import { api } from '../api.js';
import { session } from '../state.js';
import { projectCard, stackChips, vitalityBadge, scoreRing, empty, bars, heatmap, healthFacts, stars, effortName } from '../ui.js';

export async function matches() {
  const { onboarded, matches: list } = await api.get('/api/matches');
  const head = h('div', { class: 'page-head' },
    h('div', null, h('h1', null, 'Your five this week'), h('p', null, 'Ranked by skill fit, interests, time, open beginner issues and project health. Each card shows the reasons.')),
    h('a', { class: 'btn alt', href: '#/projects' }, 'See all projects'));
  if (!onboarded) {
    return h('div', { 'data-title': 'For you' }, head, empty('Tell us what you know first', 'A two-minute profile lets us rank projects for you.', h('a', { class: 'btn', href: '#/onboarding' }, 'Set up my profile')));
  }
  if (!list.length) {
    return h('div', { 'data-title': 'For you' }, head, empty('No matches yet', 'No registered project fits your profile right now. Browse everything, or widen your interests.', h('div', { class: 'row', style: { 'justify-content': 'center' } }, h('a', { class: 'btn', href: '#/projects' }, 'Browse all projects'), h('a', { class: 'btn alt', href: '#/onboarding' }, 'Edit my profile'))));
  }
  return h('div', { 'data-title': 'For you' }, head,
    h('div', { class: 'stack' }, list.map((p) =>
      h('article', { class: 'card match' },
        scoreRing(p.match.score),
        h('div', { class: 'stack' },
          h('div', { class: 'row between' }, h('h3', null, p.name), vitalityBadge(p.health.vitality)),
          h('p', null, p.description),
          stackChips(p.stack, { gap: p.match.gap }),
          h('ul', null, p.match.reasons.map((r) => h('li', null, r))),
          h('div', null, h('a', { class: 'btn small', href: `#/projects/${p.id}` }, 'View project')))))),
    h('p', { class: 'mute', style: { 'margin-top': '18px' } }, 'Matching is a transparent scoring formula, not a language model: skills 45%, domains 20%, kind of work 10%, time 10%, beginner issues 10%, project health 5%.'));
}

export async function projects({ query, navigate }) {
  const root = h('div', { 'data-title': 'Projects' });
  const f = { q: query.q ?? '', stack: query.stack ?? '', vitality: query.vitality ?? '', sort: query.sort ?? (session.me.profile?.onboarded ? 'match' : '') };
  const catalog = await api.get('/api/catalog');
  const results = h('div', { class: 'grid cols-3', 'aria-live': 'polite' });
  let timer;

  async function load() {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    const { projects: list } = await api.get('/api/projects' + (qs ? `?${qs}` : ''));
    results.replaceChildren(...(list.length
      ? list.map(projectCard)
      : [h('div', { style: { 'grid-column': '1 / -1' } }, empty('No projects match', f.q || f.stack || f.vitality ? 'Try removing a filter.' : 'No one has registered a project yet.', session.me.user?.role === 'mentor' ? h('a', { class: 'btn', href: '#/setup' }, 'Register the first project') : null))]));
  }
  const sel = (key, label, options) =>
    h('label', { class: 'field' }, h('span', null, label), h('select', { onChange: (e) => { f[key] = e.target.value; load(); } }, options.map(([v, t]) => h('option', { value: v, selected: f[key] === v }, t))));

  root.append(
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'All projects'), h('p', null, 'Check the health badge before you invest time. Beginner-friendly issues are counted for you.')), session.me.user?.role === 'mentor' ? h('a', { class: 'btn', href: '#/setup' }, 'Register a project') : null),
    h('div', { class: 'filters' },
      h('label', { class: 'field' }, h('span', null, 'Search'), h('input', { type: 'search', value: f.q, placeholder: 'Name or description', onInput: (e) => { f.q = e.target.value; clearTimeout(timer); timer = setTimeout(load, 250); } })),
      sel('stack', 'Technology', [['', 'Any'], ...catalog.skills.map((s) => [s, s])]),
      sel('vitality', 'Health', [['', 'Any'], ...['Active', 'Slow', 'Needs Help', 'Unknown', 'Archived'].map((v) => [v, v])]),
      sel('sort', 'Order', [['', 'Newest'], ['match', 'Best match for me']])),
    results);
  await load();
  return root;
}

export async function projectPage({ params, rerender }) {
  const p = await api.get(`/api/projects/${params.id}`);
  const me = session.me.user;
  const root = h('div', { 'data-title': p.name });
  const officeHours = (await api.get(`/api/projects/${p.id}/office-hours`)).officeHours;
  const missions = (await api.get(`/api/missions?project=${p.id}&status=open`)).missions;

  async function act(fn, ok) {
    try { await fn(); if (ok) toast(ok); await rerender(); } catch (e) { toast(e.message, 'bad'); }
  }

  const join = p.viewer.isOwner
    ? h('div', { class: 'stack' }, h('p', null, 'You maintain this project.'), h('a', { class: 'btn', href: `#/manage/${p.id}` }, 'Open dashboard'), h('a', { class: 'btn alt', href: `#/room/${p.id}` }, 'Join the collaborative room'))
    : p.viewer.isMember
      ? h('div', { class: 'stack' }, h('p', null, 'You are in this workspace.'), h('a', { class: 'btn', href: `#/room/${p.id}` }, 'Join the collaborative room'), h('button', { class: 'btn alt small', onClick: () => act(() => api.del(`/api/projects/${p.id}/join`), 'You left the workspace.') }, 'Leave workspace'))
      : h('div', { class: 'stack' },
          h('p', null, 'Joining gives you the project room: one thread per issue, office hours and a direct line to the maintainer.'),
          me ? h('button', { class: 'btn', disabled: p.archived, onClick: () => act(() => api.post(`/api/projects/${p.id}/join`), 'Welcome to the workspace.') }, 'Join workspace') : h('a', { class: 'btn', href: `#/auth?mode=register&next=${encodeURIComponent('/projects/' + p.id)}` }, 'Create an account to join'));

  const skills = p.skills
    ? h('section', { class: 'card' },
        h('h3', null, 'Before you start'),
        p.skills.needsProfile
          ? h('p', null, 'Set up your profile to see which of these skills you already have. ', h('a', { href: '#/onboarding' }, 'Set up profile'))
          : p.skills.gap.length
            ? h('p', null, `You are ${p.skills.gap.length} ${p.skills.gap.length === 1 ? 'skill' : 'skills'} away from the full stack. About ${p.skills.path.hours} hours of reading gets you ready.`)
            : h('p', null, 'You already cover this project\'s whole stack.'),
        p.skills.path.items.length ? h('div', { class: 'stack', style: { 'margin-top': '10px' } }, p.skills.path.items.map((it) =>
          h('div', null, h('b', null, it.skill), it.resources.length
            ? it.resources.map((r) => h('div', null, h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, r.title), h('span', { class: 'mute' }, ` · about ${r.hours} h`)))
            : h('div', { class: 'mute' }, 'No curated resource yet. Ask in the room.')))) : null)
    : null;

  const issues = h('section', { class: 'card' },
    h('div', { class: 'row between' }, h('h3', null, 'Open issues'), p.issues.length ? h('span', { class: 'mono' }, `${p.issues.length} shown`) : null),
    p.issues.length
      ? p.issues.map((i) => h('div', { class: 'issue' },
          h('div', null, h('a', { href: i.url, target: '_blank', rel: 'noopener noreferrer' }, `#${i.number} ${i.title}`), i.labels.length ? h('div', { class: 'chips', style: { 'margin-top': '4px' } }, i.labels.map((l) => h('span', { class: 'chip' }, l))) : null),
          p.viewer.isMember || p.viewer.isOwner
            ? h('button', { class: 'btn small alt', onClick: async () => { try { const t = await api.post(`/api/projects/${p.id}/threads`, { issue_number: i.number }); location.hash = `/room/${p.id}?thread=${t.id}`; } catch (e) { toast(e.message, 'bad'); } } }, 'Discuss')
            : null))
      : h('p', { class: 'mute' }, 'No open issues recorded yet. The maintainer\'s webhook or an issue sync fills this in.'));

  const missionList = h('section', { class: 'card' },
    h('div', { class: 'row between' }, h('h3', null, 'Missions'), h('a', { href: '#/missions' }, 'All missions')),
    missions.length ? missions.map((m) => h('div', { class: 'issue' }, h('div', null, h('b', null, m.title), h('div', { class: 'mono mute' }, `${effortName[m.effort]} · ${m.points} points`)), h('a', { class: 'btn small alt', href: '#/missions' }, 'Open'))) : h('p', { class: 'mute' }, 'No open missions right now.'));

  const channels = Object.entries(p.channels);
  const side = h('aside', { class: 'stack sticky' },
    h('section', { class: 'card' }, join),
    h('section', { class: 'card' },
      h('div', { class: 'row between' }, h('h3', null, 'Project health'), vitalityBadge(p.health.vitality)),
      healthFacts(p.health), h('hr', { class: 'hr' }), h('div', { class: 'label' }, 'Commits per week'), bars(p.health.commitsPerWeek), h('hr', { class: 'hr' }), h('div', { class: 'label', style: { 'margin-bottom': '6px' } }, 'Activity, 26 weeks'), heatmap(p.heatmap),
      p.viewer.isMember ? h('div', { style: { 'margin-top': '12px' } }, h('div', { class: 'label' }, 'Rate the maintainers\' responsiveness'), stars(p.health.responsiveness?.average, (n) => act(() => api.put(`/api/projects/${p.id}/rating`, { score: n }), 'Thanks. Your rating was saved.'))) : null),
    h('section', { class: 'card' },
      h('h3', null, 'Mentor'),
      h('p', null, h('b', null, p.owner.name), h('span', { class: 'mute' }, ` @${p.owner.github_username}`)),
      h('p', { class: 'mono mute' }, p.owner.average ? `${p.owner.average} / 5 from ${p.owner.votes} ratings · ${p.owner.sessions} sessions` : 'No session ratings yet'),
      h('a', { class: 'btn small alt', href: '#/mentors', style: { 'margin-top': '8px' } }, p.owner.openSlots ? `${p.owner.openSlots} open sessions` : 'See mentors')),
    officeHours.length ? h('section', { class: 'card' }, h('h3', null, 'Office hours'), officeHours.map((o) => h('div', { class: 'issue' }, h('div', null, h('b', null, o.topic), h('div', { class: 'mono mute' }, `${fmtDateTime(o.starts_at)} · ${o.duration_min} min`)), o.link ? h('a', { class: 'btn small', href: o.link, target: '_blank', rel: 'noopener noreferrer' }, 'Open link') : h('span', { class: 'mono mute' }, 'Join to see link')))) : null,
    channels.length ? h('section', { class: 'card' }, h('h3', null, 'Where the community talks'), h('div', { class: 'stack' }, channels.map(([k, v]) => h('div', null, h('span', { class: 'label' }, k), h('div', null, k === 'email' ? v : h('a', { href: v, target: '_blank', rel: 'noopener noreferrer' }, v)))))) : null);

  root.append(
    h('div', { class: 'page-head' },
      h('div', null, h('div', { class: 'row' }, vitalityBadge(p.health.vitality), p.match ? h('span', { class: 'mono' }, `${p.match.score}% match for you`) : null), h('h1', { style: { 'margin-top': '10px' } }, p.name), h('p', null, p.description)),
      h('a', { class: 'btn alt', href: p.repo_url, target: '_blank', rel: 'noopener noreferrer' }, 'View repository')),
    h('div', { class: 'split' },
      h('div', { class: 'stack' },
        h('section', { class: 'card' }, h('h3', null, 'Stack and needs'), stackChips(p.stack, { have: p.skills?.have ?? [], gap: p.skills?.gap ?? [] }), h('p', { class: 'mono mute', style: { 'margin-top': '10px' } }, `About ${p.hours_per_week} h/week · ${p.types.join(', ') || 'any kind of help'} · ${p.domains.join(', ') || 'general'}`), p.match ? h('ul', null, p.match.reasons.map((r) => h('li', null, r))) : null),
        skills, issues, missionList),
      side));
  return root;
}
