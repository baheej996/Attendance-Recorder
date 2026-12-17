/**
 * Older versions of the Ramadan page could create several documents for the same student
 * (or the same student + day). These helpers collapse them in memory, so every screen sees
 * one entry without any extra Firestore reads or deletes.
 */

const time = (value) => (value ? new Date(value).getTime() || 0 : 0);

/**
 * One progress entry per student. The document whose id is the student id is the current one.
 * Students who only have older documents get the latest page and their highest Khatm count.
 */
export const mergeQuranProgress = (docs) => {
    const byStudent = new Map();
    docs.forEach(d => {
        const current = byStudent.get(d.studentId);
        if (!current || d.id === d.studentId) {
            byStudent.set(d.studentId, d);
            return;
        }
        if (current.id === current.studentId) return;
        const latest = time(d.lastUpdated) > time(current.lastUpdated) ? d : current;
        byStudent.set(d.studentId, {
            ...latest,
            completedKhatms: Math.max(Number(d.completedKhatms) || 0, Number(current.completedKhatms) || 0)
        });
    });
    return Array.from(byStudent.values());
};

export const isSameFastingDay = (a, b) =>
    a.studentId === b.studentId && parseInt(a.dayNumber) === parseInt(b.dayNumber);

/** One fasting log per student and day: the most recently created one. */
export const mergeRamadanLogs = (docs) => {
    const byDay = new Map();
    docs.forEach(d => {
        const key = `${d.studentId}_${parseInt(d.dayNumber)}`;
        const current = byDay.get(key);
        if (!current || time(d.timestamp) > time(current.timestamp)) byDay.set(key, d);
    });
    return Array.from(byDay.values());
};
