const moment = require("moment-timezone");
const DepartmentQuiz = require("../models/departmentQuiz.model");
const {
    DAILY_QUESTION_COUNT,
    HINTS_PER_DAY,
    trackForUser,
    poolForTrack,
    shuffle,
    sessionForClient,
} = require("../services/departmentQuiz.service");

const todayKey = () => moment().tz("Asia/Kolkata").format("YYYY-MM-DD");
const getTrack = (user) => {
    const track = trackForUser(user);
    if (!track) {
        const error = new Error("A Development, SEO, or Email Marketing department/designation is required for this learning game.");
        error.status = 409;
        throw error;
    }
    return track;
};

const serialize = (session) => ({
    success: true,
    session: sessionForClient(session),
});

const getRecentQuestionIds = async (userId, track, dateKey) => {
    const cutoff = moment.tz(dateKey, "YYYY-MM-DD", "Asia/Kolkata").subtract(12, "months").format("YYYY-MM-DD");
    const previous = await DepartmentQuiz.find({ user: userId, track, dateKey: { $gte: cutoff, $lt: dateKey } })
        .select("questions.questionId")
        .lean();
    return new Set(previous.flatMap((session) => (session.questions || []).map((question) => question.questionId)));
};

const makeDailyQuiz = async (user, track, dateKey) => {
    const existing = await DepartmentQuiz.findOne({ user: user._id, dateKey });
    if (existing) return existing;

    const pool = poolForTrack(track);
    const recentIds = await getRecentQuestionIds(user._id, track, dateKey);
    const candidates = pool.filter((question) => !recentIds.has(question.questionId));
    if (candidates.length < DAILY_QUESTION_COUNT) {
        const error = new Error("The fresh-question pool for your department is exhausted for the rolling 12-month window. New department questions are required before another unique daily quiz can be issued.");
        error.status = 409;
        throw error;
    }

    const selected = shuffle(candidates).slice(0, DAILY_QUESTION_COUNT);
    try {
        const session = await DepartmentQuiz.create({
            user: user._id,
            employeeId: user.employeeId,
            department: user.department,
            designation: user.designation,
            track,
            dateKey,
            questions: selected,
        });
        return session;
    } catch (error) {
        if (error.code === 11000) {
            const winner = await DepartmentQuiz.findOne({ user: user._id, dateKey });
            if (winner) return winner;
        }
        throw error;
    }
};

const getTodayQuiz = async (req, res) => {
    try {
        const track = getTrack(req.user);
        const session = await makeDailyQuiz(req.user, track, todayKey());
        return res.status(200).json(serialize(session));
    } catch (error) {
        return res.status(error.status || 500).json({ success: false, message: error.message });
    }
};

const postAnswer = async (req, res) => {
    try {
        const dateKey = todayKey();
        const { questionId, answerIndex } = req.body || {};
        if (!questionId || !Number.isInteger(answerIndex)) {
            return res.status(400).json({ success: false, message: "questionId and an integer answerIndex are required" });
        }
        const track = getTrack(req.user);
        const session = await DepartmentQuiz.findOne({ user: req.user._id, track, dateKey });
        if (!session) return res.status(404).json({ success: false, message: "Today's quiz was not found. Load the daily quiz first." });

        const question = session.questions.find((item) => item.questionId === questionId);
        if (!question) return res.status(404).json({ success: false, message: "Question not found in today's quiz" });
        if (question.status !== "unanswered") return res.status(409).json({ success: false, message: "This question has already been resolved" });
        if (answerIndex < 0 || answerIndex >= question.options.length) return res.status(400).json({ success: false, message: "Answer choice is out of range" });

        question.status = "answered";
        question.answerIndex = answerIndex;
        question.isCorrect = answerIndex === question.correctIndex;
        question.answeredAt = new Date();
        if (question.isCorrect) {
            session.correctCount += 1;
            session.score += 100;
        } else {
            session.wrongCount += 1;
        }
        session.startedAt = session.startedAt || new Date();
        if (session.questions.every((item) => item.status !== "unanswered")) session.completedAt = new Date();
        await session.save();
        return res.status(200).json(serialize(session));
    } catch (error) {
        const conflict = error.name === "VersionError";
        return res.status(conflict ? 409 : error.status || 500).json({ success: false, message: conflict ? "This quiz changed in another open session. Refresh today's quiz and continue." : error.message });
    }
};

const useDailyHint = async (req, res, revealAnswer = false) => {
    try {
        const dateKey = todayKey();
        const { questionId } = req.body || {};
        if (!questionId) return res.status(400).json({ success: false, message: "questionId is required" });
        const track = getTrack(req.user);
        const session = await DepartmentQuiz.findOne({ user: req.user._id, track, dateKey });
        if (!session) return res.status(404).json({ success: false, message: "Today's quiz was not found" });
        const question = session.questions.find((item) => item.questionId === questionId);
        if (!question) return res.status(404).json({ success: false, message: "Question not found in today's quiz" });
        if (question.status !== "unanswered") return res.status(409).json({ success: false, message: "This question has already been resolved" });
        if (session.helpUsedCount >= HINTS_PER_DAY) return res.status(409).json({ success: false, message: "Your one daily hint or answer reveal has already been used" });

        session.helpUsedCount += 1;
        if (revealAnswer) session.solutionUsedCount += 1;
        else session.hintUsedCount += 1;
        session.helpType = revealAnswer ? "answer" : "hint";
        question.hintRevealed = !revealAnswer;
        session.startedAt = session.startedAt || new Date();
        if (revealAnswer) {
            question.status = "revealed";
            question.answeredAt = new Date();
            session.revealedCount += 1;
            if (session.questions.every((item) => item.status !== "unanswered")) session.completedAt = new Date();
        }
        await session.save();
        return res.status(200).json(serialize(session));
    } catch (error) {
        const conflict = error.name === "VersionError";
        return res.status(conflict ? 409 : error.status || 500).json({ success: false, message: conflict ? "Your daily hint was used in another open session. Refresh the quiz." : error.message });
    }
};

const postHint = (req, res) => useDailyHint(req, res, false);
const revealAnswer = (req, res) => useDailyHint(req, res, true);

const summarize = (sessions) => {
    const summary = sessions.reduce((result, session) => {
        result.quizzes += 1;
        result.questions += session.questions.length;
        result.correct += session.correctCount;
        result.wrong += session.wrongCount;
        result.revealed += session.revealedCount;
        result.hintsUsed += session.hintUsedCount;
        result.solutionsUsed += session.solutionUsedCount;
        result.score += session.score;
        result.completedQuizzes += session.completedAt ? 1 : 0;
        result.quizDays.push({ date: session.dateKey, correct: session.correctCount, wrong: session.wrongCount, revealed: session.revealedCount, hintsUsed: session.hintUsedCount, solutionsUsed: session.solutionUsedCount, completed: Boolean(session.completedAt) });
        return result;
    }, { quizzes: 0, questions: 0, correct: 0, wrong: 0, revealed: 0, hintsUsed: 0, solutionsUsed: 0, score: 0, completedQuizzes: 0, quizDays: [] });
    const scoredAnswers = summary.correct + summary.wrong;
    summary.accuracy = scoredAnswers ? Math.round((summary.correct / scoredAnswers) * 100) : 0;
    summary.unanswered = summary.questions - summary.correct - summary.wrong - summary.revealed;
    summary.quizDays.sort((a, b) => a.date.localeCompare(b.date));
    return summary;
};

const getProgress = async (req, res) => {
    try {
        const track = getTrack(req.user);
        const monthKey = String(req.query.month || todayKey().slice(0, 7));
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) return res.status(400).json({ success: false, message: "month must use YYYY-MM format" });
        const monthStart = `${monthKey}-01`;
        const monthEnd = moment.tz(monthStart, "YYYY-MM-DD", "Asia/Kolkata").endOf("month").format("YYYY-MM-DD");
        const year = monthKey.slice(0, 4);
        const yearStart = `${year}-01-01`;
        const rollingStart = moment.tz(todayKey(), "YYYY-MM-DD", "Asia/Kolkata").subtract(12, "months").format("YYYY-MM-DD");
        const [monthSessions, yearSessions, recentSessions] = await Promise.all([
            DepartmentQuiz.find({ user: req.user._id, track, dateKey: { $gte: monthStart, $lte: monthEnd } }).sort({ dateKey: 1 }).lean(),
            DepartmentQuiz.find({ user: req.user._id, track, dateKey: { $gte: yearStart, $lte: `${year}-12-31` } }).select("dateKey questions.questionId hintUsedCount").lean(),
            DepartmentQuiz.find({ user: req.user._id, track, dateKey: { $gte: rollingStart } }).select("questions.questionId").lean(),
        ]);
        const poolSize = poolForTrack(track).length;
        const yearlyUnique = new Set(yearSessions.flatMap((session) => (session.questions || []).map((question) => question.questionId))).size;
        const rollingUnique = new Set(recentSessions.flatMap((session) => (session.questions || []).map((question) => question.questionId))).size;
        return res.status(200).json({
            success: true,
            track,
            department: req.user.department,
            month: monthKey,
            monthly: summarize(monthSessions),
            yearly: { year, uniqueQuestionsUsed: yearlyUnique, dailyUniquePoolSize: poolSize, remainingUniqueQuestions: Math.max(0, poolSize - rollingUnique), hintsUsed: yearSessions.reduce((total, session) => total + (session.hintUsedCount || 0), 0) },
            rolling12Months: { uniqueQuestionsUsed: rollingUnique, uniqueQuestionPoolSize: poolSize, remainingUniqueQuestions: Math.max(0, poolSize - rollingUnique) },
        });
    } catch (error) {
        return res.status(error.status || 500).json({ success: false, message: error.message });
    }
};

module.exports = { getTodayQuiz, postAnswer, postHint, revealAnswer, getProgress };
