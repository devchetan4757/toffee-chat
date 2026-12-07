import mongoose from "mongoose";

const r2VideoAssetSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
    },
    sizeBytes: {
      type: Number,
      required: true,
      min: 1,
    },
    status: {
      type: String,
      enum: ["pending", "ready"],
      default: "pending",
    },
  },
  { timestamps: true }
);

const R2VideoAsset =
  mongoose.models.R2VideoAsset ||
  mongoose.model("R2VideoAsset", r2VideoAssetSchema);

export default R2VideoAsset;
