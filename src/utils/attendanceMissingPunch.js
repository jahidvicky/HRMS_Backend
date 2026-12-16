const getMissingPunchAction = (attendance) => {
    if (!attendance?.punchIn) return "punch_in";
    if (!attendance.punchOut) return "punch_out";
    return null;
};

module.exports = { getMissingPunchAction };
