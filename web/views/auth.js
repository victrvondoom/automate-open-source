import { h } from '../dom.js';
import { api, ApiError } from '../api.js';
import { refreshMe } from '../state.js';

const STEPS = ['Account', 'Your role', 'Agreement'];

export default function auth({ query, navigate }) {
  const root = h('div', { class: 'wizard', 'data-title': 'Sign in' });
  const form = { name: '', email: '', password: '', github_username: '', role: 'mentee', accept: false };
  let mode = query.mode === 'register' ? 'register' : 'login';
  let step = 0;
  let error = '';
  let busy = false;

  const after = (user) => {
    if (query.next && query.next.startsWith('/')) return navigate(query.next);
    navigate(user.role === 'mentor' ? '/setup' : '/onboarding');
  };

  const bind = (key) => ({ value: form[key], onInput: (e) => (form[key] = e.target.value) });
  const errBox = () => (error ? h('div', { class: 'err', role: 'alert' }, error) : null);

  async function submitLogin(e) {
    e.preventDefault();
    if (busy) return;
    busy = true; error = ''; draw();
    try {
      const { user } = await api.post('/api/auth/login', { email: form.email, password: form.password });
      const me = await refreshMe();
      if (query.next) return navigate(query.next);
      navigate(user.role === 'mentor' ? '/manage' : me.profile?.onboarded ? '/matches' : '/onboarding');
    } catch (err) {
      error = err.message;
    }
    busy = false; draw();
  }

  async function submitRegister() {
    if (busy) return;
    busy = true; error = ''; draw();
    try {
      const { user } = await api.post('/api/auth/register', { ...form, accept_agreement: form.accept });
      await refreshMe();
      return after(user);
    } catch (err) {
      error = err.message;
      if (err instanceof ApiError && ['email_taken', 'github_taken'].includes(err.code)) step = 0;
    }
    busy = false; draw();
  }

  function next(e) {
    e.preventDefault();
    error = '';
    if (step === 0) {
      if (form.name.trim().length < 2) error = 'Enter your name.';
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) error = 'Enter a valid email address.';
      else if (!form.github_username.trim()) error = 'Enter your GitHub username. Contributions are tied to it.';
      else if (form.password.length < 8) error = 'Use a password with at least 8 characters.';
    }
    if (!error) step++;
    draw();
  }

  function loginView() {
    return h('form', { class: 'card form', onSubmit: submitLogin },
      h('h1', { style: { 'font-size': '2.6rem' } }, 'Welcome back'),
      errBox(),
      h('label', { class: 'field' }, h('span', null, 'Email'), h('input', { type: 'email', autocomplete: 'email', required: true, ...bind('email') })),
      h('label', { class: 'field' }, h('span', null, 'Password'), h('input', { type: 'password', autocomplete: 'current-password', required: true, ...bind('password') })),
      h('button', { class: 'btn', disabled: busy }, busy ? 'Signing in' : 'Sign in'),
      h('p', { class: 'mute' }, 'New here? ', h('a', { href: '#/auth?mode=register', onClick: (e) => { e.preventDefault(); mode = 'register'; error = ''; draw(); } }, 'Create an account')));
  }

  function registerView() {
    const bar = h('ol', { class: 'stepper', 'aria-label': 'Sign-up steps' }, STEPS.map((s, i) => h('li', { class: i === step ? 'on' : i < step ? 'done' : '', 'aria-current': i === step ? 'step' : null }, s)));
    let body;
    if (step === 0) {
      body = h('form', { class: 'form', onSubmit: next },
        h('h1', { style: { 'font-size': '2.6rem' } }, 'Create your account'),
        errBox(),
        h('div', { class: 'two' },
          h('label', { class: 'field' }, h('span', null, 'Your name'), h('input', { autocomplete: 'name', required: true, ...bind('name') })),
          h('label', { class: 'field' }, h('span', null, 'GitHub username'), h('input', { autocomplete: 'username', required: true, placeholder: 'octocat', ...bind('github_username') }))),
        h('label', { class: 'field' }, h('span', null, 'Email'), h('input', { type: 'email', autocomplete: 'email', required: true, ...bind('email') })),
        h('label', { class: 'field' }, h('span', null, 'Password'), h('input', { type: 'password', autocomplete: 'new-password', minlength: 8, required: true, ...bind('password') }), h('small', null, 'At least 8 characters.')),
        h('button', { class: 'btn' }, 'Continue'),
        h('p', { class: 'mute' }, 'Already have an account? ', h('a', { href: '#/auth?mode=login', onClick: (e) => { e.preventDefault(); mode = 'login'; error = ''; draw(); } }, 'Sign in')));
    } else if (step === 1) {
      const opt = (value, title, text) =>
        h('label', null,
          h('input', { type: 'radio', name: 'role', value, checked: form.role === value, onChange: () => (form.role = value) }),
          h('div', { class: 'card' }, h('h3', null, title), h('p', { class: 'mute' }, text)));
      body = h('form', { class: 'form', onSubmit: next },
        h('h1', { style: { 'font-size': '2.6rem' } }, 'How will you use Meridian?'),
        h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'Role' },
          opt('mentee', 'I want to contribute', 'Get matched to projects, take missions, build a verified profile.'),
          opt('mentor', 'I maintain or mentor', 'Register projects, connect webhooks, post missions and host office hours.')),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn alt', onClick: () => { step--; draw(); } }, 'Back'), h('button', { class: 'btn' }, 'Continue')));
    } else {
      body = h('form', { class: 'form', onSubmit: (e) => { e.preventDefault(); if (!form.accept) { error = 'Tick the box to accept the agreement.'; draw(); } else submitRegister(); } },
        h('h1', { style: { 'font-size': '2.6rem' } }, 'Contributor agreement'),
        errBox(),
        h('ul', { class: 'agreement', tabindex: '0', 'aria-label': 'Agreement text' },
          h('li', null, 'You keep authorship of what you write. Each project keeps its own license, and you follow it.'),
          h('li', null, 'Follow each project\'s code of conduct. Be kind and specific in reviews and in rooms.'),
          h('li', null, 'Only claim work you did. Points come from merged pull requests, reviews, resolved issues and approved missions.'),
          h('li', null, 'Do not cold-message maintainers outside the channels a project lists.'),
          h('li', null, form.role === 'mentor' ? 'As a mentor you offer at least 1 hour a week when you list sessions, and you show up for booked ones.' : 'Booked mentor sessions are 30 minutes. Cancel early if you cannot make one.'),
          h('li', null, 'Meridian stores your name, email, GitHub username and your activity on registered projects. Contribution history is public on your profile.')),
        h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: form.accept, onChange: (e) => (form.accept = e.target.checked) }), h('span', null, 'I accept the contributor agreement')),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn alt', onClick: () => { step--; error = ''; draw(); } }, 'Back'), h('button', { class: 'btn', disabled: busy }, busy ? 'Creating account' : 'Create account')));
    }
    return h('div', { class: 'card' }, bar, body);
  }

  function draw() {
    root.replaceChildren(mode === 'login' ? loginView() : registerView());
    const first = root.querySelector('input:not([type=radio]):not([type=checkbox])');
    if (first && !first.value) first.focus();
  }

  draw();
  return root;
}
