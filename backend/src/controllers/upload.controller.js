import { randomUUID } from "node:crypto";
import { PassThrough, Transform, pipeline } from "node:stream";
import { Upload } from "@aws-sdk/lib-storage";
import cloudinary from "../lib/cloudinary.js";
import {
  B2_VIDEO_KEY_PREFIX,
  deleteB2VideoAsset,
  getB2BucketName,
  getB2Client,
  getB2VideoUrl,
  markB2VideoReady,
  releaseB2VideoStorage,
  reserveB2VideoStorage,
} from "../lib/b2.js";

const MAX_VIDEO_SIZE = 500 * 1024 * 1024;
const CLOUDINARY_MAX_VIDEO_SIZE = 100 * 1024 * 1024;
const VIDEO_UPLOAD_CHUNK_SIZE = 20 * 1024 * 1024;
const B2_UPLOAD_PART_SIZE = 16 * 1024 * 1024;

const uploadError = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const createVideoSizeLimit = (expectedSize) => {
  let bytesReceived = 0;
  let validationError = null;
  const fail = (message, statusCode, callback) => {
    validationError = uploadError(message, statusCode);
    callback(validationError);
  };

  const stream = new Transform({
    transform(chunk, encoding, callback) {
      bytesReceived += chunk.length;
      if (bytesReceived > MAX_VIDEO_SIZE) {
        fail("Video must be 500 MB or smaller", 413, callback);
        return;
      }

      if (bytesReceived > expectedSize) {
        fail("Video size does not match Content-Length", 400, callback);
        return;
      }

      callback(null, chunk);
    },
    flush(callback) {
      if (bytesReceived === 0) {
        fail("No video provided", 400, callback);
        return;
      }

      if (bytesReceived !== expectedSize) {
        fail("Video upload was incomplete", 400, callback);
        return;
      }

      callback();
    },
  });

  return {
    stream,
    getValidationError: () => validationError,
  };
};

const uploadLargeVideoToB2 = async (req, res, contentLength) => {
  const key = `${B2_VIDEO_KEY_PREFIX}${randomUUID()}`;
  let reserved = false;
  let uploadCompleted = false;
  let upload;
  let sizeLimit;
  let bodyStream;
  let pipelinePromise;
  let uploadPromise;

  try {
    const client = getB2Client();
    const bucket = getB2BucketName();
    reserved = await reserveB2VideoStorage(key, contentLength);

    if (!reserved) {
      return res.status(507).json({
        message:
          "The 9 GB large-video storage cap has been reached. Delete unused large videos to upload more.",
      });
    }

    sizeLimit = createVideoSizeLimit(contentLength);
    bodyStream = new PassThrough();
    upload = new Upload({
      client,
      params: {
        Bucket: bucket,
        Key: key,
        Body: bodyStream,
        ContentType: req.get("content-type") || "application/octet-stream",
      },
      partSize: B2_UPLOAD_PART_SIZE,
      queueSize: 2,
      leavePartsOnError: false,
    });

    pipelinePromise = new Promise((resolve, reject) => {
      pipeline(req, sizeLimit.stream, bodyStream, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
    uploadPromise = upload.done();

    await Promise.all([pipelinePromise, uploadPromise]);
    uploadCompleted = true;
    await markB2VideoReady(key);

    return res.status(200).json({ url: `b2://${key}` });
  } catch (error) {
    const reportedError = sizeLimit?.getValidationError() || error;
    let safeToReleaseReservation = !upload;

    if (upload && !uploadCompleted) {
      try {
        await upload.abort();
        safeToReleaseReservation = true;
      } catch (abortError) {
        console.error("Failed to abort incomplete B2 video upload:", abortError.message);
      }
    }

    if (bodyStream && !bodyStream.destroyed) bodyStream.destroy();
    if (pipelinePromise || uploadPromise) {
      await Promise.allSettled([pipelinePromise, uploadPromise].filter(Boolean));
    }

    if (uploadCompleted) {
      try {
        await deleteB2VideoAsset(`b2://${key}`);
        reserved = false;
      } catch (cleanupError) {
        console.error("Failed to clean up completed B2 video upload:", cleanupError.message);
      }
    } else if (reserved && safeToReleaseReservation) {
      try {
        await releaseB2VideoStorage(key);
        reserved = false;
      } catch (cleanupError) {
        console.error("Failed to release B2 video storage reservation:", cleanupError.message);
      }
    }

    console.error("B2 video upload error:", reportedError.message);
    if (res.destroyed || res.headersSent) return;

    const isTlsHandshakeError =
      reportedError.code === "EPROTO" ||
      reportedError.cause?.code === "EPROTO" ||
      /SSL routines:.*handshake failure/i.test(reportedError.message);
    const statusCode = isTlsHandshakeError
      ? 503
      : reportedError.statusCode === 400 ||
          reportedError.statusCode === 413 ||
          reportedError.statusCode === 503
        ? reportedError.statusCode
        : 502;
    const message = isTlsHandshakeError
      ? "Secure connection to Backblaze B2 failed. Check B2_ENDPOINT against the S3 endpoint shown in the bucket details."
      : statusCode === 413
        ? "Video must be 500 MB or smaller"
        : statusCode === 400 || statusCode === 503
          ? reportedError.message
          : "Large video storage failed";

    return res.status(statusCode).json({ message });
  }
};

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
  if (!Number.isSafeInteger(contentLength) || contentLength <= 0) {
    return res.status(411).json({
      message: "Content-Length is required for video uploads",
    });
  }

  if (contentLength > MAX_VIDEO_SIZE) {
    return res.status(413).json({
      message: "Video must be 500 MB or smaller",
    });
  }

  req.setTimeout(15 * 60 * 1000);

  if (contentLength > CLOUDINARY_MAX_VIDEO_SIZE) {
    return uploadLargeVideoToB2(req, res, contentLength);
  }

  let responseSent = false;
  const sizeLimit = createVideoSizeLimit(contentLength);

  const handleUploadError = (error) => {
    if (responseSent) return;
    responseSent = true;

    const reportedError = sizeLimit.getValidationError() || error;
    console.error("uploadVideo error:", reportedError.message);
    if (res.destroyed || res.headersSent) return;

    const status =
      reportedError.statusCode === 400 || reportedError.statusCode === 413
        ? reportedError.statusCode
        : 500;
    res.status(status).json({
      message:
        status === 413
          ? "Video must be 500 MB or smaller"
          : status === 400
            ? reportedError.message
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

    pipeline(req, sizeLimit.stream, uploadStream, (error) => {
      if (error) handleUploadError(error);
    });
  } catch (error) {
    handleUploadError(error);
  }
};

const getB2VideoWorkerBaseUrl = () => {
  const workerUrl = process.env.B2_VIDEO_WORKER_URL;
  if (!workerUrl) return null;

  let parsedUrl;
  try {
    parsedUrl = new URL(workerUrl);
  } catch {
    const error = new Error("B2_VIDEO_WORKER_URL must be an HTTPS URL");
    error.statusCode = 503;
    throw error;
  }

  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.pathname !== "/" ||
    parsedUrl.search ||
    parsedUrl.hash
  ) {
    const error = new Error("B2_VIDEO_WORKER_URL must be an HTTPS origin");
    error.statusCode = 503;
    throw error;
  }

  return parsedUrl.origin;
};

const respondWithB2VideoUrl = async (req, res, useWorker) => {
  const signedUrl = await getB2VideoUrl(req.params.key);
  if (!signedUrl) {
    return res.status(404).json({ message: "Video not found" });
  }

  res.set("Cache-Control", "private, no-store");
  if (useWorker) {
    const workerBaseUrl = getB2VideoWorkerBaseUrl();
    if (workerBaseUrl) {
      return res.redirect(
        302,
        `${workerBaseUrl}/video/${encodeURIComponent(req.params.key)}`
      );
    }
  }

  return res.redirect(302, signedUrl);
};

export const getB2VideoRedirect = async (req, res) => {
  try {
    return await respondWithB2VideoUrl(req, res, true);
  } catch (error) {
    console.error("B2 video redirect error:", error.message);
    return res.status(error.statusCode || 502).json({
      message: "Unable to access large video",
    });
  }
};

export const getB2VideoCachePrimeRedirect = async (req, res) => {
  try {
    const signedUrl = await getB2VideoUrl(req.params.key);
    if (!signedUrl) {
      return res.status(404).json({ message: "Video not found" });
    }

    const workerBaseUrl = getB2VideoWorkerBaseUrl();
    if (!workerBaseUrl) {
      return res.status(503).json({ message: "Video cache is not configured" });
    }

    res.set("Cache-Control", "private, no-store");
    return res.redirect(
      302,
      `${workerBaseUrl}/prime/${encodeURIComponent(req.params.key)}`
    );
  } catch (error) {
    console.error("B2 video cache redirect error:", error.message);
    return res.status(error.statusCode || 502).json({
      message: "Unable to prepare large video",
    });
  }
};

export const getB2VideoOriginRedirect = async (req, res) => {
  try {
    return await respondWithB2VideoUrl(req, res, false);
  } catch (error) {
    console.error("B2 video origin URL error:", error.message);
    return res.status(error.statusCode || 502).json({
      message: "Unable to access large video",
    });
  }
};
