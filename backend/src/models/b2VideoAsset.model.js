import mongoose from "mongoose";

const b2VideoAssetSchema = new mongoose.Schema(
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

const B2VideoAsset =
  mongoose.models.B2VideoAsset ||
  mongoose.model("B2VideoAsset", b2VideoAssetSchema);

export default B2VideoAsset;
