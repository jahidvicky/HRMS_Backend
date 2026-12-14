const crypto = require("crypto");
const moment = require("moment-timezone");
const QUESTION_BANK = require("../data/departmentQuestQuestions.json");

const DAILY_QUESTION_COUNT = 5;
const HINTS_PER_DAY = 1;

const TRACK_FRAMES = {
    development: [
        ["During {scenario}, answer this knowledge check: ", "Trong lúc {scenario}, hãy trả lời câu hỏi này: "],
        ["A teammate asks you during {scenario}: ", "{scenario} के दौरान एक साथी आपसे पूछता है: "],
        ["You're reviewing a task in {scenario}. Choose the best answer: ", "आप {scenario} की समीक्षा कर रहे हैं। सबसे अच्छा उत्तर चुनें: "],
        ["Quick challenge from {scenario}: ", "{scenario} से जुड़ी छोटी चुनौती: "],
        ["A practical question for {scenario}: ", "{scenario} के लिए व्यावहारिक प्रश्न: "],
        ["For the {scenario} situation, select the correct response: ", "{scenario} की स्थिति में सही जवाब चुनें: "],
        ["Your next step in {scenario}: ", "{scenario} में आपका अगला कदम: "],
        ["While handling {scenario}, what is the right choice? ", "{scenario} संभालते समय सही विकल्प क्या है? "],
    ],
    seo: [
        ["During {scenario}, answer this search visibility check: ", "{scenario} के दौरान इस search visibility प्रश्न का उत्तर दें: "],
        ["A teammate asks during {scenario}: ", "{scenario} के दौरान एक साथी पूछता है: "],
        ["You're auditing {scenario}. Choose the best answer: ", "आप {scenario} audit कर रहे हैं। सबसे अच्छा उत्तर चुनें: "],
        ["Quick organic search challenge from {scenario}: ", "{scenario} से जुड़ी छोटी organic search चुनौती: "],
        ["A practical SEO question for {scenario}: ", "{scenario} के लिए व्यावहारिक SEO प्रश्न: "],
        ["For the {scenario} issue, select the correct response: ", "{scenario} समस्या के लिए सही जवाब चुनें: "],
        ["Your next SEO step in {scenario}: ", "{scenario} में आपका अगला SEO कदम: "],
        ["While reviewing {scenario}, what is the right choice? ", "{scenario} की समीक्षा करते समय सही विकल्प क्या है? "],
    ],
    email: [
        ["During {scenario}, answer this campaign check: ", "{scenario} के दौरान इस campaign प्रश्न का उत्तर दें: "],
        ["A teammate asks during {scenario}: ", "{scenario} के दौरान एक साथी पूछता है: "],
        ["You're reviewing {scenario}. Choose the best answer: ", "आप {scenario} की समीक्षा कर रहे हैं। सबसे अच्छा उत्तर चुनें: "],
        ["Quick email marketing challenge from {scenario}: ", "{scenario} से जुड़ी छोटी email marketing चुनौती: "],
        ["A practical deliverability question for {scenario}: ", "{scenario} के लिए व्यावहारिक deliverability प्रश्न: "],
        ["For the {scenario} campaign, select the correct response: ", "{scenario} campaign के लिए सही जवाब चुनें: "],
        ["Your next campaign step in {scenario}: ", "{scenario} में आपका अगला campaign कदम: "],
        ["While handling {scenario}, what is the right choice? ", "{scenario} संभालते समय सही विकल्प क्या है? "],
    ],
};

const TRACK_SCENARIOS = {
    development: [
        "a React component review", "a Node.js API integration", "a database query review", "a production bug investigation", "a pull request handoff", "a frontend performance check", "an authentication change", "a test failure triage", "a deployment checklist", "a data validation change",
        "a mobile layout fix", "a background job review", "a REST endpoint design", "a cache invalidation issue", "an error handling review", "a release rollback decision", "a security code review", "a schema migration", "a slow query investigation", "a browser compatibility check",
        "a form submission flow", "a logging and monitoring review", "a dependency update", "a permissions change", "a CI pipeline failure", "a file upload feature", "an API timeout incident", "a race condition investigation", "a pagination feature", "a code maintainability review",
        "a session expiry bug", "an accessibility fix", "a production hotfix", "a query optimization", "a team code review", "a test coverage discussion", "a webhook integration", "a memory usage alert", "a feature flag rollout", "a data export task",
    ],
    seo: [
        "a product page audit", "a crawl budget review", "a Search Console investigation", "a canonicalization issue", "a content refresh", "a site migration", "a broken internal link audit", "a technical SEO review", "a title tag experiment", "a sitemap check",
        "a sudden traffic drop", "a duplicate URL review", "a Core Web Vitals audit", "a mobile indexing check", "a new landing page", "a redirect plan", "a structured data review", "an image optimization task", "a local search audit", "a search intent analysis",
        "a robots directive review", "a backlink quality investigation", "an international SEO rollout", "a pagination audit", "a 404 page review", "a keyword cannibalization issue", "a page speed investigation", "a content pruning decision", "a faceted navigation review", "an internal linking plan",
        "a JavaScript rendering check", "a log file analysis", "a hreflang validation", "a SERP snippet review", "a category page refresh", "a noindex audit", "a launch checklist", "a ranking fluctuation review", "a crawl error investigation", "a conversion page optimization",
    ],
    email: [
        "a welcome campaign review", "a new subscriber onboarding", "a deliverability investigation", "a segmentation plan", "a re-engagement campaign", "a subject line experiment", "a mobile email proof", "a launch announcement", "a preference center update", "a list hygiene review",
        "a hard bounce investigation", "a click-through analysis", "a seasonal promotion", "a transactional email change", "a sender authentication review", "a campaign suppression check", "a customer lifecycle journey", "an A/B test plan", "a send-time experiment", "a consent audit",
        "a high open low click campaign", "a sunset policy review", "a personalization task", "an unsubscribe flow review", "a new audience import", "an SPF configuration check", "a DKIM alignment review", "a DMARC report", "a CTA placement test", "a campaign performance report",
        "a re-permission campaign", "a triggered email workflow", "a list growth plan", "a frequency cap decision", "a plain-text fallback check", "a suppression list update", "a campaign QA checklist", "a deliverability warmup", "a conversion attribution review", "a post-send analysis",
    ],
};

const trackForUser = (user) => {
    const department = String(user.department || "").toLowerCase();
    const designation = String(user.designation || "").toLowerCase();
    if (department.includes("develop") || /developer|software|engineer|tech lead/.test(designation)) return "development";
    if (department.includes("seo") || /\bseo\b/.test(designation)) return "seo";
    if (department.includes("email") || /email marketing|crm/.test(designation)) return "email";
    return null;
};

const poolForTrack = (track) => {
    const baseItems = QUESTION_BANK[track]?.questions || [];
    const frames = TRACK_FRAMES[track] || [];
    const scenarios = TRACK_SCENARIOS[track] || [];
    return baseItems.flatMap((base, baseIndex) => scenarios.flatMap((scenario, scenarioIndex) => frames.map((frame, frameIndex) => {
        const questionId = `${track}:${base.id || baseIndex}:s${scenarioIndex}:f${frameIndex}`;
        const prompt = frame[0].replace("{scenario}", scenario) + base.prompt;
        const promptHi = frame[1].replace("{scenario}", scenario) + (base.hi?.prompt || base.prompt);
        return {
            questionId,
            baseQuestionId: base.id || `${track}-${baseIndex}`,
            prompt,
            promptHi,
            options: base.options,
            optionsHi: base.hi?.options || base.options,
            correctIndex: base.answer,
            clue: base.clue,
            clueHi: base.hi?.clue || base.clue,
            explanation: base.lesson,
            explanationHi: base.hi?.lesson || base.lesson,
            status: "unanswered",
            answerIndex: null,
            isCorrect: null,
            hintRevealed: false,
            answeredAt: null,
        };
    })));
};

const shuffle = (items) => {
    const result = items.slice();
    for (let i = result.length - 1; i > 0; i -= 1) {
        const j = crypto.randomInt(i + 1);
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
};

const questionForClient = (question) => ({
    questionId: question.questionId,
    prompt: question.prompt,
    promptHi: question.promptHi,
    options: question.options,
    optionsHi: question.optionsHi,
    status: question.status,
    answerIndex: question.status === "answered" ? question.answerIndex : null,
    isCorrect: question.status === "answered" ? question.isCorrect : null,
    hint: question.hintRevealed ? question.clue : "",
    hintHi: question.hintRevealed ? question.clueHi : "",
    explanation: question.status !== "unanswered" ? question.explanation : "",
    explanationHi: question.status !== "unanswered" ? question.explanationHi : "",
    revealedAnswerIndex: question.status !== "unanswered" ? question.correctIndex : null,
    correctAnswer: question.status === "revealed" ? question.options[question.correctIndex] : "",
    correctAnswerHi: question.status === "revealed" ? question.optionsHi[question.correctIndex] : "",
});

const sessionForClient = (session) => ({
    id: session._id,
    track: session.track,
    department: session.department,
    date: session.dateKey,
    score: session.score,
    correctCount: session.correctCount,
    wrongCount: session.wrongCount,
    revealedCount: session.revealedCount,
    hintUsedCount: session.hintUsedCount,
    solutionUsedCount: session.solutionUsedCount,
    helpUsedCount: session.helpUsedCount,
    hintsRemaining: Math.max(0, HINTS_PER_DAY - session.helpUsedCount),
    helpType: session.helpType,
    completed: Boolean(session.completedAt),
    startedAt: session.startedAt,
    completedAt: session.completedAt,
    totalQuestions: session.questions.length,
    answeredCount: session.correctCount + session.wrongCount + session.revealedCount,
    questions: session.questions.map(questionForClient),
});

module.exports = {
    DAILY_QUESTION_COUNT,
    HINTS_PER_DAY,
    trackForUser,
    poolForTrack,
    shuffle,
    sessionForClient,
};
