import { api } from './client.js';

export async function fetchChatStatus() {
  const { data } = await api.get('/chat/status');
  return data;
}

export async function sendChatMessage({ message, history = [], repoId }) {
  const { data } = await api.post('/chat', {
    message,
    history,
    ...(repoId ? { repoId } : {}),
  });
  return data;
}
