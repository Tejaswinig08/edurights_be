import mongoose from "mongoose";

const moduleSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
  },
  slug: {
    type: String,
    required: true,
    unique: true,
  },
  description: {
    type: String,
  },
  icon: {
    type: String,
  },
  content: {
    type: String,
  },
  order: {
    type: Number,
  },
  pointsReward: {
    type: Number,
    default: 50,
  },
  requiredLevel: {
    type: Number,
    default: 1,
  },
  videoUrls: [{
    title: String,
    url: String,
  }],
  badge: {
    enabled: {
      type: Boolean,
      default: true,
    },
    name: {
      type: String,
      default: "",
      trim: true,
    },
    description: {
      type: String,
      default: "",
      trim: true,
    },
    icon: {
      type: String,
      default: "award",
      trim: true,
    },
    imageUrl: {
      type: String,
      default: "",
    },
    tier: {
      type: String,
      enum: ["bronze", "silver", "gold", "purple", "royal"],
      default: "gold",
    },
    translations: {
      type: Object,
      default: {},
    },
  },
  translations: {
    type: Object,
    default: {},
  },
});

const Module = mongoose.model("Module", moduleSchema);
export default Module;
