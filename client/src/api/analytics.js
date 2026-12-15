import { api } from './client.js';

export async function fetchRepoSummary(repoId) {
  const { data } = await api.get(`/repos/${repoId}`);
  return data;
}

export async function fetchHotspots(repoId, limit = 50) {
  const { data } = await api.get(`/repos/${repoId}/hotspots`, { params: { limit } });
  return data.hotspots;
}

export async function fetchBusFactor(repoId, onlySingleOwner = false) {
  const { data } = await api.get(`/repos/${repoId}/bus-factor`, {
    params: onlySingleOwner ? { onlySingleOwner: 'true' } : {},
  });
  return data;
}

export async function fetchCoupling(repoId, minScore = 0.5) {
  const { data } = await api.get(`/repos/${repoId}/coupling`, {
    params: { minScore },
  });
  return data;
}

export async function fetchPullRequests(repoId, state = 'open') {
  const { data } = await api.get(`/repos/${repoId}/prs`, { params: { state } });
  return data.prs;
}

export async function fetchPullRequestRisk(repoId, prNumber) {
  const { data } = await api.get(`/repos/${repoId}/pr/${prNumber}/risk`);
  return data;
}
