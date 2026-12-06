import { Transform, pipeline } from "node:stream";
import cloudinary from "../lib/cloudinary.js";

const MAX_VIDEO_SIZE = 500 * 1024 * 1024;
const VIDEO_UPLOAD_CHUNK_SIZE = 20 * 1024 * 1024;

/**
 * IMAGE UPLOAD
 */
export const uploadImage = async (req, res) => {
  try {
    const { image } = req.body;

    if (!image) {
      return res.status(400).json({ message: "No image provided" });
    }

    const uploaded = await cloudinary.uploader.upload(image, {
      folder: "chat_images",
      resource_type: "image",
    });

    return res.status(200).json({ url: uploaded.secure_url });
  } catch (error) {
    console.error("uploadImage error:", error);
    res.status(500).json({ message: "Image upload failed" });
  }
};

/**
 * AUDIO UPLOAD
 */
export const uploadAudio = async (req, res) => {
  try {
    const { audio } = req.body;

    if (!audio) {
      return res.status(400).json({ message: "No audio provided" });
    }

    const uploaded = await cloudinary.uploader.upload(audio, {
      folder: "chat_audio",
      resource_type: "video",
    });

    return res.status(200).json({ url: uploaded.secure_url });
  } catch (error) {
    console.error("uploadAudio error:", error);
    res.status(500).json({ message: "Audio upload failed" });
  }
};

/**
 * VIDEO UPLOAD
 */
export const uploadVideo = async (req, res) => {
  if (req.is("application/json")) {
    try {
      const { video } = req.body;

      if (!video) {
        return res.status(400).json({ message: "No video provided" });
      }

      const uploaded = await cloudinary.uploader.upload(video, {
        folder: "chat_videos",
        resource_type: "video",
      });

      return res.status(200).json({ url: uploaded.secure_url });
    } catch (error) {
      console.error("uploadVideo error:", error);
      return res.status(500).json({ message: "Video upload failed" });
    }
  }

  if (!req.is("video/*") && !req.is("application/octet-stream")) {
    return res.status(415).json({ message: "A video file is required" });
  }

  const contentLength = Number(req.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_VIDEO_SIZE) {
    return res.status(413).json({
      message: "Video must be 500 MB or smaller",
    });
  }

  if (contentLength === 0) {
    return res.status(400).json({ message: "No video provided" });
  }

  req.setTimeout(15 * 60 * 1000);

  let bytesReceived = 0;
  let responseSent = false;
  const sizeLimit = new Transform({
    transform(chunk, encoding, callback) {
      bytesReceived += chunk.length;
      if (bytesReceived > MAX_VIDEO_SIZE) {
        const error = new Error("Video must be 500 MB or smaller");
        error.statusCode = 413;
        callback(error);
        return;
      }

      callback(null, chunk);
    },
    flush(callback) {
      if (bytesReceived === 0) {
        const error = new Error("No video provided");
        error.statusCode = 400;
        callback(error);
        return;
      }

      callback();
    },
  });

  const handleUploadError = (error) => {
    if (responseSent) return;
    responseSent = true;

    console.error("uploadVideo error:", error);
    if (res.destroyed || res.headersSent) return;

    const status = error.statusCode === 413 ? 413 : 500;
    res.status(status).json({
      message:
        status === 413
          ? "Video must be 500 MB or smaller"
          : "Video upload failed",
    });
  };

  try {
    const uploadStream = cloudinary.uploader.upload_chunked_stream(
      {
        folder: "chat_videos",
        resource_type: "video",
        chunk_size: VIDEO_UPLOAD_CHUNK_SIZE,
      },
      (error, uploaded) => {
        if (error) {
          handleUploadError(error);
          return;
        }

        if (responseSent) return;
        responseSent = true;
        res.status(200).json({ url: uploaded.secure_url });
      }
    );

    pipeline(req, sizeLimit, uploadStream, (error) => {
      if (error) handleUploadError(error);
    });
  } catch (error) {
    handleUploadError(error);
  }
};
