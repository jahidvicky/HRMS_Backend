const mongoose = require("mongoose");

const quizQuestionSchema = new mongoose.Schema({
    questionId: { type: String, required: true },
    baseQuestionId: { type: String, required: true },
    prompt: { type: String, required: true },
    promptHi: { type: String, default: "" },
    options: { type: [String], required: true },
    optionsHi: { type: [String], default: [] },
    correctIndex: { type: Number, required: true },
    clue: { type: String, default: "" },
    clueHi: { type: String, default: "" },
    explanation: { type: String, default: "" },
    explanationHi: { type: String, default: "" },
    status: { type: String, enum: ["unanswered", "answered", "revealed"], default: "unanswered" },
    answerIndex: { type: Number, default: null },
    isCorrect: { type: Boolean, default: null },
    hintRevealed: { type: Boolean, default: false },
    answeredAt: { type: Date, default: null },
}, { _id: false });

const departmentQuizSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    employeeId: { type: String, default: "" },
    department: { type: String, required: true },
    designation: { type: String, default: "" },
    track: { type: String, enum: ["development", "seo", "email"], required: true },
    dateKey: { type: String, required: true },
    questions: { type: [quizQuestionSchema], required: true },
    score: { type: Number, default: 0 },
    correctCount: { type: Number, default: 0 },
    wrongCount: { type: Number, default: 0 },
    revealedCount: { type: Number, default: 0 },
    hintUsedCount: { type: Number, default: 0 },
    solutionUsedCount: { type: Number, default: 0 },
    helpUsedCount: { type: Number, default: 0, max: 1 },
    helpType: { type: String, enum: ["", "hint", "answer"], default: "" },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
}, { timestamps: true, optimisticConcurrency: true });

departmentQuizSchema.index({ user: 1, dateKey: 1 }, { unique: true });
departmentQuizSchema.index({ user: 1, track: 1, dateKey: -1 });

module.exports = mongoose.model("DepartmentQuiz", departmentQuizSchema);
