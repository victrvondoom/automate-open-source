import { api } from './api.js';

export const session = { me: { user: null, profile: null, stats: null } };

export async function refreshMe() {
  session.me = await api.get('/api/me');
  return session.me;
}

export const isMentor = () => session.me.user?.role === 'mentor';
