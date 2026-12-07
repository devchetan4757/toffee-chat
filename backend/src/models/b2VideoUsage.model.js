import mongoose from "mongoose";

const b2VideoUsageSchema = new mongoose.Schema(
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

const B2VideoUsage =
  mongoose.models.B2VideoUsage ||
  mongoose.model("B2VideoUsage", b2VideoUsageSchema);

export default B2VideoUsage;
