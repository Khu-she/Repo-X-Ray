import { Router } from 'express';
import {
  getMe,
  handleGitHubCallback,
  logout,
  redirectToGitHub,
} from '../controllers/authController.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/github', redirectToGitHub);
router.get('/github/callback', handleGitHubCallback);
router.post('/logout', logout);
router.get('/me', requireAuth, getMe);

export default router;
