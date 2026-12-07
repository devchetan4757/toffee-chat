import express from "express";
import { protect } from "../middleware/auth.middleware.js";
import {
  getR2VideoRedirect,
  uploadImage,
  uploadAudio,
  uploadVideo,
} from "../controllers/upload.controller.js";
import { uploadSticker, getStickers, deleteSticker, } from "../controllers/sticker.controller.js";
import { getInstagramPostImage } from "../controllers/instagram.controller.js";

const router = express.Router();

// normal media
router.post("/image", uploadImage);
router.post("/audio", uploadAudio);
router.get("/video/r2/:key", getR2VideoRedirect);
router.post("/video", protect, uploadVideo);
router.get("/instagram-post/:shortcode", protect, getInstagramPostImage);

// stickers
router.get("/stickers", getStickers);    
router.post("/sticker", protect, uploadSticker);
router.delete("/sticker", deleteSticker);

export default router;