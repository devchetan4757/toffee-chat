import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import B2VideoAsset from "../models/b2VideoAsset.model.js";
import B2VideoUsage from "../models/b2VideoUsage.model.js";

export const B2_VIDEO_KEY_PREFIX = "large-videos-";
export const B2_VIDEO_STORAGE_LIMIT_BYTES = 9_000_000_000;

const B2_VIDEO_USAGE_ID = "large-videos";
const SIGNED_VIDEO_URL_TTL_SECONDS = 7 * 24 * 60 * 60;
const B2_VIDEO_KEY_PATTERN =
  /^large-videos-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let b2Client;

const configurationError = (message = "Large video storage is not configured") => {
  const error = new Error(message);
  error.statusCode = 503;
  return error;
};

export const getB2BucketName = () => {
  const bucketName = process.env.B2_BUCKET_NAME;
  if (!bucketName) {
    throw configurationError("Configure B2_BUCKET_NAME in the backend environment");
  }
  return bucketName;
};

const getB2Endpoint = () => {
  const endpointValue = process.env.B2_ENDPOINT;
  if (!endpointValue) {
    throw configurationError("Configure B2_ENDPOINT from the bucket details");
  }

  const endpointUrl = endpointValue.includes("://")
    ? endpointValue
    : `https://${endpointValue}`;
  let endpoint;
  try {
    endpoint = new URL(endpointUrl);
  } catch {
    throw configurationError("B2_ENDPOINT must be the bucket's HTTPS S3 endpoint");
  }

  const region = /^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i.exec(
    endpoint.hostname
  )?.[1];
  if (
    endpoint.protocol !== "https:" ||
    !region ||
    endpoint.username ||
    endpoint.password ||
    endpoint.pathname !== "/" ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw configurationError("B2_ENDPOINT must be the bucket's HTTPS S3 endpoint");
  }

  return { endpoint: endpoint.origin, region };
};

export const getB2Client = () => {
  const { B2_APPLICATION_KEY_ID: accessKeyId, B2_APPLICATION_KEY: secretAccessKey } =
    process.env;

  if (!accessKeyId || !secretAccessKey) {
    throw configurationError(
      "Configure B2_APPLICATION_KEY_ID and B2_APPLICATION_KEY in the backend environment"
    );
  }

  if (!b2Client) {
    const { endpoint, region } = getB2Endpoint();
    b2Client = new S3Client({
      region,
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  return b2Client;
};

const ensureUsageRecord = async () => {
  try {
    await B2VideoUsage.updateOne(
      { _id: B2_VIDEO_USAGE_ID },
      { $setOnInsert: { usedBytes: 0 } },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
};

const increaseUsage = async (sizeBytes) => {
  const usage = await B2VideoUsage.findOneAndUpdate(
    {
      _id: B2_VIDEO_USAGE_ID,
      usedBytes: {
        $lte: B2_VIDEO_STORAGE_LIMIT_BYTES - sizeBytes,
      },
    },
    { $inc: { usedBytes: sizeBytes } },
    { new: true }
  );

  return Boolean(usage);
};

const decreaseUsage = async (sizeBytes) => {
  const result = await B2VideoUsage.updateOne(
    {
      _id: B2_VIDEO_USAGE_ID,
      usedBytes: { $gte: sizeBytes },
    },
    { $inc: { usedBytes: -sizeBytes } }
  );

  if (!result.modifiedCount) {
    throw new Error("B2 video storage usage could not be released");
  }
};

export const reserveB2VideoStorage = async (key, sizeBytes) => {
  if (sizeBytes > B2_VIDEO_STORAGE_LIMIT_BYTES) return false;

  const client = getB2Client();
  const bucket = getB2BucketName();
  let actualStorageBytes = 0;
  let continuationToken;

  do {
    const result = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: B2_VIDEO_KEY_PREFIX,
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
  await B2VideoUsage.updateOne(
    { _id: B2_VIDEO_USAGE_ID },
    { $max: { usedBytes: actualStorageBytes } }
  );

  if (!(await increaseUsage(sizeBytes))) return false;

  try {
    await B2VideoAsset.create({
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

export const markB2VideoReady = async (key) => {
  const asset = await B2VideoAsset.findOneAndUpdate(
    { key, status: "pending" },
    { $set: { status: "ready" } },
    { new: true }
  );

  if (!asset) throw new Error("B2 video upload record was not found");
};

export const releaseB2VideoStorage = async (key) => {
  const asset = await B2VideoAsset.findOneAndDelete({ key });
  if (!asset) return;

  await decreaseUsage(asset.sizeBytes);
};

export const deleteB2VideoAsset = async (videoUrl) => {
  if (typeof videoUrl !== "string" || !videoUrl.startsWith("b2://")) return;

  const key = videoUrl.slice("b2://".length);
  if (!B2_VIDEO_KEY_PATTERN.test(key)) return;

  const asset = await B2VideoAsset.findOne({ key });
  if (!asset) return;

  await getB2Client().send(
    new DeleteObjectCommand({
      Bucket: getB2BucketName(),
      Key: key,
    })
  );
  await releaseB2VideoStorage(key);
};

export const getB2VideoUrl = async (key) => {
  if (!B2_VIDEO_KEY_PATTERN.test(key)) return null;

  const asset = await B2VideoAsset.exists({ key, status: "ready" });
  if (!asset) return null;

  return getSignedUrl(
    getB2Client(),
    new GetObjectCommand({
      Bucket: getB2BucketName(),
      Key: key,
    }),
    { expiresIn: SIGNED_VIDEO_URL_TTL_SECONDS }
  );
};
