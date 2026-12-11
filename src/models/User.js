import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      minlength: [2, "Name must be at least 2 characters"],
      maxlength: [50, "Name cannot exceed 50 characters"],
    },

    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
    },

    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: [8, "Password must be at least 8 characters"],
      select: false,
    },

    role: {
      type: String,
      enum: ["student", "admin"],
      default: "student",
    },

    isVerified: {
      type: Boolean,
      default: false,
    },

    emailVerificationTokenHash: {
      type: String,
      default: null,
      select: false,
    },

    emailVerificationExpires: {
      type: Date,
      default: null,
      select: false,
    },

    passwordResetTokenHash: {
      type: String,
      default: null,
      select: false,
    },

    passwordResetExpires: {
      type: Date,
      default: null,
      select: false,
    },

    points: {
      type: Number,
      default: 0,
    },

    level: {
      type: Number,
      default: 1,
    },

    badges: [
      {
        name: String,
        description: { type: String, default: "" },
        icon: { type: String, default: "award" },
        imageUrl: { type: String, default: "" },
        tier: { type: String, default: "gold" },
        moduleSlug: { type: String, default: "" },
        moduleId: { type: mongoose.Schema.Types.ObjectId, ref: "Module", default: null },
        translations: { type: Object, default: {} },
        earnedAt: { type: Date, default: Date.now },
      },
    ],
    preferredLanguage: {
      type: String,
      enum: ["en", "hi", "mr", "es"],
      default: "en",
    },

    refreshTokens: {
      type: [
        {
          tokenHash: { type: String, required: true },
          familyId: { type: String, required: true },
          rememberMe: { type: Boolean, default: false },
          revoked: { type: Boolean, default: false },
          replacedByHash: { type: String, default: null },
          expiresAt: { type: Date, required: true },
          createdAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
      select: false,
    },
  },

  {
    timestamps: true,
  }
);

const User = mongoose.model("User", userSchema);

export default User;