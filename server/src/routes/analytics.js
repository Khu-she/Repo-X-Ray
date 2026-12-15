import { Router } from 'express';
import {
  getBusFactor,
  getCoupling,
  getHotspots,
  getPullRequestRisk,
  getPullRequests,
  getRepoSummary,
} from '../controllers/analyticsController.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

// All analytics endpoints require an authenticated session
router.use(requireAuth);

router.get('/:id', getRepoSummary);
router.get('/:id/hotspots', getHotspots);
router.get('/:id/bus-factor', getBusFactor);
router.get('/:id/coupling', getCoupling);
router.get('/:id/prs', getPullRequests);
router.get('/:id/pr/:number/risk', getPullRequestRisk);

export default router;
