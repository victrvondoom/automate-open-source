import { h, toast } from './dom.js';
import { api, ApiError } from './api.js';
import { session, refreshMe, isMentor } from './state.js';
import { errorPanel, loading } from './ui.js';
import landing from './views/landing.js';
import auth from './views/auth.js';
import onboarding from './views/onboarding.js';
import { matches, projects, projectPage } from './views/projects.js';
import missions from './views/missions.js';
import mentors from './views/mentors.js';
import { me, profile, leaderboard } from './views/profile.js';
import { setup, manage, dashboard } from './views/maintain.js';
import room from './views/room.js';

const routes = [
  { path: '/', view: landing },
  { path: '/auth', view: auth },
  { path: '/onboarding', view: onboarding, need: 'user' },
  { path: '/matches', view: matches, need: 'user' },
  { path: '/projects', view: projects },
  { path: '/projects/:id', view: projectPage },
  { path: '/missions', view: missions },
  { path: '/mentors', view: mentors },
  { path: '/leaderboard', view: leaderboard },
  { path: '/me', view: me, need: 'user' },
  { path: '/u/:username', view: profile },
  { path: '/setup', view: setup, need: 'mentor' },
  { path: '/manage', view: manage, need: 'mentor' },
  { path: '/manage/:id', view: dashboard, need: 'mentor' },
  { path: '/room/:id', view: room, need: 'user' },
];

const compiled = routes.map((r) => {
  const keys = [];
  const re = new RegExp('^' + r.path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
  return { ...r, re, keys };
});

const main = document.getElementById('main');
let leaveHooks = [];
let renderToken = 0;

export const navigate = (path) => {
  if (location.hash === '#' + path) render();
  else location.hash = path;
};

function parse() {
  const raw = location.hash.slice(1) || '/';
  const [path, qs = ''] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs)) };
}

function renderChrome(path) {
  const u = session.me.user;
  const tabs = [['/', 'Home'], ['/projects', 'Projects'], ['/missions', 'Missions'], ['/mentors', 'Mentors'], ['/leaderboard', 'Leaderboard']];
  if (u?.role === 'mentee') tabs.push(['/matches', 'For you']);
  if (u?.role === 'mentor') tabs.push(['/manage', 'Maintain']);
  if (u) tabs.push(['/me', 'Profile']);
  const current = (p) => (p === '/' ? path === '/' : path === p || path.startsWith(p + '/'));
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' },
    h('a', { class: 'brand', href: '#/' },
      h('svg:svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true' }, h('svg:circle', { cx: 32, cy: 32, r: 24, fill: 'none', stroke: 'currentColor', 'stroke-width': 5 }), h('svg:ellipse', { cx: 32, cy: 32, rx: 10, ry: 24, fill: 'none', stroke: 'currentColor', 'stroke-width': 5 }), h('svg:path', { d: 'M32 4v56', stroke: '#d5352b', 'stroke-width': 7 })),
      'Meridian'),
    h('div', { class: 'tabs' }, tabs.map(([p, label]) => h('a', { class: 'tab', href: '#' + p, 'aria-current': current(p) ? 'page' : null }, label))),
    h('div', { class: 'who' },
      u
        ? [h('span', null, u.name), h('button', { class: 'btn small alt', onClick: signOut }, 'Sign out')]
        : [h('a', { class: 'btn small alt', href: '#/auth?mode=login' }, 'Sign in'), h('a', { class: 'btn small', href: '#/auth?mode=register' }, 'Join')])
  );
  document.getElementById('chrome').replaceChildren(nav);
}

async function signOut() {
  await api.post('/api/auth/logout');
  await refreshMe();
  toast('Signed out.');
  navigate('/');
}

async function render() {
  const token = ++renderToken;
  leaveHooks.forEach((f) => f());
  leaveHooks = [];
  const { path, query } = parse();
  let found = null;
  for (const r of compiled) {
    const m = r.re.exec(path);
    if (m) { found = { r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) }; break; }
  }
  renderChrome(path);
  if (!found) {
    main.replaceChildren(errorPanel(new ApiError(404, 'That page does not exist.')));
    return;
  }
  const { r, params } = found;
  if (r.need && !session.me.user) return navigate(`/auth?mode=login&next=${encodeURIComponent(path)}`);
  if (r.need === 'mentor' && !isMentor()) {
    main.replaceChildren(errorPanel(new ApiError(403, 'This area is for mentor accounts. Register as a mentor to set up projects.')));
    return;
  }
  main.replaceChildren(loading());
  try {
    const node = await r.view({ params, query, onLeave: (f) => leaveHooks.push(f), navigate, rerender: render });
    if (token !== renderToken) return;
    main.replaceChildren(node);
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
    document.title = `${node.dataset?.title ? node.dataset.title + ' · ' : ''}Open Meridian of Code`;
  } catch (e) {
    if (token !== renderToken) return;
    if (e instanceof ApiError && e.status === 401) {
      await refreshMe();
      return navigate(`/auth?mode=login&next=${encodeURIComponent(path)}`);
    }
    main.replaceChildren(errorPanel(e instanceof ApiError ? e : new ApiError(0, 'Something broke while drawing this page.'), render));
    console.error(e);
  }
}

window.addEventListener('hashchange', render);
await refreshMe().catch(() => {});
render();
