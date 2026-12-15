import axios from 'axios';

export const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

// Full origin for browser redirects (e.g., GitHub OAuth flow)
export const AUTH_SERVER_ORIGIN =
  import.meta.env.VITE_API_ORIGIN || 'http://localhost:5000';

/**
 * Shared Axios instance configured with httpOnly cookie credentials.
 */
export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * Extracts a clean, user-friendly error message from Axios errors.
 * @param {unknown} err
 * @param {string} [fallback='Something went wrong']
 * @returns {string}
 */
export function getApiErrorMessage(err, fallback = 'Something went wrong') {
  return (
    err?.response?.data?.error?.message ||
    err?.message ||
    fallback
  );
}
