import cloudinary from "../lib/cloudinary.js";
import { deleteB2VideoAsset } from "../lib/b2.js";
import Message from "../models/message.model.js";

export const getGalleryImages = async (req, res) => {
  try {
    const [imageResult, videoResult, b2Messages] = await Promise.all([
      cloudinary.search
        .expression("folder:chat_images")
        .sort_by("created_at", "desc")
        .max_results(200)
        .execute(),
      cloudinary.search
        .expression("folder:chat_videos")
        .sort_by("created_at", "desc")
        .max_results(200)
        .execute(),
      Message.find({
        $or: [
          { video: /^b2:\/\/large-videos-/ },
          { "replyTo.video": /^b2:\/\/large-videos-/ },
        ],
      })
        .select("video replyTo.video createdAt")
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
    ]);

    const images = imageResult.resources.map((item) => ({
      url: item.secure_url,
      public_id: item.public_id,
      type: "image",
      created_at: item.created_at,
    }));
    const videos = videoResult.resources.map((item) => ({
      url: item.secure_url,
      public_id: item.public_id,
      type: "video",
      created_at: item.created_at,
    }));
    const b2Videos = new Map();
    for (const message of b2Messages) {
      for (const url of [message.video, message.replyTo?.video]) {
        if (url?.startsWith("b2://") && !b2Videos.has(url)) {
          b2Videos.set(url, {
            url,
            public_id: url.slice("b2://".length),
            type: "video",
            created_at: message.createdAt,
          });
        }
      }
    }

    res.status(200).json(
      [...videos, ...b2Videos.values(), ...images].sort(
        (a, b) =>
          (b.created_at ? new Date(b.created_at).getTime() : 0) -
          (a.created_at ? new Date(a.created_at).getTime() : 0)
      )
    );
  } catch (err) {
    console.error("Gallery fetch error:", err);
    res.status(500).json({ error: "Failed to fetch images" });
  }
};

export const deleteImage = async (req, res) => {
  try {
    const { id } = req.query;
    const type = req.query.type === "video" ? "video" : "image";

    if (!id) {
      return res.status(400).json({ error: "Image id required" });
    }

    if (type === "video" && id.startsWith("large-videos-")) {
      const videoUrl = `b2://${id}`;
      await deleteB2VideoAsset(videoUrl);
      await Message.updateMany(
        { video: videoUrl },
        { $set: { video: null } }
      );
      await Message.updateMany(
        { "replyTo.video": videoUrl },
        { $set: { "replyTo.video": null } }
      );
      return res.status(200).json({ message: "Deleted successfully" });
    }

    await cloudinary.uploader.destroy(id, {
      resource_type: type,
    });

    res.status(200).json({ message: "Deleted successfully" });
  } catch (err) {
    console.error("Delete error:", err);
    res.status(500).json({ error: "Delete failed" });
  }
};
