import { api, AUTH_SERVER_ORIGIN } from './client.js';

export const GITHUB_LOGIN_URL = `${AUTH_SERVER_ORIGIN}/api/auth/github`;

export async function fetchCurrentUser() {
  const { data } = await api.get('/auth/me');
  return data.user;
}

export async function logoutUser() {
  const { data } = await api.post('/auth/logout');
  return data;
}
