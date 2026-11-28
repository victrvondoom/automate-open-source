import { h, toast, fmtTime, fmtDate } from '../dom.js';
import { api } from '../api.js';
import { empty } from '../ui.js';

export default async function room({ params, query, onLeave }) {
  const projectId = params.id;
  let data;
  try {
    data = await api.get(`/api/projects/${projectId}/room`);
  } catch (e) {
    if (e.status === 403) return empty('Join this project to enter its room', 'Rooms are for the maintainer and people who joined the workspace.', h('a', { class: 'btn', href: `#/projects/${projectId}` }, 'Go to the project page'));
    throw e;
  }

  const root = h('div', { 'data-title': `${data.project.name} room` });
  const threadList = h('div', { class: 'scroll' });
  const feed = h('div', { class: 'scroll', 'aria-live': 'polite', 'aria-label': 'Message history' });
  const title = h('b', null, '');
  const status = h('span', { class: 'live off' }, h('i'), 'connecting');
  const box = h('textarea', { 'aria-label': 'Message', placeholder: 'Write a message. Enter sends, Shift+Enter adds a line.', maxlength: 2000, rows: 1 });
  let current = null;
  let lastId = 0;
  let live = false; // true once the first page is loaded, so only new arrivals bump the thread counter
  let source = null;
  const shown = new Set();

  const setStatus = (up) => { status.className = `live ${up ? '' : 'off'}`; status.lastChild.textContent = up ? 'live' : 'reconnecting'; };

  function addMessage(m) {
    if (shown.has(m.id)) return;
    shown.add(m.id);
    lastId = Math.max(lastId, m.id);
    if (live && current) { current.messages += 1; drawThreads(); }
    const stick = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 40;
    feed.append(h('div', { class: 'msg' }, h('b', null, m.author.name), h('time', { datetime: m.created_at, title: fmtDate(m.created_at) }, fmtTime(m.created_at)), h('p', null, m.body)));
    if (stick) feed.scrollTop = feed.scrollHeight;
  }

  function stream(threadId) {
    source?.close();
    source = new EventSource(`/api/threads/${threadId}/stream`);
    source.onopen = async () => {
      setStatus(true);
      // catch up on anything sent while we were disconnected
      try { const r = await api.get(`/api/threads/${threadId}/messages?after=${lastId}`); r.messages.forEach(addMessage); } catch { /* next event will retry */ }
    };
    source.onerror = () => setStatus(false);
    source.addEventListener('message', (e) => addMessage(JSON.parse(e.data)));
  }

  async function open(thread) {
    current = thread;
    live = false;
    data.threads = data.threads.map((t) => (t.id === thread.id ? current : t));
    title.textContent = thread.title;
    feed.replaceChildren();
    shown.clear();
    lastId = 0;
    drawThreads();
    const r = await api.get(`/api/threads/${thread.id}/messages`);
    r.messages.forEach(addMessage);
    live = true;
    if (!r.messages.length) feed.append(h('p', { class: 'mute', style: { padding: '10px' } }, 'No messages yet. Say what you are trying to do and what is blocking you.'));
    feed.scrollTop = feed.scrollHeight;
    stream(thread.id);
    history.replaceState(null, '', `#/room/${projectId}?thread=${thread.id}`);
  }

  function drawThreads() {
    threadList.replaceChildren(...data.threads.map((t) => h('button', { class: 'thread', 'aria-current': current?.id === t.id ? 'true' : null, onClick: () => open(t) }, t.title, h('small', null, `${t.messages} ${t.messages === 1 ? 'message' : 'messages'}`))));
  }

  async function send() {
    const body = box.value.trim();
    if (!body || !current) return;
    box.value = '';
    try {
      const m = await api.post(`/api/threads/${current.id}/messages`, { body });
      feed.querySelector('p.mute')?.remove();
      addMessage(m); // SSE echo is de-duplicated by id
    } catch (e) {
      box.value = body;
      toast(e.message, 'bad');
    }
  }
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });

  const channels = Object.entries(data.project.channels);
  root.append(
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, data.project.name), h('p', null, 'The project room. One thread per issue, and everything stays searchable by scrolling back.')), h('a', { class: 'btn alt', href: `#/projects/${projectId}` }, 'Back to project')),
    h('div', { class: 'room' },
      h('section', { class: 'pane', 'aria-label': 'Threads' }, h('header', null, h('b', null, 'Threads')), threadList, h('p', { class: 'mono mute', style: { padding: '10px' } }, 'Start an issue thread from the project page with Discuss.')),
      h('section', { class: 'pane', 'aria-label': 'Conversation' }, h('header', { class: 'row between' }, title, status), feed, h('div', { class: 'composer' }, box, h('button', { class: 'btn', onClick: send }, 'Send'))),
      h('section', { class: 'pane', 'aria-label': 'People' }, h('header', null, h('b', null, 'People')),
        h('div', { class: 'scroll stack' },
          h('div', null, h('div', { class: 'label' }, 'Maintainer'), h('a', { href: `#/u/${data.owner.github_username}` }, data.owner.name)),
          h('div', null, h('div', { class: 'label' }, `Contributors (${data.members.length})`), data.members.length ? data.members.map((m) => h('div', null, h('a', { href: `#/u/${m.github_username}` }, m.name))) : h('p', { class: 'mute' }, 'Nobody else yet.')),
          channels.length ? h('div', null, h('div', { class: 'label' }, 'Other channels'), channels.map(([k, v]) => h('div', null, k === 'email' ? v : h('a', { href: v, target: '_blank', rel: 'noopener noreferrer' }, k)))) : null))));

  onLeave(() => source?.close());
  const wanted = data.threads.find((t) => String(t.id) === query.thread) ?? data.threads.find((t) => t.issue_number == null) ?? data.threads[0];
  drawThreads();
  if (wanted) await open(wanted);
  return root;
}
