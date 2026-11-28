import { h, toast, ago, fmtDateTime, localToIso } from '../dom.js';
import { api } from '../api.js';
import { session } from '../state.js';
import { vitalityBadge, stackChips, empty, bars, heatmap, healthFacts, copyText, effortName } from '../ui.js';

const TYPE_COPY = { code: 'Code', docs: 'Documentation', design: 'Design', testing: 'Testing' };
const CHANNELS = [['discord', 'Discord invite link'], ['matrix', 'Matrix room link'], ['slack', 'Slack invite link'], ['forum', 'Forum link'], ['email', 'Contact email']];

export async function setup({ navigate }) {
  const catalog = await api.get('/api/catalog');
  const f = { name: '', repo_url: '', description: '', hours_per_week: 4, stack: new Set(), domains: new Set(), types: new Set(['code']), channels: {}, custom: '' };
  const root = h('div', { class: 'wizard', 'data-title': 'Register a project' });
  let error = '';
  let busy = false;
  const toggle = (set, v) => (set.has(v) ? set.delete(v) : set.add(v));

  async function submit(e) {
    e.preventDefault();
    busy = true; error = ''; draw();
    try {
      const r = await api.post('/api/projects', { ...f, stack: [...f.stack], domains: [...f.domains], types: [...f.types] });
      toast('Project registered. Connect the webhook next.');
      navigate(`/manage/${r.id}`);
    } catch (err) {
      error = err.message; busy = false; draw();
    }
  }

  function draw() {
    const chipGroup = (legend, set, options, label = (x) => x) =>
      h('fieldset', { class: 'field' }, h('legend', null, legend), h('div', { class: 'chips' }, options.map((o) => h('button', { type: 'button', class: 'chip', 'aria-pressed': set.has(o), onClick: () => { toggle(set, o); draw(); } }, label(o)))));
    root.replaceChildren(h('form', { class: 'card form', onSubmit: submit },
      h('div', null, h('h1', { style: { 'font-size': '2.8rem' } }, 'Register a project'), h('p', { class: 'mute' }, 'Contributors see this page when they find you. You get a webhook to connect on the next screen.')),
      error ? h('div', { class: 'err', role: 'alert' }, error) : null,
      h('div', { class: 'two' },
        h('label', { class: 'field' }, h('span', null, 'Project name'), h('input', { required: true, value: f.name, onInput: (e) => (f.name = e.target.value) })),
        h('label', { class: 'field' }, h('span', null, 'GitHub repository'), h('input', { type: 'url', required: true, placeholder: 'https://github.com/owner/repo', value: f.repo_url, onInput: (e) => (f.repo_url = e.target.value) }))),
      h('label', { class: 'field' }, h('span', null, 'What does it do, and who is it for?'), h('textarea', { required: true, minlength: 10, maxlength: 1000, value: f.description, onInput: (e) => (f.description = e.target.value) })),
      h('fieldset', { class: 'field' }, h('legend', null, 'Tech stack'),
        h('div', { class: 'chips' }, [...new Set([...catalog.skills, ...f.stack])].map((s) => h('button', { type: 'button', class: 'chip', 'aria-pressed': f.stack.has(s), onClick: () => { toggle(f.stack, s); draw(); } }, s))),
        h('div', { class: 'row' }, h('input', { placeholder: 'Something else', 'aria-label': 'Add another technology', style: { width: '220px' }, value: f.custom, onInput: (e) => (f.custom = e.target.value), onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); if (f.custom.trim()) { f.stack.add(f.custom.trim()); f.custom = ''; draw(); } } } }),
          h('button', { type: 'button', class: 'btn small alt', onClick: () => { if (f.custom.trim()) { f.stack.add(f.custom.trim()); f.custom = ''; draw(); } } }, 'Add'))),
      chipGroup('Domains', f.domains, catalog.domains),
      chipGroup('Help you want', f.types, catalog.types, (t) => TYPE_COPY[t]),
      h('label', { class: 'field' }, h('span', null, `Time a contributor needs: ${f.hours_per_week} h/week`), h('input', { type: 'range', min: 1, max: 40, value: f.hours_per_week, onInput: (e) => { f.hours_per_week = Number(e.target.value); e.target.previousSibling.textContent = `Time a contributor needs: ${f.hours_per_week} h/week`; } })),
      h('fieldset', { class: 'field' }, h('legend', null, 'Communication channels'), h('div', { class: 'two' }, CHANNELS.map(([k, label]) =>
        h('label', { class: 'field' }, h('small', null, label), h('input', { type: k === 'email' ? 'email' : 'url', value: f.channels[k] ?? '', onInput: (e) => (f.channels[k] = e.target.value) }))))),
      h('div', { class: 'row' }, h('button', { class: 'btn', disabled: busy }, busy ? 'Registering' : 'Register project'), h('a', { class: 'btn alt', href: '#/manage' }, 'Cancel'))));
  }
  draw();
  return root;
}

export async function manage() {
  const me = session.me.user;
  const { projects } = await api.get('/api/projects');
  const mine = projects.filter((p) => p.owner.github_username === me.github_username);
  return h('div', { 'data-title': 'Maintain' },
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Your projects'), h('p', null, 'Connect a webhook, watch contributor activity, post missions and host office hours.')), h('a', { class: 'btn', href: '#/setup' }, 'Register a project')),
    mine.length
      ? h('div', { class: 'grid cols-2' }, mine.map((p) => h('a', { class: 'card-link', href: `#/manage/${p.id}` }, h('article', { class: 'card proj' }, h('div', { class: 'row between' }, h('h3', null, p.name), vitalityBadge(p.health.vitality)), h('p', { class: 'desc' }, p.description), stackChips(p.stack), h('div', { class: 'facts' }, h('span', null, `${p.memberCount} in workspace`), h('span', null, `${p.openIssues} open issues`))))))
      : empty('No projects yet', 'Register your first repository to start receiving contributors.', h('a', { class: 'btn', href: '#/setup' }, 'Register a project')));
}

export async function dashboard({ params, rerender }) {
  const id = params.id;
  const [d, { missions }, oh] = await Promise.all([api.get(`/api/projects/${id}/dashboard`), api.get(`/api/missions?project=${id}`), api.get(`/api/projects/${id}/office-hours`)]);
  const p = d.project;
  const root = h('div', { 'data-title': `${p.name} dashboard` });
  const run = (fn, ok) => async () => { try { const r = await fn(); if (ok) toast(typeof ok === 'function' ? ok(r) : ok); await rerender(); } catch (e) { toast(e.message, 'bad'); } };
  let reveal = false;

  const hook = h('section', { class: 'card stack' });
  function drawHook() {
    const w = d.webhook;
    hook.replaceChildren(
      h('div', { class: 'row between' }, h('h3', null, 'Webhook'), h('span', { class: `badge ${w.deliveries ? 'Active' : 'Unknown'}` }, w.deliveries ? `${w.deliveries} deliveries` : 'Waiting for first event')),
      h('p', { class: 'mute' }, w.lastDeliveryAt ? `Last event ${ago(w.lastDeliveryAt)}.` : 'Nothing received yet. In GitHub, open Settings, then Webhooks, then Add webhook, and use these values.'),
      h('label', { class: 'field' }, h('span', null, 'Payload URL'), h('div', { class: 'row' }, h('input', { readonly: true, value: w.url, style: { flex: 1 } }), h('button', { class: 'btn small alt', onClick: async () => toast((await copyText(w.url)) ? 'URL copied.' : 'Select the URL and copy it.') }, 'Copy'))),
      h('label', { class: 'field' }, h('span', null, 'Secret'), h('div', { class: 'row' }, h('input', { readonly: true, type: reveal ? 'text' : 'password', value: w.secret, style: { flex: 1 } }),
        h('button', { class: 'btn small alt', onClick: () => { reveal = !reveal; drawHook(); } }, reveal ? 'Hide' : 'Show'),
        h('button', { class: 'btn small alt', onClick: async () => toast((await copyText(w.secret)) ? 'Secret copied.' : 'Show the secret and copy it.') }, 'Copy'),
        h('button', { class: 'btn small ghost', onClick: () => { if (confirm('Rotate the secret? You must update it in GitHub or deliveries will be rejected.')) run(() => api.post(`/api/projects/${id}/webhook-secret`), 'New secret created. Update it in GitHub.')(); } }, 'Rotate'))),
      h('p', { class: 'mono' }, 'Content type: application/json · Events: ' + w.events.join(', ')),
      h('div', null, h('button', { class: 'btn small alt', onClick: run(() => api.post(`/api/projects/${id}/sync-issues`), (r) => `Synced ${r.synced} open issues from GitHub.`) }, 'Sync open issues from GitHub')));
  }
  drawHook();

  const missionForm = (() => {
    const f = { title: '', description: '', effort: 'M', skills: '' };
    return h('form', { class: 'form', onSubmit: (e) => { e.preventDefault(); run(() => api.post(`/api/projects/${id}/missions`, { title: f.title, description: f.description, effort: f.effort, skills: f.skills.split(',').map((s) => s.trim()).filter(Boolean) }), 'Mission posted.')(); } },
      h('label', { class: 'field' }, h('span', null, 'Title'), h('input', { required: true, minlength: 4, onInput: (e) => (f.title = e.target.value) })),
      h('label', { class: 'field' }, h('span', null, 'What done looks like'), h('textarea', { required: true, minlength: 10, onInput: (e) => (f.description = e.target.value) })),
      h('div', { class: 'two' },
        h('label', { class: 'field' }, h('span', null, 'Effort'), h('select', { onChange: (e) => (f.effort = e.target.value) }, ['S', 'M', 'L'].map((x) => h('option', { value: x, selected: x === 'M' }, `${effortName[x]} (${{ S: 30, M: 60, L: 120 }[x]} points)`)))),
        h('label', { class: 'field' }, h('span', null, 'Skills'), h('input', { placeholder: 'Rust, Docs', onInput: (e) => (f.skills = e.target.value) }))),
      h('button', { class: 'btn' }, 'Post mission'));
  })();

  const ohForm = (() => {
    const f = { starts_at: '', topic: '', link: '', duration: 30 };
    return h('form', { class: 'form', onSubmit: (e) => { e.preventDefault(); run(() => api.post(`/api/projects/${id}/office-hours`, { starts_at: localToIso(f.starts_at), topic: f.topic, link: f.link, duration_min: f.duration }), 'Office hours added.')(); } },
      h('div', { class: 'two narrow' }, h('label', { class: 'field' }, h('span', null, 'Starts'), h('input', { type: 'datetime-local', required: true, onInput: (e) => (f.starts_at = e.target.value) })), h('label', { class: 'field' }, h('span', null, 'Minutes'), h('select', { onChange: (e) => (f.duration = Number(e.target.value)) }, [15, 30, 45, 60, 90].map((m) => h('option', { value: m, selected: m === 30 }, m))))),
      h('label', { class: 'field' }, h('span', null, 'Topic'), h('input', { required: true, onInput: (e) => (f.topic = e.target.value) })),
      h('label', { class: 'field' }, h('span', null, 'Meeting link'), h('input', { type: 'url', required: true, placeholder: 'https://meet.google.com/…', onInput: (e) => (f.link = e.target.value) })),
      h('button', { class: 'btn alt' }, 'Add office hours'));
  })();

  const KIND = { commit: 'Commit', pr_opened: 'PR opened', pr_merged: 'PR merged', pr_closed: 'PR closed', pr_review: 'Review' };

  root.append(
    h('div', { class: 'page-head' },
      h('div', null, h('div', { class: 'row' }, vitalityBadge(d.health.vitality)), h('h1', { style: { 'margin-top': '10px' } }, p.name), h('p', null, 'Maintainer dashboard. Contributors see the public project page.')),
      h('div', { class: 'row' }, h('a', { class: 'btn', href: `#/room/${id}` }, 'Join the collaborative room'), h('a', { class: 'btn alt', href: `#/projects/${id}` }, 'Public page'),
        h('button', { class: 'btn alt', onClick: run(() => api.patch(`/api/projects/${id}`, { archived: !p.archived }), p.archived ? 'Project reopened.' : 'Project archived.') }, p.archived ? 'Reopen project' : 'Archive project'))),
    h('div', { class: 'split' },
      h('div', { class: 'stack' },
        hook,
        h('section', { class: 'card' }, h('h3', null, 'Contributors'),
          d.contributors.length || d.members.length
            ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Who'), h('th', { class: 'num' }, 'Merged PRs'), h('th', { class: 'num' }, 'Points'))),
                h('tbody', null,
                  d.contributors.map((c) => h('tr', null, h('td', null, c.name ? h('a', { href: `#/u/${c.github_username}` }, c.name) : null, h('span', { class: 'mono mute' }, c.name ? ` @${c.github_username}` : `@${c.github_username} (not on Meridian)`)), h('td', { class: 'num' }, c.merged_prs), h('td', { class: 'num' }, c.points))),
                  d.members.filter((m) => !d.contributors.some((c) => c.github_username === m.github_username.toLowerCase())).map((m) => h('tr', null, h('td', null, h('a', { href: `#/u/${m.github_username}` }, m.name), h('span', { class: 'mono mute' }, ` @${m.github_username} · joined ${ago(m.joined_at)}`)), h('td', { class: 'num' }, 0), h('td', { class: 'num' }, 0)))))
            : h('p', { class: 'mute' }, 'No one has joined or contributed yet. Share your project page.')),
        h('section', { class: 'card' }, h('h3', null, 'Recent activity'),
          d.events.length ? d.events.map((e) => h('div', { class: 'issue' }, h('div', null, h('b', null, KIND[e.kind] ?? e.kind), ` ${e.title}`, h('div', { class: 'mono mute' }, `${e.actor || 'someone'} · ${ago(e.occurred_at)}`)))) : h('p', { class: 'mute' }, 'Events from your webhook appear here.')),
        h('section', { class: 'card' }, h('h3', null, 'Missions'),
          missions.filter((m) => m.status !== 'cancelled').map((m) => h('div', { class: 'issue' }, h('div', null, h('b', null, m.title), h('div', { class: 'mono mute' }, `${effortName[m.effort]} · ${m.points} pts · ${m.status}${m.claimed_by ? ` · @${m.claimed_by.github_username}` : ''}`)), h('div', { class: 'row' },
            m.status === 'submitted' ? h('a', { class: 'btn small alt', href: m.pr_url, target: '_blank', rel: 'noopener noreferrer' }, 'View work') : null,
            m.status === 'submitted' ? h('button', { class: 'btn small', onClick: run(() => api.post(`/api/missions/${m.id}/approve`), `Approved. ${m.points} points awarded.`) }, 'Approve') : null,
            m.status !== 'done' ? h('button', { class: 'btn small ghost', onClick: run(() => api.post(`/api/missions/${m.id}/cancel`), 'Mission cancelled.') }, 'Cancel') : null))),
          h('hr', { class: 'hr' }), h('h3', null, 'Post a mission'), missionForm)),
      h('aside', { class: 'stack sticky' },
        h('section', { class: 'card' }, h('h3', null, 'Health'), healthFacts(d.health), h('hr', { class: 'hr' }), h('div', { class: 'label' }, 'Commits per week'), bars(d.health.commitsPerWeek), h('hr', { class: 'hr' }), h('div', { class: 'label', style: { 'margin-bottom': '6px' } }, 'Activity, 26 weeks'), heatmap(d.health.heatmap)),
        h('section', { class: 'card' }, h('h3', null, 'Office hours'), oh.officeHours.map((o) => h('div', { class: 'issue' }, h('div', null, h('b', null, o.topic), h('div', { class: 'mono mute' }, `${fmtDateTime(o.starts_at)} · ${o.duration_min} min`)))), h('hr', { class: 'hr' }), ohForm))));
  return root;
}
