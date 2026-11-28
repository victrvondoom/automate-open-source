import { h, toast } from '../dom.js';
import { api } from '../api.js';
import { session, refreshMe } from '../state.js';

const STEPS = ['Skills', 'Interests', 'Goal'];
const GOAL_COPY = {
  portfolio: ['Build a portfolio', 'Ship visible work you can point to.'],
  learn: ['Learn by doing', 'Grow skills with feedback from maintainers.'],
  hired: ['Get hired', 'Make a track record employers can verify.'],
  'give-back': ['Give back', 'Help projects you already rely on.'],
};
const TYPE_COPY = { code: 'Code', docs: 'Documentation', design: 'Design', testing: 'Testing' };

export default async function onboarding({ navigate }) {
  const catalog = await api.get('/api/catalog');
  const existing = session.me.profile;
  const state = {
    step: 0,
    skills: new Map((existing?.skills ?? []).map((s) => [s.name, s.level])),
    domains: new Set(existing?.domains ?? []),
    types: new Set(existing?.types ?? []),
    hours: existing?.hours_per_week ?? 5,
    goal: existing?.goal ?? 'learn',
    bio: existing?.bio ?? '',
    custom: '',
    note: '',
    error: '',
    busy: false,
  };
  const root = h('div', { class: 'wizard', 'data-title': 'Onboarding' });

  async function prefill() {
    state.busy = true; state.note = 'Reading your public GitHub repositories…'; state.error = ''; draw();
    try {
      const r = await api.get('/api/me/github-skills');
      for (const s of r.skills) if (!state.skills.has(s.name)) state.skills.set(s.name, s.level);
      state.note = r.skills.length ? `Added ${r.skills.length} skills from ${r.repos} repositories. Adjust the ratings to match how you really feel.` : 'No recognised languages in your public repositories. Pick skills below.';
    } catch (e) {
      state.note = '';
      state.error = e.message;
    }
    state.busy = false; draw();
  }

  async function finish() {
    state.busy = true; state.error = ''; draw();
    try {
      await api.put('/api/me/profile', {
        skills: [...state.skills].map(([name, level]) => ({ name, level })),
        domains: [...state.domains], types: [...state.types], hours_per_week: state.hours, goal: state.goal, bio: state.bio,
      });
      await refreshMe();
      toast('Profile saved. Here are your five.');
      navigate('/matches');
    } catch (e) {
      state.error = e.message; state.busy = false; draw();
    }
  }

  function advance() {
    state.error = '';
    if (state.step === 0 && state.skills.size === 0) state.error = 'Add at least one skill so we can match you.';
    if (state.step === 1 && (state.domains.size === 0 || state.types.size === 0)) state.error = 'Choose at least one interest and one kind of work.';
    if (state.error) return draw();
    state.step++; draw();
  }

  const toggle = (set, v) => (set.has(v) ? set.delete(v) : set.add(v));

  const skillsStep = () => h('div', { class: 'stack' },
    h('div', { class: 'row between' },
      h('div', null, h('h2', null, 'What can you build today?'), h('p', { class: 'mute' }, 'Pick what you know, then rate each skill from 1 (new) to 5 (could teach it).')),
      h('button', { class: 'btn alt', disabled: state.busy, onClick: prefill }, `Pre-fill from @${session.me.user.github_username}`)),
    state.note ? h('div', { class: 'note', role: 'status' }, state.note) : null,
    ...Object.entries(catalog.groups).map(([group, names]) =>
      h('fieldset', { class: 'field' }, h('legend', null, group),
        h('div', { class: 'chips' }, names.map((n) => h('button', { type: 'button', class: 'chip', 'aria-pressed': state.skills.has(n), onClick: () => { state.skills.has(n) ? state.skills.delete(n) : state.skills.set(n, 3); draw(); } }, n))))),
    h('form', { class: 'row', onSubmit: (e) => { e.preventDefault(); const v = state.custom.trim(); if (v) { state.skills.set(v, 3); state.custom = ''; draw(); } } },
      h('input', { placeholder: 'Something else, like Elixir', 'aria-label': 'Add another skill', style: { width: '260px' }, value: state.custom, onInput: (e) => (state.custom = e.target.value), maxlength: 40 }),
      h('button', { class: 'btn small alt' }, 'Add')),
    state.skills.size
      ? h('div', null, h('h3', null, 'Your ratings'), [...state.skills].map(([name, level]) =>
          h('div', { class: 'skill-row' },
            h('b', null, name),
            h('div', { class: 'rate', role: 'group', 'aria-label': `${name} level` }, [1, 2, 3, 4, 5].map((n) => h('button', { type: 'button', 'aria-pressed': level === n, 'aria-label': `${n} of 5`, onClick: () => { state.skills.set(name, n); draw(); } }, n))),
            h('button', { type: 'button', class: 'btn small ghost', onClick: () => { state.skills.delete(name); draw(); } }, 'Remove'))))
      : null);

  const interestsStep = () => h('div', { class: 'stack' },
    h('h2', null, 'What do you want to work on?'),
    h('fieldset', { class: 'field' }, h('legend', null, 'Domains'), h('div', { class: 'chips' }, catalog.domains.map((d) => h('button', { type: 'button', class: 'chip', 'aria-pressed': state.domains.has(d), onClick: () => { toggle(state.domains, d); draw(); } }, d)))),
    h('fieldset', { class: 'field' }, h('legend', null, 'Kind of contribution'), h('div', { class: 'chips' }, catalog.types.map((t) => h('button', { type: 'button', class: 'chip', 'aria-pressed': state.types.has(t), onClick: () => { toggle(state.types, t); draw(); } }, TYPE_COPY[t])))),
    h('label', { class: 'field' }, h('span', null, `Hours per week: ${state.hours}`),
      h('input', { type: 'range', min: 1, max: 40, value: state.hours, onInput: (e) => { state.hours = Number(e.target.value); e.target.previousSibling.textContent = `Hours per week: ${state.hours}`; } }),
      h('small', null, 'We compare this with the time each project says it needs.')));

  const goalStep = () => h('div', { class: 'stack' },
    h('h2', null, 'What is this for?'),
    h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'Goal' }, catalog.goals.map((g) =>
      h('label', null, h('input', { type: 'radio', name: 'goal', checked: state.goal === g, onChange: () => (state.goal = g) }), h('div', { class: 'card' }, h('h3', null, GOAL_COPY[g][0]), h('p', { class: 'mute' }, GOAL_COPY[g][1]))))),
    h('label', { class: 'field' }, h('span', null, 'A line about you (optional)'), h('textarea', { maxlength: 400, onInput: (e) => (state.bio = e.target.value), value: state.bio })));

  function draw() {
    const bar = h('ol', { class: 'stepper' }, STEPS.map((s, i) => h('li', { class: i === state.step ? 'on' : i < state.step ? 'done' : '', 'aria-current': i === state.step ? 'step' : null }, s)));
    const body = [skillsStep, interestsStep, goalStep][state.step]();
    root.replaceChildren(
      h('div', { class: 'row between', style: { 'margin-bottom': '10px' } }, h('span', { class: 'label' }, 'Set up your profile'), h('a', { href: '#/projects' }, 'Skip for now and browse all projects')),
      h('div', { class: 'card' }, bar, body,
        state.error ? h('div', { class: 'err', role: 'alert', style: { 'margin-top': '14px' } }, state.error) : null,
        h('div', { class: 'row', style: { 'margin-top': '20px' } },
          state.step > 0 ? h('button', { class: 'btn alt', onClick: () => { state.step--; state.error = ''; draw(); } }, 'Back') : null,
          state.step < 2 ? h('button', { class: 'btn', onClick: advance }, 'Continue') : h('button', { class: 'btn', disabled: state.busy, onClick: finish }, state.busy ? 'Saving' : 'Show my top five'))));
  }
  draw();
  return root;
}
