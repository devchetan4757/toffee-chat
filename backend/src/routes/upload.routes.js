import express from "express";
import { protect } from "../middleware/auth.middleware.js";
import {
  getB2VideoCachePrimeRedirect,
  getB2VideoRedirect,
  getB2VideoOriginRedirect,
  uploadImage,
  uploadAudio,
  uploadVideo,
} from "../controllers/upload.controller.js";
import { uploadSticker, getStickers, deleteSticker, } from "../controllers/sticker.controller.js";
import {
  getInstagramPostImage,
  getInstagramReelEmbedStatus,
} from "../controllers/instagram.controller.js";

const router = express.Router();

// normal media
router.post("/image", uploadImage);
router.post("/audio", uploadAudio);
router.get("/video/b2/:key", getB2VideoRedirect);
router.get("/video/b2-prime/:key", getB2VideoCachePrimeRedirect);
router.get("/video/b2-origin/:key", getB2VideoOriginRedirect);
router.post("/video", protect, uploadVideo);
router.get("/instagram-reel/:shortcode/status", protect, getInstagramReelEmbedStatus);
router.get("/instagram-post/:shortcode", protect, getInstagramPostImage);

// stickers
router.get("/stickers", getStickers);    
router.post("/sticker", protect, uploadSticker);
router.delete("/sticker", deleteSticker);

export default router;