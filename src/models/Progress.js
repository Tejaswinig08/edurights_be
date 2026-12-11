import mongoose from "mongoose";

const progressSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  moduleId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Module",
    required: true,
  },
  quizScore: {
    type: Number,
    default: 0,
  },
  completed: {
    type: Boolean,
    default: false,
  },
  completedAt: {
    type: Date,
  },
  episodeCheckpoint: {
    type: {
      actIndex: { type: Number, default: 0 },
      stepIndex: { type: Number, default: 0 },
      actId: { type: String, default: "" },
      answers: { type: [Number], default: [] },
      checkedMap: { type: mongoose.Schema.Types.Mixed, default: {} },
      foundHotspots: { type: [String], default: [] },
      miniGameDone: { type: Boolean, default: false },
      updatedAt: { type: Date, default: Date.now },
    },
    default: null,
  },
});

progressSchema.index({ userId: 1, moduleId: 1 }, { unique: true });

const Progress = mongoose.model("Progress", progressSchema);
export default Progress;
