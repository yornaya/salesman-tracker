const express = require('express');
const multer = require('multer');
const router = express.Router();
const clientController = require('../controllers/clientController');
const { authenticateMerchant, authenticateBoth } = require('../middleware/authMiddleware');
const validators = require('../middleware/validators');
const { MAX_BYTES } = require('../utils/storage');

/**
 * Storefront photos are held in memory just long enough to check their magic
 * bytes before being written, so a rejected upload never touches the disk.
 * The real format check lives in utils/storage — `Content-Type` is
 * client-controlled and cannot be trusted on its own.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1 },
});

/** Turn multer's own errors into the same JSON shape as every other 400. */
function handleUpload(req, res, next) {
  upload.single('image')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        error: `Image must be ${MAX_BYTES / (1024 * 1024)} MB or smaller.`,
      });
    }
    return res.status(400).json({ error: err.message || 'Image upload failed.' });
  });
}

// ─── Merchant-only: managing the client book ──────────────────────────
router.post('/', authenticateMerchant, handleUpload, validators.createClient, clientController.create);
router.put('/:id', authenticateMerchant, handleUpload, validators.updateClient, clientController.update);
router.patch('/:id/status', authenticateMerchant, validators.setClientStatus, clientController.setStatus);
router.delete('/:id', authenticateMerchant, validators.clientById, clientController.remove);

// ─── Shared: salesmen read the book to pick a client and see it on the map ──
router.get('/', authenticateBoth, clientController.list);
router.get('/:id', authenticateBoth, validators.clientById, clientController.getById);

module.exports = router;
