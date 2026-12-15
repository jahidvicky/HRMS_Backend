const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");
const moment = require("moment-timezone");

process.env.JWT_SECRET = "department-quest-test-only";
const User = require("../src/models/user.model");
const DepartmentQuiz = require("../src/models/departmentQuiz.model");
const { poolForTrack } = require("../src/services/departmentQuiz.service");
const routes = require("../src/routes/departmentQuiz.routes");

test("authenticated quiz routes enforce roles, ownership and daily help limits", async (t) => {
    const roles = ["employee", "tl", "hr", "hr manager", "manager", "admin", "superadmin", "unknown"];
    const users = Object.fromEntries(roles.map((role, i) => [
        String(i + 1).padStart(24, "0"),
        { _id: String(i + 1).padStart(24, "0"), role, status: "active", department: "Development", designation: "Developer" },
    ]));
    t.mock.method(User, "findById", (id) => ({ select: async () => users[id] || null }));
    const dateKey = moment().tz("Asia/Kolkata").format("YYYY-MM-DD");
    const sessions = new Map();
    for (const user of Object.values(users).slice(0, 2)) {
        sessions.set(user._id, {
            _id: user._id, user: user._id, dateKey, track: "development", department: user.department,
            questions: poolForTrack("development").slice(0, 5), score: 0, correctCount: 0, wrongCount: 0,
            revealedCount: 0, hintUsedCount: 0, solutionUsedCount: 0, helpUsedCount: 0,
            save: async function () { return this; },
        });
    }
    t.mock.method(DepartmentQuiz, "findOne", async (filter) => {
        const session = sessions.get(filter.user);
        return session && session.dateKey === filter.dateKey && (!filter.track || session.track === filter.track) ? session : null;
    });
    t.mock.method(DepartmentQuiz, "find", (filter) => {
        const rows = [...sessions.values()].filter(session => session.user === filter.user && session.track === filter.track);
        return { sort() { return this; }, select() { return this; }, lean: async () => rows };
    });
    const app = express();
    app.use(express.json());
    app.use("/api/department-quest", routes);
    const server = await new Promise(resolve => {
        const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}/api/department-quest`;
    const request = async (id, path, body) => {
        const token = id ? jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: "5m" }) : null;
        return fetch(base + path, {
            method: body ? "POST" : "GET",
            headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
            ...(body ? { body: JSON.stringify(body) } : {}),
        });
    };
    for (const [id, user] of Object.entries(users)) {
        const allowed = ["employee", "tl"].includes(user.role);
        assert.equal((await request(id, "/today")).status, allowed ? 200 : 403, user.role);
        assert.equal((await request(id, "/progress")).status, allowed ? 200 : 403, user.role);
        if (!allowed) {
            for (const path of ["/answer", "/hint", "/reveal-answer"]) {
                assert.equal((await request(id, path, {})).status, 403, user.role);
            }
        }
    }
    for (const [path, body] of [["/today"], ["/progress"], ["/answer", {}], ["/hint", {}], ["/reveal-answer", {}]]) {
        assert.equal((await request(null, path, body)).status, 401);
    }
    const [employeeId, tlId] = Object.keys(users);
    const tl = sessions.get(tlId);
    const question = tl.questions[0];
    const answer = await request(tlId, "/answer", { questionId: question.questionId, answerIndex: question.correctIndex });
    assert.equal(answer.status, 200);
    assert.equal((await answer.json()).session.correctCount, 1);
    assert.equal(sessions.get(employeeId).correctCount, 0);
    const second = tl.questions[1].questionId;
    assert.equal((await request(tlId, "/hint", { questionId: second })).status, 200);
    assert.equal((await request(tlId, "/reveal-answer", { questionId: second })).status, 409);
    const employeeOnlyId = "employee-only-question";
    sessions.get(employeeId).questions = [{ ...sessions.get(employeeId).questions[0], questionId: employeeOnlyId }];
    assert.equal((await request(tlId, "/answer", { questionId: employeeOnlyId, answerIndex: 0 })).status, 404);
    const progress = await request(tlId, "/progress");
    assert.equal((await progress.json()).monthly.hintsUsed, 1);
    // A fresh daily allowance also permits a TL to reveal an answer.
    tl.helpUsedCount = 0;
    tl.hintUsedCount = 0;
    assert.equal((await request(tlId, "/reveal-answer", { questionId: second })).status, 200);
    assert.equal((await request(tlId, "/hint", { questionId: tl.questions[2].questionId })).status, 409);
    const afterReveal = await request(tlId, "/progress");
    assert.equal((await afterReveal.json()).monthly.solutionsUsed, 1);
    const third = sessions.get(employeeId).questions[0].questionId;
    assert.equal((await request(employeeId, "/reveal-answer", { questionId: third })).status, 200);
    assert.equal((await request(employeeId, "/hint", { questionId: third })).status, 409);
});
