import { h } from '../dom.js';
import { api } from '../api.js';
import { session } from '../state.js';
import { mountGlobe } from '../globe.js';

const FEATURES = [
  ['Matching', 'Your five each week, ranked by skill fit, interests, time and open beginner issues. Every card shows why.', '#/projects', 'Browse projects'],
  ['Verified portfolio', 'Merged pull requests, reviews and approved missions land on a hash chain. Share one link and anyone can check it.', '#/leaderboard', 'See the leaderboard'],
  ['Mentorship', 'Book a 30-minute session by skill. Three merged pull requests earns you the Meridian Mentor tag.', '#/mentors', 'Find a mentor'],
  ['Learning paths', 'See which skills a project needs that you do not have yet, with a short reading list for each.', '#/projects', 'Check a project'],
  ['Missions', 'Scoped tasks with an effort size. Finish one, get it approved, and the points go on your profile.', '#/missions', 'See open missions'],
  ['Project health', 'Last commit, review speed and maintainer ratings from live webhook data, so you skip dead repositories.', '#/projects', 'Compare projects'],
  ['Rooms', 'Every project gets a room with one thread per issue and office hours. It stays searchable, unlike a chat scroll.', '#/projects', 'Pick a project'],
];

export default async function landing({ onLeave }) {
  const stats = await api.get('/api/stats');
  const me = session.me.user;
  const primary = !me
    ? h('a', { class: 'btn', href: '#/auth?mode=register' }, 'Find my projects')
    : me.role === 'mentor'
      ? h('a', { class: 'btn', href: '#/manage' }, 'Manage my projects')
      : h('a', { class: 'btn', href: '#/matches' }, 'See my five');

  const globeHost = h('div', { class: 'globe', role: 'group', 'aria-label': 'Illustration: you at the centre, connected to a matched project, a mentor session, a mission, a project room and a verified profile.' });
  const stat = (n, label) => h('div', null, h('strong', null, String(n)), h('span', null, label));

  const page = h('div', { 'data-title': 'Home' },
    h('section', { class: 'hero' },
      h('div', { class: 'hero-copy' },
        h('h1', null, 'Open source,', h('em', null, 'matched to what you can build.')),
        h('p', { class: 'lede' }, 'Tell Meridian your skills and your weekly hours. It finds projects whose maintainers answer, issues that fit, and a mentor you can book. All year, with no application season.'),
        h('div', { class: 'row' }, primary, h('a', { class: 'btn ghost-light', href: '#/projects' }, 'Browse projects')),
        h('ul', { class: 'hero-facts' },
          h('li', null, 'Matched by skill, hours and project health'),
          h('li', null, 'Merged work verified on a public hash chain'),
          h('li', null, 'A room with a thread for every issue'))),
      globeHost),

    h('section', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', null, 'Two ways in'), h('p', null, 'The same platform, whether you are looking for a project or running one.')),
      h('div', { class: 'paths' },
        h('div', { class: 'card' },
          h('h3', null, 'If you want to contribute'),
          h('ol', { class: 'steps' },
            h('li', null, h('div', null, h('b', null, 'Rate your skills'), 'Pre-fill from GitHub, add frameworks, set the hours you really have.')),
            h('li', null, h('div', null, h('b', null, 'Take your five'), 'Each match explains the fit and the skills you would still need.')),
            h('li', null, h('div', null, h('b', null, 'Join the room'), 'Talk to maintainers per issue, with a history you can search.')),
            h('li', null, h('div', null, h('b', null, 'Ship and get verified'), 'Merged work earns points, badges and a public profile.')))),
        h('div', { class: 'card' },
          h('h3', null, 'If you maintain a project'),
          h('ol', { class: 'steps' },
            h('li', null, h('div', null, h('b', null, 'Register the repo'), 'Add the stack, the help you want and where your community talks.')),
            h('li', null, h('div', null, h('b', null, 'Connect one webhook'), 'Pushes, pull requests, reviews and issues feed your dashboard.')),
            h('li', null, h('div', null, h('b', null, 'Post missions'), 'Scoped tasks with an effort size. Approve and the points land.')),
            h('li', null, h('div', null, h('b', null, 'Host office hours'), 'Open a slot with a meeting link so newcomers can ask live.')))))),

    h('section', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', null, 'What is inside')),
      h('div', { class: 'feature-list' }, FEATURES.map(([title, text, href, cta]) =>
        h('div', { class: 'feature' }, h('h3', null, title), h('p', null, text), h('a', { href }, cta))))),

    h('section', { class: 'band' },
      h('h2', null, 'Proof of work, not promises.'),
      h('p', null, 'Live numbers from this instance.'),
      h('div', { class: 'stats' }, stat(stats.projects, 'projects open to contributors'), stat(stats.mergedPrs, 'merged pull requests logged'), stat(stats.mentors + stats.contributors, 'people on the platform'), stat(stats.missionsOpen, 'missions waiting for a taker'))));

  mountGlobe(globeHost, onLeave).catch(() => globeHost.append(h('p', { class: 'mute' }, 'The globe could not load.')));
  return page;
}
