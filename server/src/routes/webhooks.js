import { Router } from 'express';
import { handleGitHubWebhook } from '../controllers/webhookController.js';

const router = Router();

// Verified via X-Hub-Signature-256 HMAC rather than user JWT cookies
router.post('/github', handleGitHubWebhook);

export default router;
