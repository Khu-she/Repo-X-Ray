import { Router } from 'express';
import {
  connectRepo,
  getConnectedRepos,
  getGitHubRepos,
  getSyncStatus,
  triggerSync,
} from '../controllers/repoController.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

// All repository routes require an authenticated session
router.use(requireAuth);

router.get('/', getGitHubRepos);
router.post('/connect', connectRepo);
router.get('/connected', getConnectedRepos);
router.post('/:id/sync', triggerSync);
router.get('/:id/sync-status', getSyncStatus);

export default router;
