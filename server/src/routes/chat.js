import { Router } from 'express';
import { getChatStatus, postChatMessage } from '../controllers/chatController.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);

router.get('/status', getChatStatus);
router.post('/', postChatMessage);

export default router;
