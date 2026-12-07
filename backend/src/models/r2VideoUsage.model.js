import mongoose from "mongoose";

const r2VideoUsageSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      default: "large-videos",
    },
    usedBytes: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { versionKey: false }
);

const R2VideoUsage =
  mongoose.models.R2VideoUsage ||
  mongoose.model("R2VideoUsage", r2VideoUsageSchema);

export default R2VideoUsage;
