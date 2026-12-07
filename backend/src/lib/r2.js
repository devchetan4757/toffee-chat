import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import R2VideoAsset from "../models/r2VideoAsset.model.js";
import R2VideoUsage from "../models/r2VideoUsage.model.js";

export const R2_VIDEO_KEY_PREFIX = "large-videos-";
export const R2_VIDEO_STORAGE_LIMIT_BYTES = 9_000_000_000;

const R2_VIDEO_USAGE_ID = "large-videos";
const SIGNED_VIDEO_URL_TTL_SECONDS = 7 * 24 * 60 * 60;
const R2_VIDEO_KEY_PATTERN =
  /^large-videos-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let r2Client;

const configurationError = () => {
  const error = new Error("Large video storage is not configured");
  error.statusCode = 503;
  return error;
};

export const getR2BucketName = () => {
  const bucketName = process.env.R2_BUCKET_NAME;
  if (!bucketName) throw configurationError();
  return bucketName;
};

export const getR2Client = () => {
  const {
    R2_ACCOUNT_ID: accountId,
    R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey,
  } = process.env;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw configurationError();
  }

  if (!r2Client) {
    r2Client = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  return r2Client;
};

const ensureUsageRecord = async () => {
  try {
    await R2VideoUsage.updateOne(
      { _id: R2_VIDEO_USAGE_ID },
      { $setOnInsert: { usedBytes: 0 } },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
};

const increaseUsage = async (sizeBytes) => {
  const usage = await R2VideoUsage.findOneAndUpdate(
    {
      _id: R2_VIDEO_USAGE_ID,
      usedBytes: {
        $lte: R2_VIDEO_STORAGE_LIMIT_BYTES - sizeBytes,
      },
    },
    { $inc: { usedBytes: sizeBytes } },
    { new: true }
  );

  return Boolean(usage);
};

const decreaseUsage = async (sizeBytes) => {
  const result = await R2VideoUsage.updateOne(
    {
      _id: R2_VIDEO_USAGE_ID,
      usedBytes: { $gte: sizeBytes },
    },
    { $inc: { usedBytes: -sizeBytes } }
  );

  if (!result.modifiedCount) {
    throw new Error("R2 video storage usage could not be released");
  }
};

export const reserveR2VideoStorage = async (key, sizeBytes) => {
  if (sizeBytes > R2_VIDEO_STORAGE_LIMIT_BYTES) return false;

  const client = getR2Client();
  const bucket = getR2BucketName();
  let actualStorageBytes = 0;
  let continuationToken;

  do {
    const result = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: R2_VIDEO_KEY_PREFIX,
        ContinuationToken: continuationToken,
      })
    );
    actualStorageBytes += (result.Contents || []).reduce(
      (total, object) => total + (object.Size || 0),
      0
    );
    continuationToken = result.IsTruncated
      ? result.NextContinuationToken
      : undefined;
  } while (continuationToken);

  await ensureUsageRecord();
  await R2VideoUsage.updateOne(
    { _id: R2_VIDEO_USAGE_ID },
    { $max: { usedBytes: actualStorageBytes } }
  );

  if (!(await increaseUsage(sizeBytes))) return false;

  try {
    await R2VideoAsset.create({
      key,
      sizeBytes,
      status: "pending",
    });
  } catch (error) {
    await decreaseUsage(sizeBytes);
    throw error;
  }

  return true;
};

export const markR2VideoReady = async (key) => {
  const asset = await R2VideoAsset.findOneAndUpdate(
    { key, status: "pending" },
    { $set: { status: "ready" } },
    { new: true }
  );

  if (!asset) throw new Error("R2 video upload record was not found");
};

export const releaseR2VideoStorage = async (key) => {
  const asset = await R2VideoAsset.findOneAndDelete({ key });
  if (!asset) return;

  await decreaseUsage(asset.sizeBytes);
};

export const deleteR2VideoAsset = async (videoUrl) => {
  if (typeof videoUrl !== "string" || !videoUrl.startsWith("r2://")) return;

  const key = videoUrl.slice("r2://".length);
  if (!R2_VIDEO_KEY_PATTERN.test(key)) return;

  const asset = await R2VideoAsset.findOne({ key });
  if (!asset) return;

  await getR2Client().send(
    new DeleteObjectCommand({
      Bucket: getR2BucketName(),
      Key: key,
    })
  );
  await releaseR2VideoStorage(key);
};

export const getR2VideoUrl = async (key) => {
  if (!R2_VIDEO_KEY_PATTERN.test(key)) return null;

  const asset = await R2VideoAsset.exists({ key, status: "ready" });
  if (!asset) return null;

  return getSignedUrl(
    getR2Client(),
    new GetObjectCommand({
      Bucket: getR2BucketName(),
      Key: key,
    }),
    { expiresIn: SIGNED_VIDEO_URL_TTL_SECONDS }
  );
};
