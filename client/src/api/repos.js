import { api } from './client.js';

export async function fetchGitHubRepos(page = 1, perPage = 50) {
  const { data } = await api.get('/repos', { params: { page, perPage } });
  return data.repos;
}

export async function fetchConnectedRepos() {
  const { data } = await api.get('/repos/connected');
  return data.repos;
}

export async function connectRepository(owner, name) {
  const { data } = await api.post('/repos/connect', { owner, name });
  return data;
}

export async function triggerRepoSync(repoId, limit = 500) {
  const { data } = await api.post(`/repos/${repoId}/sync`, { limit });
  return data;
}

export async function fetchSyncStatus(repoId) {
  const { data } = await api.get(`/repos/${repoId}/sync-status`);
  return data;
}
