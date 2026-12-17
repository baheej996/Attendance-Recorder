import React, { createContext, useContext, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { parseCSV } from '../utils/csvHelpers';
import { safeLocalStorage } from '../utils/safeStorage';
import { flattenAttendanceLog, fetchAttendanceForStudents } from '../utils/attendanceLogs';
import { persistInlineImages } from '../utils/storageUpload';
import { mergeQuranProgress, mergeRamadanLogs, isSameFastingDay } from '../utils/ramadanUtils';
import { db, storage } from '../firebase';
import {
    collection,
    addDoc,
    updateDoc,
    deleteDoc,
    doc,
    onSnapshot,
    setDoc,
    query,
    getDocs,
    writeBatch,
    where,
    limit,
    orderBy,
    serverTimestamp,
    getCountFromServer,
    arrayUnion,
    documentId
} from 'firebase/firestore';

const DataContext = createContext();

// Attaches a realtime listener while `key` is truthy and re-attaches ONLY when `key` changes.
// `key` must encode every input the query depends on. One failing query (e.g. a missing
// index) only affects its own listener, never the others.
const useLiveQuery = (key, buildQuery, onData) => {
    useEffect(() => {
        if (!key) return undefined;
        let q;
        try {
            q = buildQuery();
        } catch (error) {
            console.error(`[DataContext] Invalid query for '${key}':`, error.message);
            return undefined;
        }
        return onSnapshot(q,
            (snapshot) => onData(snapshot.docs.map(d => ({ ...d.data(), id: d.id }))),
            (error) => console.error(`[DataContext] Subscription failed for '${key}':`, error.message)
        );
        // buildQuery/onData are recreated every render; `key` captures their inputs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
};

export const useData = () => useContext(DataContext);

export const DataProvider = ({ children }) => {

    // --- Lifecycle Subscriptions ---
    const [allStudents, setAllStudents] = useState([]);
    const [students, setStudents] = useState([]);
    const [mentors, setMentors] = useState([]);
    const [allMentors, setAllMentors] = useState([]);
    const [classes, setClasses] = useState([]);
    const [allClasses, setAllClasses] = useState([]);
    const [rawAttendance, setAttendance] = useState([]);
    // attendanceLogs mode (see utils/attendanceLogs.js): log docs + optimistic local writes
    const [attendanceLogsReady, setAttendanceLogsReady] = useState(false);
    const [attendanceLogDocs, setAttendanceLogDocs] = useState([]);
    const [attendanceOverlay, setAttendanceOverlay] = useState({}); // { [attendanceDocId]: record | null (deleted) }
    const [subjects, setSubjects] = useState([]);
    const [exams, setExams] = useState([]);
    const [results, setResults] = useState([]);
    const [allQuestions, setQuestions] = useState([]);
    const [studentClassQuestions, setStudentClassQuestions] = useState([]);
    const [studentTargetedQuestions, setStudentTargetedQuestions] = useState([]);
    const [studentResponses, setStudentResponses] = useState([]);
    const [leaveRequests, setLeaveRequests] = useState([]);
    const [chatClassMessages, setChatClassMessages] = useState([]);
    const [chatDirectMessages, setChatDirectMessages] = useState([]);
    const [chatSentMessages, setChatSentMessages] = useState([]);
    const [classEssentials, setClassEssentials] = useState([]);
    const [unreadChats, setUnreadChats] = useState([]);
    const [activities, setActivities] = useState([]);
    const [activitySubmissions, setActivitySubmissions] = useState([]);
    const [logEntries, setLogEntries] = useState([]);
    const [prayerRecords, setPrayerRecords] = useState([]);
    const [specialPrayers, setSpecialPrayers] = useState([]);

    const [rawRamadanLogs, setRamadanLogs] = useState([]);
    const [rawQuranProgress, setQuranProgress] = useState([]);
    const [classQuranProgress, setClassQuranProgress] = useState([]); // students only: classmates' progress for the ranking
    const [quranProgressLoadedFor, setQuranProgressLoadedFor] = useState(null); // user id of the last snapshot
    const ramadanLogs = React.useMemo(() => mergeRamadanLogs(rawRamadanLogs), [rawRamadanLogs]);
    const quranProgress = React.useMemo(
        () => mergeQuranProgress([...rawQuranProgress, ...classQuranProgress]),
        [rawQuranProgress, classQuranProgress]
    );
    const [quranRecitations, setQuranRecitations] = useState([]);
    const [sunnahRecitations, setSunnahRecitations] = useState([]);
    const [sunnahSettings, setSunnahSettings] = useState([]);
    const [gameProgress, setGameProgress] = useState([]);
    const [liveClasses, setLiveClasses] = useState([]);
    const [syllabi, setSyllabi] = useState([]);
    const [syllabusStatuses, setSyllabusStatuses] = useState([]);
    
    // Notifications
    const [notifMain, setNotifMain] = useState([]);
    const [notifClass, setNotifClass] = useState([]);
    const [notifSpecific, setNotifSpecific] = useState([]);
    // Optimistic read/dismiss marks: { [notificationId]: { readBy: [uid], dismissedBy?: [uid] } }
    const [notifOverlay, setNotifOverlay] = useState({});
    // Class Substitution
    const [substitutionRequests, setSubstitutionRequests] = useState([]);
    
    // Admission Requests
    const [admissionRequests, setAdmissionRequests] = useState([]);

    // Mentor Tasks & Evaluations
    const [mentorTasks, setMentorTasks] = useState([]);
    const [evaluationForms, setEvaluationForms] = useState([]);
    const [evaluationSubmissions, setEvaluationSubmissions] = useState([]);

    // Settings & Misc
    const [questionSuggestions, setQuestionSuggestions] = useState([]);
    const [starDeclarations, setStarDeclarations] = useState([]);
    const [classPerformances, setClassPerformances] = useState([]);
    const [starConfigs, setStarConfigs] = useState([]); // Per-class configurations
    const [adminRequests, setAdminRequests] = useState([]);
    const [chatSettings, setChatSettings] = useState([]);
    const [mentorSettings, setMentorSettings] = useState({ sidebarOrder: [] });
    
    // Student Assessment & Parent Feedback
    const [studentEvaluations, setStudentEvaluations] = useState([]);
    const [parentFeedbacks, setParentFeedbacks] = useState([]);
    const [feedbackSettings, setFeedbackSettings] = useState([]);

    const [studentEvaluationTemplates, setStudentEvaluationTemplates] = useState([]);
    const [parentFeedbackTemplates, setParentFeedbackTemplates] = useState([]);

    // Office & Fee Management
    const [feeStructures, setFeeStructures] = useState([]);
    const [feePayments, setFeePayments] = useState([]);
    const [officeCredentials, setOfficeCredentials] = useState({ username: 'office', password: 'Office123' });

    // Mentor Performance Leaderboard
    const [leaderboardRules, setLeaderboardRules] = useState([]);
    const [leaderboardCompletions, setLeaderboardCompletions] = useState([]);
    const [leaderboardSettings, setLeaderboardSettings] = useState({ isVisibleToMentors: false });
    const [examSettings, setExamSettings] = useState([]);
    const [studentStatuses, setStudentStatuses] = useState(['Active', 'Inactive', 'Viva pending', 'Exam pending', 'Payment Pending', 'Suspended', 'Dismissed']);
    const [logLimit, setLogLimit] = useState(10);
    const [allStudentsLimit, setAllStudentsLimit] = useState(10);
    const [allMentorsLimit, setAllMentorsLimit] = useState(10);
    const [allClassesLimit, setAllClassesLimit] = useState(10);

    const [attendanceLimit, setAttendanceLimit] = useState(500);
    const [resultsLimit, setResultsLimit] = useState(5000);
    const [activitiesLimit, setActivitiesLimit] = useState(500);

    const [totalCounts, setTotalCounts] = useState({ students: 0, mentors: 0, classes: 0 });

    const loadMoreLogs = React.useCallback(() => setLogLimit(prev => prev + 10), []);
    const loadMoreAllStudents = React.useCallback(() => setAllStudentsLimit(prev => prev + 10), []);
    const loadMoreAllMentors = React.useCallback(() => setAllMentorsLimit(prev => prev + 10), []);
    const loadMoreAllClasses = React.useCallback(() => setAllClassesLimit(prev => prev + 10), []);
    const loadMoreAttendance = React.useCallback(() => setAttendanceLimit(prev => prev + 500), []);
    const loadMoreResults = React.useCallback(() => setResultsLimit(prev => prev + 500), []);
    const loadMoreActivities = React.useCallback(() => setActivitiesLimit(prev => prev + 500), []);
    const loadMoreActivitySubmissions = React.useCallback(() => setResultsLimit(prev => prev + 500), []);

    // System Versioning
    const [appVersion] = useState(1777391306000); // Internal Build Timestamp
    const [isUpdateAvailable, setIsUpdateAvailable] = useState(false);

    const [institutionSettings, setInstitutionSettings] = useState({
        name: 'Samastha E-Learning',
        tagline: 'Realizing the real path',
        academicYear: '2026-2027',
        academicYearStartMonth: 3,
        chiefMentor: 'OP Siraj Faizy',
        favicon: '/favicon.png' 
    });
    const [adminCredentials, setAdminCredentials] = useState({ username: 'adminsgm', password: 'GlobalAdmin' });
    const [superAdminCredentials, setSuperAdminCredentials] = useState({ username: 'superadmin', password: 'SuperGlobalAdmin' });
    const [studentFeatureFlags, setStudentFeatureFlags] = useState({
        welcome: true,
        overview: true,
        activities: true,
        exams: true,
        results: true,
        leave: true,
        chat: true,
        prayer: true,
        history: true,
        leaderboard: true,
        star: true,
        "quran-recitation": true,
        "sunnah-campaign": true,
        feedback: true,
        help: true
    });
    const [mentorFeatureFlags, setMentorFeatureFlags] = useState({
        "quran-recitation": true,
        "sunnah-campaign": true
    });
    const [classFeatureFlags, setClassFeatureFlags] = useState([]);

    // Local Session State (No need to sync across devices)
    const [currentUser, setCurrentUser] = useState(() => {
        try {
            const saved = safeLocalStorage.getItem('currentUser');
            return saved ? JSON.parse(saved) : null;
        } catch (e) {
            console.error("Error parsing saved currentUser:", e);
            return null;
        }
    });

    // --- Current User Sync ---
    useEffect(() => {
        if (!currentUser?.id) return;
        
        const collectionName = currentUser.role === 'mentor' ? 'mentors' : (currentUser.role === 'student' ? 'students' : 'admins');
        if (collectionName === 'admins') return; // Admin sync is simple

        return onSnapshot(doc(db, collectionName, currentUser.id), (docSnap) => {
            if (docSnap.exists()) {
                const fresh = { ...docSnap.data(), id: docSnap.id };
                
                setCurrentUser(prev => {
                    if (!prev) return fresh;
                    // Compare all fields from database with prev state to ensure updates sync instantly
                    const hasChanged = Object.keys(fresh).some(key => {
                        if (Array.isArray(fresh[key])) {
                            return JSON.stringify(fresh[key]) !== JSON.stringify(prev[key]);
                        }
                        return fresh[key] !== prev[key];
                    });
                    return hasChanged ? { ...prev, ...fresh } : prev;
                });
            }
        });
    }, [currentUser?.id]); // Only run when identity changes

    const [isDataLoaded, setIsDataLoaded] = useState(false);

    // Dynamic Feature Registry for On-Demand Loading
    const [activeFeatures, setActiveFeatures] = useState(new Set());
    
    // Components call this in useEffect to request heavy data. 
    // DataContext will only subscribe to Firestore if at least one component requests it.
    // IMPORTANT: Must be wrapped in useCallback so it has a stable reference.
    // Without this, any useEffect that lists [requireFeature] as a dependency will re-run
    // on every render, causing an infinite loop (React error #185).
    // Reference-counted: several mounted components can request the same feature
    // (e.g. StudentDashboard + StudentWelcome both need 'results'). The feature stays
    // active until the LAST requester releases it, instead of being dropped by the first.
    const featureRefCounts = React.useRef(new Map());
    const requireFeature = React.useCallback((feature) => {
        const counts = featureRefCounts.current;
        const nextCount = (counts.get(feature) || 0) + 1;
        counts.set(feature, nextCount);
        if (nextCount === 1) {
            setActiveFeatures(prev => {
                if (prev.has(feature)) return prev;
                const next = new Set(prev);
                next.add(feature);
                return next;
            });
        }

        let released = false;
        return () => {
            if (released) return;
            released = true;
            const remaining = (counts.get(feature) || 0) - 1;
            if (remaining > 0) {
                counts.set(feature, remaining);
                return;
            }
            counts.delete(feature);
            setActiveFeatures(prev => {
                if (!prev.has(feature)) return prev;
                const next = new Set(prev);
                next.delete(feature);
                return next;
            });
        };
    }, []); // stable - setActiveFeatures from useState is always stable

    // --- Firestore Listeners ---
    
    // Helper to subscribe to a collection with custom query constraints
    // IMPORTANT: The error handler is critical — without it, one failing query
    // (e.g. a missing Firestore composite index) silently crashes the entire
    // useEffect and breaks ALL subscriptions for the user, not just the one that failed.
    const getCount = React.useCallback(async (collectionName, ...constraints) => {
        try {
            const q = query(collection(db, collectionName), ...constraints);
            const snap = await getCountFromServer(q);
            return snap.data().count;
        } catch (error) {
            console.error(`[DataContext] Error getting count for ${collectionName}:`, error);
            return 0;
        }
    }, [db]);

    // One-time fetch: use for admin-managed reference data (settings, templates) that
    // rarely changes. Avoids paying re-read costs whenever any user writes to the collection.
    // Mutations to these collections must keep local state in sync (optimistic update).
    const loadOnce = async (collectionName, setState, ...constraints) => {
        try {
            const q = constraints.length > 0
                ? query(collection(db, collectionName), ...constraints)
                : collection(db, collectionName);
            const snap = await getDocs(q);
            setState(snap.docs.map(d => ({ ...d.data(), id: d.id })));
        } catch (error) {
            console.error(`[DataContext] One-time load failed for '${collectionName}':`, error.message);
        }
    };

    // --- Session primitives ---
    // Listeners key on these plain values, never on the `currentUser` object. Previously the
    // whole listener effect depended on `currentUser` + `activeFeatures`, so any page that
    // called requireFeature(), or any write to the user's own doc (e.g. activeExamSession),
    // tore down and re-created ~20 listeners and re-billed a full read of every collection.
    const uid = currentUser?.id || null;
    const role = currentUser?.role || null;
    const cid = currentUser?.classId || null;
    const isStudent = role === 'student' && !!uid;
    const isMentor = role === 'mentor' && !!uid;
    const isStaff = role === 'admin' || role === 'superadmin' || role === 'office';
    const isAdminRole = role === 'admin' || role === 'superadmin';

    const rawAssigned = isMentor ? (currentUser.assignedClassIds || (cid ? [cid] : [])) : [];
    const assignedKey = (Array.isArray(rawAssigned) ? rawAssigned : [rawAssigned]).filter(Boolean).join(',');
    const assignedClassIds = React.useMemo(() => (assignedKey ? assignedKey.split(',') : []), [assignedKey]);
    const hasAssigned = isMentor && assignedClassIds.length > 0;

    // Stable signature of the classes collection (id + name only). Used to derive a student's
    // batch class IDs (classes that share the same name) without re-subscribing on every
    // classes snapshot (a new array reference arrives on every emission).
    const classesKey = React.useMemo(
        () => classes.map(c => `${c.id}:${c.name}`).sort().join('|'),
        [classes]
    );

    const batchKey = React.useMemo(() => {
        if (!isStudent || !cid) return '';
        const myClassDoc = classes.find(c => c.id === cid);
        const ids = myClassDoc ? classes.filter(c => c.name === myClassDoc.name).map(c => c.id).slice(0, 30) : [cid];
        return ids.join(',');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isStudent, cid, classesKey]);
    const batchClassIds = React.useMemo(() => (batchKey ? batchKey.split(',') : []), [batchKey]);

    const studentClassName = React.useMemo(
        () => (isStudent ? classes.find(c => c.id === cid)?.name || '' : ''),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [isStudent, cid, classesKey]
    );

    const has = (feature) => activeFeatures.has(feature);
    const col = (name) => collection(db, name);

    // 1. Global / Lightweight Subscriptions (scoped by role)
    useLiveQuery('classes', () => col('classes'), setClasses);
    useLiveQuery('subjects', () => col('subjects'), setSubjects);
    // Mentors are needed on the login page (mentor credential check) and by every role.
    useLiveQuery('mentors', () => col('mentors'), (data) => { setMentors(data); setAllMentors(data); });
    useLiveQuery('classFeatureFlags', () => col('classFeatureFlags'), setClassFeatureFlags);
    useLiveQuery(
        isStudent ? (cid ? `liveClasses|s|${cid}` : null) : 'liveClasses',
        () => (isStudent ? query(col('liveClasses'), where('classId', '==', cid)) : col('liveClasses')),
        setLiveClasses
    );
    // Syllabus data is only used by mentor LogBook and admin syllabus screens.
    useLiveQuery(isStudent ? null : 'syllabi', () => col('syllabi'), setSyllabi);
    useLiveQuery(isStudent ? null : 'syllabusStatus', () => col('syllabusStatus'), setSyllabusStatuses);
    useLiveQuery(
        isStudent ? (cid ? `substitutionRequests|s|${cid}` : null) : 'substitutionRequests',
        () => (isStudent ? query(col('substitutionRequests'), where('classId', '==', cid)) : col('substitutionRequests')),
        setSubstitutionRequests
    );
    useLiveQuery(
        isStudent ? (cid ? `starConfigs|s|${cid}` : null) : 'starConfigs',
        () => (isStudent ? query(col('starConfigs'), where('classId', '==', cid)) : col('starConfigs')),
        setStarConfigs
    );
    useLiveQuery(uid ? 'studentEvaluationTemplates' : null, () => col('studentEvaluationTemplates'), setStudentEvaluationTemplates);
    useLiveQuery(uid ? 'parentFeedbackTemplates' : null, () => col('parentFeedbackTemplates'), setParentFeedbackTemplates);
    // Fees: office/admin see everything; a student only needs their own structure + payments.
    useLiveQuery(
        isStaff ? 'feeStructures' : (isStudent ? `feeStructures|s|${uid}|${cid || ''}` : null),
        () => (isStaff
            ? col('feeStructures')
            : query(col('feeStructures'), where(documentId(), 'in', [uid, cid].filter(Boolean)))),
        setFeeStructures
    );
    useLiveQuery(
        isStaff ? 'feePayments' : (isStudent ? `feePayments|s|${uid}` : null),
        () => (isStaff ? col('feePayments') : query(col('feePayments'), where('studentId', '==', uid))),
        setFeePayments
    );
    useLiveQuery(isMentor || isStaff ? 'classEssentials' : null, () => col('classEssentials'), setClassEssentials);
    // Students load exam questions only while an exam screen is open, and only for their own class
    // (plain/Batch questions are keyed by class name or id; 'Specific' ones list target divisions).
    useLiveQuery(
        isStudent
            ? (cid && has('questions') ? `questions|s|${cid}|${studentClassName}` : null)
            : (uid ? 'questions' : null),
        () => (isStudent
            ? query(col('questions'), where('classId', 'in', [cid, studentClassName].filter(Boolean)))
            : col('questions')),
        isStudent ? setStudentClassQuestions : setQuestions
    );
    useLiveQuery(
        isStudent && cid && has('questions') ? `questions|s|targeted|${cid}` : null,
        () => query(col('questions'), where('targetDivisions', 'array-contains', cid)),
        setStudentTargetedQuestions
    );

    // Personal mentor settings: only the mentor's own document.
    useEffect(() => {
        if (!isMentor) {
            setMentorSettings({ sidebarOrder: [] });
            return undefined;
        }
        return onSnapshot(doc(db, 'mentorSettings', uid),
            (snap) => {
                const personal = snap.exists() ? { ...snap.data(), id: snap.id } : null;
                setMentorSettings(personal || { sidebarOrder: [] });
            },
            (error) => console.error("[DataContext] Subscription failed for 'mentorSettings':", error.message)
        );
    }, [isMentor, uid]);

    useEffect(() => {
        // Reference data — rarely changes, real-time sync is wasteful for 2k users.
        // Mutations on these collections refresh local state via their action functions below.
        loadOnce('chatSettings', setChatSettings);
        loadOnce('specialPrayers', setSpecialPrayers);
        loadOnce('examSettings', setExamSettings);

        const settingsUnsub = onSnapshot(collection(db, 'settings'), (snapshot) => {
            snapshot.docs.forEach(doc => {
                if (doc.id === 'institution') setInstitutionSettings(doc.data());
                if (doc.id === 'admin') setAdminCredentials(doc.data());
                if (doc.id === 'superadmin') setSuperAdminCredentials(doc.data());
                if (doc.id === 'studentFeatures') setStudentFeatureFlags(doc.data());
                if (doc.id === 'mentorFeatures') setMentorFeatureFlags(doc.data());
                if (doc.id === 'system') {
                    const latest = doc.data().latestVersion || 0;
                    if (latest > appVersion) {
                        setIsUpdateAvailable(true);
                    }
                }
                if (doc.id === 'studentStatuses') {
                    const list = doc.data().list || [];
                    setStudentStatuses(list.includes('Inactive') ? list : (list.length > 0 ? [...list, 'Inactive'] : ['Active', 'Inactive', 'Viva pending', 'Exam pending', 'Payment Pending', 'Suspended', 'Dismissed']));
                }
                if (doc.id === 'attendanceLogs') {
                    setAttendanceLogsReady(doc.data().ready === true);
                }
                if (doc.id === 'leaderboard') {
                    setLeaderboardSettings(prev => ({ ...prev, ...doc.data() }));
                }
            });
        });

        setIsDataLoaded(true);
        return () => {
            settingsUnsub();
        };
    }, []);

    useEffect(() => {
        // Totals are only displayed on staff screens (InstitutionDirectory / admin dashboards).
        // Skipping them for students and the login page avoids ~3 aggregation queries per app open.
        if (!role || role === 'student') return;

        // High-efficiency one-time count fetch (Costs 1 read per 1,000 docs)
        const fetchCounts = async () => {
            try {
                const studentsSnap = await getCountFromServer(query(collection(db, 'students'), where('status', '==', 'Active')));
                const mentorsSnap = await getCountFromServer(collection(db, 'mentors'));
                const classesSnap = await getCountFromServer(collection(db, 'classes'));
                
                setTotalCounts({
                    students: studentsSnap.data().count,
                    mentors: mentorsSnap.data().count,
                    classes: classesSnap.data().count
                });
            } catch (error) {
                console.error("[DataContext] Error fetching total counts:", error);
            }
        };

        fetchCounts();
    }, [role]);

    // 2. User-Specific / Heavy Subscriptions (Filtered for Performance)
    // Each listener re-attaches only when its own inputs change (see useLiveQuery).
    useEffect(() => {
        if (!currentUser) {
            // Clear specific data on logout
            setAttendance([]);
            setStudents([]);
            setAllStudents([]);
            setResults([]);
            setPrayerRecords([]);
            setQuranRecitations([]);
            setClassQuranProgress([]);
            setSunnahRecitations([]);
            setChatClassMessages([]);
            setChatDirectMessages([]);
            setChatSentMessages([]);
            setUnreadChats([]);
            setGameProgress([]);
        }
    }, [currentUser]);

    // Per-role key helper: returns the key for the current role, or null (listener off).
    const roleKey = (name, { student, mentor, staff } = {}) => {
        if (isStudent && student) return `${name}|s|${uid}|${student === true ? '' : student}`;
        if (hasAssigned && mentor) return `${name}|m|${uid}|${assignedKey}|${mentor === true ? '' : mentor}`;
        if (isStaff && staff) return `${name}|a|${staff === true ? '' : staff}`;
        return null;
    };
    const byRole = (forStudent, forMentor, forStaff) => () => (
        isStudent ? forStudent() : (isMentor ? forMentor() : forStaff())
    );

    useLiveQuery(
        roleKey('exams', { student: true, mentor: true, staff: true }),
        () => col('exams'),
        setExams
    );
    useLiveQuery(
        roleKey('activities', { student: cid || false, mentor: true, staff: true }),
        byRole(
            () => query(col('activities'), where('classId', '==', cid)),
            () => query(col('activities'), where('classId', 'in', assignedClassIds)),
            () => col('activities')
        ),
        setActivities
    );
    useLiveQuery(
        roleKey('chatMessages', { student: cid || false, mentor: true, staff: true }),
        byRole(
            () => query(col('chatMessages'), where('classId', '==', cid), limit(150)),
            () => query(col('chatMessages'), where('classId', 'in', assignedClassIds), limit(200)),
            () => query(col('chatMessages'), orderBy('timestamp', 'desc'), limit(200))
        ),
        setChatClassMessages
    );
    // Direct messages TO / FROM a student (mentor→student DMs are stored without classId)
    useLiveQuery(
        isStudent ? `chatDirect|${uid}` : null,
        () => query(col('chatMessages'), where('receiverId', '==', uid), limit(150)),
        setChatDirectMessages
    );
    useLiveQuery(
        isStudent ? `chatSent|${uid}` : null,
        () => query(col('chatMessages'), where('senderId', '==', uid), limit(150)),
        setChatSentMessages
    );
    useLiveQuery(
        isStudent || isMentor ? `unreadChats|${uid}` : (isStaff ? 'unreadChats|admin' : null),
        () => query(col('chatMessages'), where('receiverId', '==', isStaff ? 'admin' : uid), where('isRead', '==', false)),
        setUnreadChats
    );

    // Notifications. Students used to receive every class's 'specific_class' notification
    // (e.g. each class's daily "Attendance Recorded"), and every readBy update on those docs
    // was re-billed to every online student. Students now only listen to broadcast
    // notifications, their own class's notifications, and ones addressed to them.
    useLiveQuery(
        isStudent ? `notif|broadcast|${uid}` : (isMentor ? `notif|mentor|${uid}` : (isStaff ? 'notif|admin' : null)),
        () => (isStudent
            ? query(col('notifications'), where('audience', 'in', ['students', 'all']), limit(100))
            : query(col('notifications'), orderBy('createdAt', 'desc'), limit(isStaff ? 200 : 100))),
        setNotifMain
    );
    useLiveQuery(
        isStudent && cid ? `notif|class|${cid}` : null,
        () => query(col('notifications'), where('audience', '==', 'specific_class'), where('classId', '==', cid), limit(100)),
        setNotifClass
    );
    useLiveQuery(
        isStudent ? `notif|specific|${uid}` : null,
        () => query(col('notifications'), where('audience', '==', 'specific_student'), where('targetId', '==', uid), limit(50)),
        setNotifSpecific
    );

    useLiveQuery(
        roleKey('starDeclarations', { student: cid || false, mentor: true }),
        byRole(
            () => query(col('starDeclarations'), where('classId', '==', cid)),
            () => query(col('starDeclarations'), where('classId', 'in', assignedClassIds)),
            () => col('starDeclarations')
        ),
        setStarDeclarations
    );
    useLiveQuery(
        roleKey('classPerformances', { student: cid || false, mentor: true }),
        byRole(
            () => query(col('classPerformances'), where('classId', '==', cid)),
            () => query(col('classPerformances'), where('classId', 'in', assignedClassIds)),
            () => col('classPerformances')
        ),
        setClassPerformances
    );
    useLiveQuery(
        roleKey('gameProgress', { student: cid || false, mentor: true, staff: true }),
        byRole(
            () => query(col('gameProgress'), where('classId', '==', cid)),
            () => query(col('gameProgress'), where('classId', 'in', assignedClassIds)),
            () => col('gameProgress')
        ),
        setGameProgress
    );
    useLiveQuery(
        roleKey('students', { student: batchKey || false, mentor: true, staff: true }),
        byRole(
            () => query(col('students'), where('classId', 'in', batchClassIds)),
            () => query(col('students'), where('classId', 'in', assignedClassIds)),
            () => col('students')
        ),
        isStaff ? (data) => { setStudents(data); setAllStudents(data); } : setStudents
    );
    // Mentor directory buffers (paginated)
    useLiveQuery(
        isMentor ? `allStudents|${allStudentsLimit}` : null,
        () => query(col('students'), orderBy('name'), limit(allStudentsLimit)),
        setAllStudents
    );
    useLiveQuery(
        isMentor ? `allClasses|${allClassesLimit}` : (isStaff ? 'allClasses|admin' : null),
        () => (isMentor ? query(col('classes'), orderBy('name'), limit(allClassesLimit)) : col('classes')),
        setAllClasses
    );
    useLiveQuery(
        roleKey('studentEvaluations', { student: true, mentor: true, staff: true }),
        byRole(
            () => query(col('studentEvaluations'), where('studentId', '==', uid), where('status', '==', 'Published')),
            () => query(col('studentEvaluations'), where('classId', 'in', assignedClassIds)),
            () => col('studentEvaluations')
        ),
        setStudentEvaluations
    );
    useLiveQuery(
        roleKey('parentFeedbacks', { student: true, staff: true }),
        () => (isStudent ? query(col('parentFeedbacks'), where('studentId', '==', uid)) : col('parentFeedbacks')),
        setParentFeedbacks
    );
    useLiveQuery(
        roleKey('feedbackSettings', { student: cid || false, mentor: true, staff: true }),
        byRole(
            () => query(col('feedbackSettings'), where('classId', '==', cid)),
            () => query(col('feedbackSettings'), where('classId', 'in', assignedClassIds)),
            () => col('feedbackSettings')
        ),
        setFeedbackSettings
    );
    useLiveQuery(
        roleKey('leaveRequests', { student: true, mentor: true }),
        byRole(
            () => query(col('leaveRequests'), where('studentId', '==', uid)),
            () => query(col('leaveRequests'), where('classId', 'in', assignedClassIds.slice(0, 30))),
            () => col('leaveRequests')
        ),
        setLeaveRequests
    );

    // --- On-Demand Heavy Data (only while a screen has called requireFeature) ---
    const studentAttendanceLimit = has('star') ? Math.max(5000, attendanceLimit) : attendanceLimit;
    const mentorAttendanceLimit = (has('attendance') || has('star')) ? Math.max(5000, attendanceLimit) : attendanceLimit;
    const staffAttendanceLimit = (has('evaluation') || has('star')) ? Math.max(5000, attendanceLimit) : attendanceLimit;
    // Students and mentors read per-student attendance logs once they are ready (1 read per
    // student instead of 1 per record); admins keep the raw query.
    const useAttendanceLogs = attendanceLogsReady && (isStudent || hasAssigned);
    useLiveQuery(
        has('attendance') && !useAttendanceLogs
            ? roleKey('attendance', { student: studentAttendanceLimit, mentor: mentorAttendanceLimit, staff: staffAttendanceLimit })
            : null,
        byRole(
            () => query(col('attendance'), where('studentId', '==', uid), orderBy('date', 'desc'), limit(studentAttendanceLimit)),
            () => query(col('attendance'), where('classId', 'in', assignedClassIds), orderBy('date', 'desc'), limit(mentorAttendanceLimit)),
            () => query(col('attendance'), orderBy('date', 'desc'), limit(staffAttendanceLimit))
        ),
        setAttendance
    );
    useLiveQuery(
        has('attendance') && useAttendanceLogs ? roleKey('attendanceLogs', { student: true, mentor: true }) : null,
        () => (isStudent
            ? query(col('attendanceLogs'), where(documentId(), '==', uid))
            : query(col('attendanceLogs'), where('classIds', 'array-contains-any', assignedClassIds))),
        setAttendanceLogDocs
    );

    // Same records, filter, order (date desc) and limit as the raw attendance queries above.
    const attendanceFromLogs = React.useMemo(() => {
        if (!useAttendanceLogs) return null;
        const inScope = isStudent
            ? (r) => r.studentId === uid
            : (r) => assignedClassIds.includes(r.classId);
        const byId = new Map();
        attendanceLogDocs.forEach(logDoc => flattenAttendanceLog(logDoc).forEach(r => {
            if (inScope(r)) byId.set(r.id, r);
        }));
        Object.entries(attendanceOverlay).forEach(([id, r]) => {
            if (r === null) byId.delete(id);
            else if (inScope(r)) byId.set(id, r);
        });
        const lim = isStudent ? studentAttendanceLimit : mentorAttendanceLimit;
        return Array.from(byId.values())
            .filter(r => r.date !== undefined)
            .sort((a, b) => {
                if (a.date !== b.date) return a.date < b.date ? 1 : -1;
                return a.id < b.id ? 1 : -1;
            })
            .slice(0, lim);
    }, [useAttendanceLogs, isStudent, uid, assignedClassIds, attendanceLogDocs, attendanceOverlay, studentAttendanceLimit, mentorAttendanceLimit]);
    const attendance = attendanceFromLogs || rawAttendance;

    // Drop optimistic entries once the synced logs reflect them
    useEffect(() => {
        const ids = Object.keys(attendanceOverlay);
        if (ids.length === 0) return;
        const logged = new Map();
        attendanceLogDocs.forEach(logDoc => Object.entries(logDoc.records || {}).forEach(([id, r]) => logged.set(id, r)));
        const settled = ids.filter(id => {
            const o = attendanceOverlay[id];
            const l = logged.get(id);
            return o === null ? !l : (l && l.status === o.status && l.classId === o.classId && l.date === o.date);
        });
        if (settled.length === 0) return;
        setAttendanceOverlay(prev => {
            const next = { ...prev };
            settled.forEach(id => { delete next[id]; });
            return next;
        });
    }, [attendanceLogDocs, attendanceOverlay]);
    const overlayAttendanceWrites = (entries) => {
        if (!useAttendanceLogs || Object.keys(entries).length === 0) return;
        setAttendanceOverlay(prev => ({ ...prev, ...entries }));
        // Safety net: never mask the synced data for long (e.g. if another user edits the same record)
        setTimeout(() => {
            setAttendanceOverlay(prev => {
                let changed = false;
                const next = { ...prev };
                Object.keys(entries).forEach(id => {
                    if (id in next && next[id] === entries[id]) {
                        delete next[id];
                        changed = true;
                    }
                });
                return changed ? next : prev;
            });
        }, 120000);
    };
    // Students: dashboard/home/exam screens only use their OWN results; the whole batch is
    // loaded only while Report Card / Leaderboard (which compute class ranks) are open.
    const studentBatchResults = has('resultsBatch') && !!batchKey;
    useLiveQuery(
        has('results') || (isStudent && has('resultsBatch'))
            ? roleKey('results', {
                student: studentBatchResults ? `batch|${batchKey}|${resultsLimit}` : `own|${resultsLimit}`,
                mentor: resultsLimit,
                staff: resultsLimit
            })
            : null,
        byRole(
            () => (studentBatchResults
                ? query(col('results'), where('classId', 'in', batchClassIds), limit(resultsLimit))
                : query(col('results'), where('studentId', '==', uid), limit(resultsLimit))),
            () => query(col('results'), where('classId', 'in', assignedClassIds), limit(resultsLimit)),
            () => query(col('results'), limit(resultsLimit))
        ),
        setResults
    );
    useLiveQuery(
        has('prayer') ? roleKey('prayerRecords', { student: true, mentor: true }) : null,
        byRole(
            () => query(col('prayerRecords'), where('studentId', '==', uid)),
            () => query(col('prayerRecords'), where('classId', 'in', assignedClassIds)),
            () => col('prayerRecords')
        ),
        setPrayerRecords
    );
    useLiveQuery(
        has('quran') ? roleKey('quranRecitations', { student: true, mentor: true, staff: true }) : null,
        byRole(
            () => query(col('quranRecitations'), where('studentId', '==', uid)),
            () => query(col('quranRecitations'), where('classId', 'in', assignedClassIds)),
            () => query(col('quranRecitations'), limit(5000))
        ),
        setQuranRecitations
    );
    // 'quranProgress' loads only this small collection (1 doc per student); 'quran' also loads
    // the daily recitation records above.
    useLiveQuery(
        has('quran') || has('quranProgress') ? roleKey('quranProgress', { student: true, mentor: true }) : null,
        byRole(
            () => query(col('quranProgress'), where('studentId', '==', uid)),
            () => query(col('quranProgress'), where('classId', 'in', assignedClassIds)),
            () => col('quranProgress')
        ),
        (data) => { setQuranProgress(data); setQuranProgressLoadedFor(uid); }
    );
    // Class ranking on the student's Ramadan > Quran tab: 1 doc per classmate, only while it is open.
    // The student's own query above stays, as it also finds their older docs saved without this classId.
    useLiveQuery(
        isStudent && cid && has('quranProgress') ? `quranProgress|class|${cid}` : null,
        () => query(col('quranProgress'), where('classId', '==', cid)),
        setClassQuranProgress
    );
    useLiveQuery(
        has('sunnah') ? roleKey('sunnahRecitations', { student: true, mentor: true, staff: true }) : null,
        byRole(
            () => query(col('sunnahRecitations'), where('studentId', '==', uid)),
            () => query(col('sunnahRecitations'), where('classId', 'in', assignedClassIds)),
            () => query(col('sunnahRecitations'), limit(5000))
        ),
        setSunnahRecitations
    );
    useLiveQuery(
        has('sunnah') ? roleKey('sunnahSettings', { student: cid || false, mentor: true, staff: true }) : null,
        () => (isStudent ? query(col('sunnahSettings'), where('id', '==', cid)) : col('sunnahSettings')),
        setSunnahSettings
    );
    useLiveQuery(
        has('activities') ? roleKey('activitySubmissions', { student: cid || 'none', mentor: true, staff: true }) : null,
        byRole(
            // Include '' to catch legacy submissions whose classId was written as empty.
            () => query(col('activitySubmissions'), where('classId', 'in', cid ? [cid, ''] : [''])),
            () => query(col('activitySubmissions'), where('classId', 'in', [...assignedClassIds, ''])),
            () => col('activitySubmissions')
        ),
        setActivitySubmissions
    );
    useLiveQuery(
        has('activities') ? roleKey('studentResponses', { student: resultsLimit, mentor: resultsLimit }) : null,
        byRole(
            () => query(col('studentResponses'), where('studentId', '==', uid), limit(resultsLimit)),
            () => query(col('studentResponses'), where('classId', 'in', assignedClassIds), limit(resultsLimit)),
            () => col('studentResponses')
        ),
        setStudentResponses
    );
    useLiveQuery(
        has('ramadan') ? roleKey('ramadanLogs', { student: cid || false, mentor: true }) : null,
        byRole(
            () => query(col('ramadanLogs'), where('classId', '==', cid)),
            () => query(col('ramadanLogs'), where('classId', 'in', assignedClassIds)),
            () => col('ramadanLogs')
        ),
        setRamadanLogs
    );

    // --- Mentor-only ---
    useLiveQuery(isMentor ? `mentorTasks|${uid}` : null, () => query(col('mentorTasks'), where('mentorId', '==', uid)), setMentorTasks);
    useLiveQuery(
        isMentor ? `evaluationForms|m|${uid}` : (isStaff ? 'evaluationForms' : null),
        () => col('evaluationForms'),
        isMentor
            // Show if (global visibility) OR (specifically shared) OR (created by current user)
            ? (data) => setEvaluationForms(data.filter(form => {
                if (form.sharingType === 'all') return true;
                if (form.creatorId === uid) return true;
                if (form.sharedMentorIds?.includes(uid)) return true;
                return false;
            }))
            : setEvaluationForms
    );
    useLiveQuery(
        isMentor ? `evaluationSubmissions|${uid}` : (isStaff ? 'evaluationSubmissions' : null),
        () => (isMentor ? query(col('evaluationSubmissions'), where('mentorId', '==', uid)) : col('evaluationSubmissions')),
        setEvaluationSubmissions
    );
    useLiveQuery(isMentor ? `questionSuggestions|${uid}` : null, () => query(col('questionSuggestions'), where('receiverId', '==', uid)), setQuestionSuggestions);
    // Mentor needs to see their own admission requests for the request history panel
    useLiveQuery(
        isMentor ? `admissionRequests|${uid}` : (isStaff ? 'admissionRequests' : null),
        () => (isMentor ? query(col('admissionRequests'), where('mentorId', '==', uid)) : col('admissionRequests')),
        setAdmissionRequests
    );
    useLiveQuery(isMentor || isStaff ? 'leaderboardRules' : null, () => col('leaderboardRules'), setLeaderboardRules);
    useLiveQuery(isMentor || isStaff ? 'leaderboardCompletions' : null, () => col('leaderboardCompletions'), setLeaderboardCompletions);
    useLiveQuery(isStaff ? 'adminRequests' : null, () => col('adminRequests'), setAdminRequests);

    // Log Pagination
    // NOTE: where('classId') + orderBy('timestamp') requires a Firestore composite index.
    // We use where-only queries and sort client-side to avoid this requirement.
    const logsLimit = has('logs') ? Math.max(2000, logLimit) : logLimit;
    useLiveQuery(
        isStudent && cid ? `logEntries|s|${cid}`
            : (hasAssigned ? `logEntries|m|${assignedKey}`
                : (isAdminRole ? `logEntries|a|${logsLimit}` : null)),
        () => (isStudent
            ? query(col('logEntries'), where('classId', '==', cid))
            : (isMentor
                ? query(col('logEntries'), where('classId', 'in', assignedClassIds))
                : query(col('logEntries'), orderBy('timestamp', 'desc'), limit(logsLimit)))),
        (data) => setLogEntries([...data].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)))
    );
    useEffect(() => {
        if (!currentUser || (isMentor && !hasAssigned)) setLogEntries([]);
    }, [currentUser, isMentor, hasAssigned]);

    // Derived: merged chat + notification streams (same shape as before)
    const chatMessages = React.useMemo(() => {
        if (chatDirectMessages.length === 0 && chatSentMessages.length === 0) return chatClassMessages;
        const seen = new Set();
        const merged = [];
        [chatClassMessages, chatDirectMessages, chatSentMessages].forEach(list => list.forEach(m => {
            if (seen.has(m.id)) return;
            seen.add(m.id);
            merged.push(m);
        }));
        return merged;
    }, [chatClassMessages, chatDirectMessages, chatSentMessages]);

    const notifications = React.useMemo(() => {
        const map = new Map();
        [notifMain, notifClass, notifSpecific].forEach(list => list.forEach(n => map.set(n.id, n)));
        const merged = Array.from(map.values());
        const overlayIds = Object.keys(notifOverlay);
        if (overlayIds.length === 0) return merged;
        const addUser = (arr, users) => {
            const base = arr || [];
            const missing = users.filter(u => !base.includes(u));
            return missing.length > 0 ? [...base, ...missing] : base;
        };
        return merged.map(n => {
            const o = notifOverlay[n.id];
            if (!o) return n;
            return {
                ...n,
                readBy: addUser(n.readBy, o.readBy || []),
                dismissedBy: o.dismissedBy ? addUser(n.dismissedBy, o.dismissedBy) : n.dismissedBy
            };
        });
    }, [notifMain, notifClass, notifSpecific, notifOverlay]);

    const questions = React.useMemo(() => {
        if (!isStudent) return allQuestions;
        if (studentTargetedQuestions.length === 0) return studentClassQuestions;
        const map = new Map();
        [...studentClassQuestions, ...studentTargetedQuestions].forEach(q => map.set(q.id, q));
        return Array.from(map.values());
    }, [isStudent, allQuestions, studentClassQuestions, studentTargetedQuestions]);

    /*
    useEffect(() => {
        if (!currentUser) return;
        const source = currentUser.role === 'mentor' ? mentors : (currentUser.role === 'student' ? students : []);
        const fresh = source.find(u => u.id === currentUser.id);
        if (fresh) {
            // Deep check for changes that affect the session
            const hasChanged = fresh.name !== currentUser.name || 
                               fresh.signature !== currentUser.signature || 
                               fresh.classId !== currentUser.classId ||
                               JSON.stringify(fresh.assignedClassIds) !== JSON.stringify(currentUser.assignedClassIds);
            
            if (hasChanged) {
                setCurrentUser(prev => ({ ...prev, ...fresh }));
            }
        }
    }, [mentors, students, currentUser?.id]);
    */

    // --- Helper Logic for Notifications (defined early for scope) ---
    const addNotification = async (notif) => {
        await addDoc(collection(db, 'notifications'), {
            ...notif,
            readBy: [],
            createdAt: new Date().toISOString()
        });
    };

    const markNotificationAsRead = async (notificationId, userId) => {
        if (!notificationId || !userId) return;
        setNotifOverlay(prev => {
            const current = prev[notificationId] || {};
            if ((current.readBy || []).includes(userId)) return prev;
            return { ...prev, [notificationId]: { ...current, readBy: [...(current.readBy || []), userId] } };
        });
        try {
            await updateDoc(doc(db, 'notifications', notificationId), {
                readBy: arrayUnion(userId)
            });
        } catch (err) {
            console.error("Error marking notification as read:", err);
        }
    };

    const markNotificationAsDismissed = async (notificationId, userId) => {
        if (!notificationId || !userId) return;
        // 1. Optimistic local state update for instant UI feedback
        setNotifOverlay(prev => {
            const current = prev[notificationId] || {};
            const readBy = (current.readBy || []).includes(userId) ? (current.readBy || []) : [...(current.readBy || []), userId];
            const dismissedBy = (current.dismissedBy || []).includes(userId) ? (current.dismissedBy || []) : [...(current.dismissedBy || []), userId];
            return { ...prev, [notificationId]: { readBy, dismissedBy } };
        });

        // 2. Persist to Firestore atomically
        try {
            await updateDoc(doc(db, 'notifications', notificationId), {
                dismissedBy: arrayUnion(userId),
                readBy: arrayUnion(userId)
            });
        } catch (err) {
            console.error("Error updating notification dismissal in Firestore:", err);
        }
    };



    // --- Seeding Logic ---
    // Runs only for admins: previously every user (incl. ~2k students) re-read the whole
    // classes, settings and evaluationForms collections on every app open just to check
    // whether seeding was needed.
    const isAdminUser = currentUser?.role === 'admin' || currentUser?.role === 'superadmin';
    useEffect(() => {
        if (!isAdminUser) return;
        const checkAndSeed = async () => {
            try {
                // 1. Check classes to log initial connection
                const classesSnapshot = await getDocs(query(collection(db, 'classes'), limit(1)));
                if (classesSnapshot.empty) {
                    console.log("No classes found. App is ready for first class.");
                }

                // 2. Check and seed Settings individually
                // This prevents reverting to defaults if classes are empty but settings were already customized
                const institutionRef = doc(db, 'settings', 'institution');
                const instDoc = await getDocs(query(collection(db, 'settings')));
                
                // Helper to check if a specific doc ID exists in settings
                const hasSetting = (id) => instDoc.docs.some(d => d.id === id);

                // ONLY seed if the collection is truly empty 
                // This prevents accidental resets if the connection is slow
                if (instDoc.empty || !hasSetting('institution')) {
                    console.log("Initializing institution settings...");
                    await setDoc(institutionRef, {
                        name: 'Samastha E-Learning',
                        tagline: 'Realizing the real path',
                        academicYear: '2026-2027',
                        chiefMentor: 'OP Siraj Faizy',
                        favicon: '/favicon.png'
                    });
                } else {
                    // Force update if still showing old name
                    const currentInst = instDoc.docs.find(d => d.id === 'institution')?.data();
                    if (currentInst && (currentInst.name === 'Attendance Recorder' || currentInst.name === 'SMART MADRASA')) {
                        console.log("Applying branding migration...");
                        await setDoc(institutionRef, {
                            name: 'Samastha E-Learning',
                            tagline: 'Realizing the real path',
                            academicYear: '2026-2027',
                            chiefMentor: 'OP Siraj Faizy'
                        }, { merge: true });
                    }
                }

                if (!hasSetting('admin')) {
                    console.log("Initializing admin credentials...");
                    await setDoc(doc(db, 'settings', 'admin'), { username: 'adminsgm', password: 'GlobalAdmin' });
                }

                if (!hasSetting('mentorUI')) {
                    await setDoc(doc(db, 'settings', 'mentorUI'), { sidebarOrder: [] });
                }

                if (!hasSetting('studentStatuses')) {
                    await setDoc(doc(db, 'settings', 'studentStatuses'), { 
                        list: ['Active', 'Inactive', 'Viva pending', 'Exam pending', 'Payment Pending', 'Suspended', 'Dismissed'] 
                    });
                } else {
                    // MIGRATION: Ensure 'Inactive' is added to existing list
                    const statusDoc = instDoc.docs.find(d => d.id === 'studentStatuses');
                    const currentList = statusDoc?.data().list || [];
                    if (!currentList.includes('Inactive')) {
                        console.log("Migrating student statuses to include 'Inactive'...");
                        await updateDoc(doc(db, 'settings', 'studentStatuses'), {
                            list: [...currentList, 'Inactive']
                        });
                    }
                }

                // 3. Seed Default Evaluation Form if none exist
                const formsSnap = await getDocs(query(collection(db, 'evaluationForms'), limit(1)));
                if (formsSnap.empty) {
                    console.log("Seeding default evaluation form template...");
                    const defaultEvaluationForm = {
                        title: "Monthly Evaluation Form Template",
                        month: "April",
                        year: "2026",
                        status: "Draft",
                        createdAt: new Date().toISOString(),
                        sections: [
                            {
                                id: "sec1",
                                title: "Performance",
                                questions: [
                                    { id: "q1", type: "radio", label: "Syllabus Completion", options: ["Fully completed", "Partially completed"], required: true },
                                    { id: "q2", type: "radio", label: "Focus on Special Attention needed Students", options: ["Satisfied", "Not complete"], required: true },
                                    { id: "q3", type: "radio", label: "Personal Interaction with Students & Parents", options: ["Average", "Above Average"], required: true },
                                    { id: "q4", type: "radio", label: "Additional Innovation in LMA (this month)", options: ["Yes", "No"], required: true }
                                ]
                            },
                            {
                                id: "sec2",
                                title: "Self Reflection",
                                questions: [
                                    { id: "q5", type: "radio", label: "Issues/Challenges Solved This Month", options: ["Yes", "No"], required: true },
                                    { id: "qsafe5", type: "short_answer", label: "If yes, specify challenges solved:", required: false },
                                    { id: "q6", type: "radio", label: "Personal Difficulties Faced While Solving Challenges", options: ["Yes", "No"], required: true },
                                    { id: "qsafe6", type: "short_answer", label: "If yes, specify difficulties:", required: false },
                                    { id: "q7", type: "radio", label: "Mental Status While Handling Issues", options: ["Interesting / Motivating", "Stressful"], required: true }
                                ]
                            },
                            {
                                id: "sec3",
                                title: "Ratings",
                                questions: [
                                    { id: "q8", type: "rating", label: "Total KHI of the Month", min: 1, max: 10, required: true },
                                    { id: "q9", type: "rating", label: "Work Balance & Punctuality Rating", min: 1, max: 10, required: true },
                                    { id: "q10", type: "rating", label: "Support & Guidance Received from Higher Authority", min: 1, max: 10, required: true }
                                ]
                            },
                            {
                                id: "sec4",
                                title: "Suggestions",
                                questions: [
                                    { id: "q11", type: "paragraph", label: "Suggestions Related to Technical Area", required: false },
                                    { id: "q12", type: "paragraph", label: "Suggestions Related to Welfare and Emotional Security", required: false },
                                    { id: "q13", type: "file", label: "Attach Documents/Evidence (Optional)", required: false }
                                ]
                            }
                        ]
                    };
                    await addDoc(collection(db, 'evaluationForms'), defaultEvaluationForm);
                }
            } catch (error) {
                console.error("Seeding/Check error:", error);
            }
        };

        checkAndSeed();
    }, [isAdminUser]);


    // --- Auth Logic ---
    useEffect(() => {
        if (currentUser) safeLocalStorage.setItem('currentUser', JSON.stringify(currentUser));
        else safeLocalStorage.removeItem('currentUser');
    }, [currentUser]);

    const login = (user) => setCurrentUser(user);
    const logout = () => setCurrentUser(null);
    
    const impersonate = (targetUser) => {
        const impersonator = { ...currentUser };
        setCurrentUser({
            ...targetUser,
            isImpersonating: true,
            originalUser: impersonator
        });
    };

    const stopImpersonating = () => {
        if (currentUser?.isImpersonating && currentUser?.originalUser) {
            setCurrentUser(currentUser.originalUser);
        }
    };

    const validateAdmin = (username, password) => {
        return username === adminCredentials.username && password === adminCredentials.password;
    };

    const validateSuperAdmin = (username, password) => {
        return username === superAdminCredentials.username && password === superAdminCredentials.password;
    };


    // --- Actions ---
    // Helper to sync subjects when a class is added or its grade changes
    const syncSubjectsForClass = async (classId, gradeName) => {
        // Find existing subject templates from other classes of the same grade
        const existingSubjectsForGrade = subjects.filter(s => {
            const cls = classes.find(c => c.id === s.classId);
            return cls && cls.name === gradeName;
        });

        if (existingSubjectsForGrade.length === 0) return;

        // Group by name to get unique subject templates
        const uniqueTemplates = [...new Map(existingSubjectsForGrade.map(s => [s.name.toLowerCase(), s])).values()];
        
        const batch = writeBatch(db);
        let addedCount = 0;

        uniqueTemplates.forEach(template => {
            // Check if this class already has this subject
            const alreadyHas = subjects.some(s => s.classId === classId && s.name.toLowerCase() === template.name.toLowerCase());
            
            if (!alreadyHas) {
                const newSubRef = doc(collection(db, 'subjects'));
                batch.set(newSubRef, {
                    name: template.name,
                    classId: classId,
                    maxMarks: template.maxMarks || 100,
                    passMarks: template.passMarks || 40,
                    totalChapters: template.totalChapters || 0,
                    chapterData: template.chapterData || {},
                    isExamSubject: template.isExamSubject !== undefined ? template.isExamSubject : true,
                    isClassSubject: template.isClassSubject !== undefined ? template.isClassSubject : true
                });
                addedCount++;
            }
        });

        if (addedCount > 0) {
            await batch.commit();
            console.log(`Synced ${addedCount} subjects to new/updated class ${classId}`);
        }
    };

    // Bulk repair for all classes - finds missing subjects based on grade templates
    const repairAllSubjects = async () => {
        const gradeTemplates = {}; // { gradeName: [ {name, maxMarks, passMarks, ...} ] }

        // 1. Build templates from existing subjects
        subjects.forEach(s => {
            const cls = classes.find(c => c.id === s.classId);
            if (!cls) return;
            if (!gradeTemplates[cls.name]) gradeTemplates[cls.name] = new Map();
            
            // Use Map to keep the most "complete" template (priority to subjects with chapters or marks)
            const template = gradeTemplates[cls.name].get(s.name.toLowerCase());
            if (!template || ((s.totalChapters || 0) > (template.totalChapters || 0))) {
                gradeTemplates[cls.name].set(s.name.toLowerCase(), s);
            }
        });

        // 2. Scan all classes and add missing subjects
        const batch = writeBatch(db);
        let globalAddedCount = 0;

        classes.forEach(cls => {
            const templates = gradeTemplates[cls.name];
            if (!templates) return;

            templates.forEach(template => {
                const existingSubject = subjects.find(s => s.classId === cls.id && s.name.toLowerCase() === template.name.toLowerCase());
                if (!existingSubject) {
                    const newSubRef = doc(collection(db, 'subjects'));
                    batch.set(newSubRef, {
                        name: template.name,
                        classId: cls.id,
                        maxMarks: template.maxMarks || 100,
                        passMarks: template.passMarks || 40,
                        totalChapters: template.totalChapters || 0,
                        chapterData: template.chapterData || {},
                        isExamSubject: template.isExamSubject !== undefined ? template.isExamSubject : true,
                        isClassSubject: template.isClassSubject !== undefined ? template.isClassSubject : true
                    });
                    globalAddedCount++;
                } else {
                    // Sync chapterData if template has it but existing subject does not or is empty
                    const templateHasImages = Object.values(template.chapterData || {}).some(ch => ch.images && ch.images.length > 0);
                    const existingHasImages = Object.values(existingSubject.chapterData || {}).some(ch => ch.images && ch.images.length > 0);
                    
                    if (templateHasImages && !existingHasImages) {
                        const existingSubRef = doc(db, 'subjects', existingSubject.id);
                        batch.update(existingSubRef, {
                            chapterData: template.chapterData || {}
                        });
                        globalAddedCount++;
                    }
                }
            });
        });

        if (globalAddedCount > 0) {
            await batch.commit();
            return globalAddedCount;
        }
        return 0;
    };

    // Helper for adding/updating
    // Note: Firestore adds 'id' automatically on addDoc, but we want to return it properly or wait.
    // However, the listeners update the state.

    // Classes
    const addClass = async (cls) => {
        const docRef = await addDoc(collection(db, 'classes'), cls);
        await syncSubjectsForClass(docRef.id, cls.name);
        return docRef;
    };
    const updateClass = async (id, updated) => {
        const oldClass = classes.find(c => c.id === id);
        await updateDoc(doc(db, 'classes', id), updated);
        
        // If the grade name changed, trigger a re-sync
        if (updated.name && oldClass && updated.name !== oldClass.name) {
            await syncSubjectsForClass(id, updated.name);
        }
    };
    const performCascadingClassCleanup = (batch, id, currentMentors) => {
        // 1. Delete the main class document
        batch.delete(doc(db, 'classes', id));
        // 2. Cleanup orphaned Live Class config
        batch.delete(doc(db, 'liveClasses', id));
        // 3. Cleanup orphaned Class Feature Flags
        batch.delete(doc(db, 'classFeatureFlags', id));
        
        // 4. Cleanup mentor references
        currentMentors.forEach(mentor => {
            if (mentor.assignedClassIds && mentor.assignedClassIds.includes(id)) {
                const updatedIds = mentor.assignedClassIds.filter(classId => classId !== id);
                batch.update(doc(db, 'mentors', mentor.id), { assignedClassIds: updatedIds });
            }
        });
    };

    const deleteClass = async (id) => {
        const batch = writeBatch(db);
        performCascadingClassCleanup(batch, id, mentors);
        await batch.commit();
    };

    // Bulk delete (used in settings)
    const deleteClasses = async (ids) => {
        const batch = writeBatch(db);
        ids.forEach(id => performCascadingClassCleanup(batch, id, mentors));
        await batch.commit();
    };

    const transferStudentsAndBulkDeleteClass = async (sourceClassId, targetClassId, currentStudents) => {
        const batch = writeBatch(db);
        
        // 1. Transfer all relevant students
        const studentsToTransfer = currentStudents.filter(s => s.classId === sourceClassId);
        studentsToTransfer.forEach(student => {
            batch.update(doc(db, 'students', student.id), { classId: targetClassId });
        });

        // 2. Cascade delete the source class
        performCascadingClassCleanup(batch, sourceClassId, mentors);
        
        await batch.commit();
    };


    // Students
    const addStudent = async (student) => {
        const today = new Date().toISOString().split('T')[0];
        const normalized = { 
            ...student, 
            registerNo: student.registerNo?.trim().toUpperCase(),
            admissionDate: student.admissionDate || today,
            status: student.status || 'Active' 
        };
        return await addDoc(collection(db, 'students'), normalized);
    };

    const autoDetectStudentAdmissionDates = async () => {
        try {
            const attendanceSnap = await getDocs(collection(db, 'attendance'));
            const allAttendance = attendanceSnap.docs.map(d => d.data());
            
            const earliestDates = {};
            allAttendance.forEach(att => {
                if (!att.studentId || !att.date) return;
                const dStr = String(att.date).slice(0, 10);
                if (!earliestDates[att.studentId] || dStr < earliestDates[att.studentId]) {
                    earliestDates[att.studentId] = dStr;
                }
            });

            const today = new Date().toISOString().split('T')[0];
            const batch = writeBatch(db);
            let updatedCount = 0;

            students.forEach(student => {
                if (!student.admissionDate) {
                    const detectedDate = earliestDates[student.id] || today;
                    batch.update(doc(db, 'students', student.id), { admissionDate: detectedDate });
                    updatedCount++;
                }
            });

            if (updatedCount > 0) {
                await batch.commit();
            }
            return updatedCount;
        } catch (err) {
            console.error("Auto-detect admission dates error:", err);
            throw err;
        }
    };
    const updateStudent = async (id, data) => {
        const normalized = { ...data };
        if (normalized.registerNo) normalized.registerNo = normalized.registerNo.trim().toUpperCase();
        
        // Remove undefined fields to prevent Firestore errors
        Object.keys(normalized).forEach(key => {
            if (normalized[key] === undefined) {
                delete normalized[key];
            }
        });

        await updateDoc(doc(db, 'students', id), normalized);
        if (currentUser?.id === id) setCurrentUser(prev => ({ ...prev, ...normalized }));
    };
    const deleteStudent = async (id) => await deleteDoc(doc(db, 'students', id));
    const deleteStudents = async (ids) => {
        const batch = writeBatch(db);
        ids.forEach(id => batch.delete(doc(db, 'students', id)));
        await batch.commit();
    };

    const deleteAllStudents = async () => {
        const CHUNK_SIZE = 400;
        const chunks = [];
        for (let i = 0; i < students.length; i += CHUNK_SIZE) {
            chunks.push(students.slice(i, i + CHUNK_SIZE));
        }

        for (const chunk of chunks) {
            const batch = writeBatch(db);
            chunk.forEach(s => batch.delete(doc(db, 'students', s.id)));
            await batch.commit();
        }
    };

    // Mentors
    // Mentor photos/signatures are stored in Storage (URL in the doc) instead of inline base64,
    // because the mentors collection is listened to by every user.
    const MENTOR_IMAGE_FIELDS = ['profilePhoto', 'signature'];
    const addMentor = async (mentor) => await addDoc(collection(db, 'mentors'), await persistInlineImages(mentor, MENTOR_IMAGE_FIELDS, 'mentor-images'));
    const updateMentor = async (id, changes) => {
        const updated = await persistInlineImages(changes, MENTOR_IMAGE_FIELDS, 'mentor-images');
        await updateDoc(doc(db, 'mentors', id), updated);
        if (currentUser?.id === id) setCurrentUser(prev => ({ ...prev, ...updated }));
    };
    const deleteMentor = async (id) => await deleteDoc(doc(db, 'mentors', id));
    const deleteMentors = async (ids) => {
        const batch = writeBatch(db);
        ids.forEach(id => batch.delete(doc(db, 'mentors', id)));
        await batch.commit();
    };

    // Subjects
    const addSubject = async (subject) => await addDoc(collection(db, 'subjects'), subject);
    const updateSubject = async (id, updated) => await updateDoc(doc(db, 'subjects', id), updated);
    const deleteSubject = async (id) => await deleteDoc(doc(db, 'subjects', id));
    const deleteSubjects = async (ids) => {
        const batch = writeBatch(db);
        ids.forEach(id => batch.delete(doc(db, 'subjects', id)));
        await batch.commit();
    };

    // Class Essentials
    const addClassEssential = async (item) => {
        const payload = {
            ...item,
            createdAt: item.createdAt || new Date().toISOString()
        };
        const docRef = await addDoc(collection(db, 'classEssentials'), payload);
        return docRef;
    };

    const updateClassEssential = async (id, updated) => {
        await updateDoc(doc(db, 'classEssentials', id), {
            ...updated,
            updatedAt: new Date().toISOString()
        });
    };

    const deleteClassEssential = async (id, storagePath) => {
        await deleteDoc(doc(db, 'classEssentials', id));
        if (storagePath) {
            try {
                const { ref, deleteObject } = await import('firebase/storage');
                const fileRef = ref(storage, storagePath);
                await deleteObject(fileRef);
            } catch (err) {
                console.warn('[DataContext] Failed to delete file from storage:', err);
            }
        }
    };

    // Exams
    const addExam = async (exam) => {
        const docRef = await addDoc(collection(db, 'exams'), { ...exam, status: 'Draft', isActive: false });
        if (exam.status === 'Published') {
            await addNotification({
                title: 'New Exam Scheduled',
                message: `A new exam "${exam.name}" has been published. Please check your schedule.`,
                audience: exam.audience === 'class' ? 'specific_class' : 'students',
                classId: exam.classId || null,
                senderId: currentUser?.id || 'admin',
                senderName: currentUser?.name || 'Admin',
                senderRole: currentUser?.role || 'admin',
                type: 'exam'
            });
        }
        return docRef;
    };

    const updateExam = async (id, updated) => {
        const oldExam = exams.find(e => e.id === id);
        await updateDoc(doc(db, 'exams', id), updated);
        
        if (updated.status === 'Published' && oldExam?.status !== 'Published') {
            await addNotification({
                title: 'New Exam Published',
                message: `The exam "${updated.name || oldExam.name}" is now published. Please attend it at the scheduled time.`,
                audience: (updated.audience || oldExam.audience) === 'class' ? 'specific_class' : 'students',
                classId: updated.classId || oldExam.classId || null,
                senderId: currentUser?.id || 'admin',
                senderName: currentUser?.name || 'Admin',
                senderRole: currentUser?.role || 'admin',
                type: 'exam'
            });
        }
    };

    const deleteExam = async (id) => await deleteDoc(doc(db, 'exams', id));

    // Questions
    const addQuestion = async (q) => await addDoc(collection(db, 'questions'), await persistInlineImages(q, ['image'], 'question-images'));
    const deleteQuestion = async (id) => await deleteDoc(doc(db, 'questions', id));
    const updateQuestion = async (id, changes) => {
        const updated = await persistInlineImages(changes, ['image'], 'question-images');
        // Need oldQ for logic check? We can just update, and if critical fields change, trigger regrade.
        // For simplicity, we update first.
        const qRef = doc(db, 'questions', id);
        await updateDoc(qRef, updated);

        // Regrade logic - fetching fresh data to be safe or passing in
        if (updated.correctAnswer || updated.marks) {
            // Trigger regrade logic similar to before but async
            // Optimization: Maybe do this in a cloud function later? 
            // For now, client-side regrade is tricky with async state.
            // Let's rely on standard flow.
            // If the user needs regrading, we might need a dedicated button or manual trigger to avoid race conditions.
            // Or just update the local calculation logic when viewing results.
            console.log("Question updated. Regrading is complex in real-time sync. Recommended to re-submit.");
        }
    };

    // Results & Responses
    const submitExam = async (submission) => {
        const timestamp = new Date().toISOString();

        // Calculate Score locally before saving (optimistic)
        // Need to fetch questions for this exam/subject
        // This is tricky without synchronous access to 'questions'.
        // We use the current 'questions' state.

        let score = 0;
        const relevantQuestions = questions.filter(q =>
            (q.subjectId === submission.subjectName || q.subjectId === submission.subjectId) &&
            q.examId === submission.examId
        );

        relevantQuestions.forEach(q => {
            const studentAns = submission.answers[q.id];
            if (q.type === 'MCQ' && studentAns === q.correctAnswer) {
                score += Number(q.marks);
            }
        });

        // Save Response
        const newResponse = {
            ...submission,
            timestamp,
            status: 'Submitted',
            autoScore: score
        };

        // Remove old response if exists (Firestore doesn't have multi-field unique constraint easily)
        // We find the old doc ID first.
        const oldResp = studentResponses.find(r =>
            r.examId === submission.examId &&
            r.subjectId === submission.subjectId &&
            r.studentId === submission.studentId
        );
        if (oldResp && oldResp.id) await deleteDoc(doc(db, 'studentResponses', oldResp.id));
        await addDoc(collection(db, 'studentResponses'), newResponse);

        // Save Result
        const oldRes = results.find(r =>
            r.examId === submission.examId &&
            r.subjectId === submission.subjectId &&
            r.studentId === submission.studentId
        );
        const resultData = {
            examId: submission.examId,
            subjectId: submission.subjectId,
            studentId: submission.studentId,
            classId: submission.classId,
            marks: score,
            timestamp
        };
        if (oldRes && oldRes.id) await updateDoc(doc(db, 'results', oldRes.id), resultData);
        else await addDoc(collection(db, 'results'), resultData);
    };

    const recordResult = async (data) => {
        const timestamp = new Date().toISOString();
        const batch = writeBatch(db);

        data.records.forEach(r => {
            const matchingResults = results.filter(res => 
                res.examId === data.examId && 
                res.subjectId === data.subjectId && 
                res.studentId === r.studentId
            );
            
            const resultData = {
                examId: data.examId,
                subjectId: data.subjectId,
                studentId: r.studentId,
                classId: r.classId || matchingResults[0]?.classId, // ensure classId is preserved
                marks: r.marks,
                timestamp
            };

            if (matchingResults.length > 0) {
                // Update the first match
                const ref = doc(db, 'results', matchingResults[0].id);
                batch.update(ref, resultData);
                
                // Cleanup any duplicates that might have been created previously
                for (let i = 1; i < matchingResults.length; i++) {
                    const duplicateRef = doc(db, 'results', matchingResults[i].id);
                    batch.delete(duplicateRef);
                }
            } else {
                const docId = `${data.examId}_${data.subjectId}_${r.studentId}`;
                const ref = doc(db, 'results', docId);
                batch.set(ref, resultData);
            }
        });
        await batch.commit();
    };

    const deleteResultBatch = async (examId, subjectId, studentIds) => {
        const batch = writeBatch(db);
        const toDelete = results.filter(r => r.examId === examId && r.subjectId === subjectId && studentIds.includes(r.studentId));
        toDelete.forEach(r => batch.delete(doc(db, 'results', r.id)));
        await batch.commit();
    };

    const deleteExamResultsForClass = async (examId, studentIds) => {
        if (!studentIds || studentIds.length === 0) return;
        const batch = writeBatch(db);
        const toDelete = results.filter(r => r.examId === examId && studentIds.includes(r.studentId));
        toDelete.forEach(r => batch.delete(doc(db, 'results', r.id)));
        await batch.commit();
    };

    // Attendance
    const recordAttendance = async (record) => {
        const batch = writeBatch(db);
        (record.records || []).forEach(r => {
            // Composite ID: `${date}_${studentId}`
            const docId = `${record.date}_${r.studentId}`;
            const ref = doc(db, 'attendance', docId);
            batch.set(ref, {
                date: record.date,
                studentId: r.studentId,
                classId: record.classId, // Added missing field
                status: r.status,
                mentorId: record.mentorId,
                recordedAt: serverTimestamp()
            });
        });

        // If any students were left unmarked, delete their records for this date if previously saved
        if (record.unmarkedStudentIds && record.unmarkedStudentIds.length > 0) {
            record.unmarkedStudentIds.forEach(studentId => {
                const docId = `${record.date}_${studentId}`;
                const ref = doc(db, 'attendance', docId);
                batch.delete(ref);
            });
        }

        await batch.commit();

        const overlay = {};
        (record.records || []).forEach(r => {
            overlay[`${record.date}_${r.studentId}`] = {
                date: record.date,
                studentId: r.studentId,
                classId: record.classId,
                status: r.status,
                mentorId: record.mentorId
            };
        });
        (record.unmarkedStudentIds || []).forEach(studentId => { overlay[`${record.date}_${studentId}`] = null; });
        overlayAttendanceWrites(overlay);

        // Send a notification to the class
        const targetClassId = record.classId || (students.find(s => s.id === record.records[0]?.studentId))?.classId;
        
        if (targetClassId) {
            await addNotification({
                title: 'Attendance Recorded',
                message: `Your attendance for ${record.date} has been recorded.`,
                audience: 'specific_class',
                classId: targetClassId,
                senderId: record.mentorId,
                senderName: currentUser?.name || 'Mentor',
                senderRole: 'mentor',
                type: 'attendance'
            });
        }
    };

    const deleteAttendanceBatch = async (date, studentIds) => {
        const q = query(
            collection(db, 'attendance'),
            where('date', '==', date)
        );
        const snap = await getDocs(q);
        const batch = writeBatch(db);
        const overlay = {};
        snap.docs.forEach(d => {
            if (studentIds.includes(d.data().studentId)) {
                batch.delete(d.ref);
                overlay[d.id] = null;
            }
        });
        await batch.commit();
        overlayAttendanceWrites(overlay);
    };

    const deleteAttendanceRecord = async (date, studentId) => {
        const q = query(
            collection(db, 'attendance'), 
            where('date', '==', date), 
            where('studentId', '==', studentId)
        );
        const snap = await getDocs(q);
        const batch = writeBatch(db);
        const overlay = {};
        snap.docs.forEach(d => { batch.delete(d.ref); overlay[d.id] = null; });
        await batch.commit();
        overlayAttendanceWrites(overlay);
    };

    const deleteAllAttendanceForStudentIds = async (studentIds) => {
        const batch = writeBatch(db);
        const toDelete = attendance.filter(r => studentIds.includes(r.studentId));
        toDelete.forEach(r => batch.delete(doc(db, 'attendance', r.id)));
        await batch.commit();
        const overlay = {};
        toDelete.forEach(r => { overlay[r.id] = null; });
        overlayAttendanceWrites(overlay);
    };


    // Settings Updates
    const updateInstitutionSettings = async (newSettings) => {
        // Use { merge: true } to prevent accidental erasure of extra fields 
        // and avoid dependency on potentially stale local state
        const settingsToSave = await persistInlineImages(newSettings, ['signatureImage'], 'institution');
        await setDoc(doc(db, 'settings', 'institution'), settingsToSave, { merge: true });
    };

    const updateAdminCredentials = async (username, password) => {
        await setDoc(doc(db, 'settings', 'admin'), { username, password });
    };

    const updateSuperAdminCredentials = async (username, password) => {
        await setDoc(doc(db, 'settings', 'superadmin'), { username, password });
    };

    const updateStudentStatuses = async (newList) => {
        await setDoc(doc(db, 'settings', 'studentStatuses'), { list: newList });
    };

    // Reset Data (Optional, be careful!)
    const resetData = async () => {
        const batch = writeBatch(db);
        
        // Define all collections to be cleared for a fresh academic year
        const collectionsToClear = [
            { items: classes, name: 'classes' },
            { items: students, name: 'students' },
            { items: mentors, name: 'mentors' },
            { items: attendance, name: 'attendance' },
            { items: subjects, name: 'subjects' },
            { items: exams, name: 'exams' },
            { items: results, name: 'results' },
            { items: questions, name: 'questions' },
            { items: studentResponses, name: 'studentResponses' },
            { items: leaveRequests, name: 'leaveRequests' },
            { items: chatMessages, name: 'chatMessages' },
            { items: activities, name: 'activities' },
            { items: activitySubmissions, name: 'activitySubmissions' },
            { items: logEntries, name: 'logEntries' },
            { items: prayerRecords, name: 'prayerRecords' },
            { items: specialPrayers, name: 'specialPrayers' },
            { items: rawRamadanLogs, name: 'ramadanLogs' },
            { items: rawQuranProgress, name: 'quranProgress' },
            { items: liveClasses, name: 'liveClasses' },
            { items: syllabi, name: 'syllabi' },
            { items: questionSuggestions, name: 'questionSuggestions' },
            { items: starDeclarations, name: 'starDeclarations' },
            { items: classPerformances, name: 'classPerformances' },
            { items: starConfigs, name: 'starConfigs' },
            { items: adminRequests, name: 'adminRequests' },
            { items: examSettings, name: 'examSettings' },
            { items: chatSettings, name: 'chatSettings' },
            { items: classFeatureFlags, name: 'classFeatureFlags' },
            { items: substitutionRequests, name: 'substitutionRequests' },
            { items: admissionRequests, name: 'admissionRequests' }
        ];

        try {
            // Firestore batches are limited to 500 operations
            // We'll process each collection in safe batches
            for (const col of collectionsToClear) {
                if (col.items.length === 0) continue;
                
                // Process in chunks of 450 to be safe
                const CHUNK_SIZE = 450;
                for (let i = 0; i < col.items.length; i += CHUNK_SIZE) {
                    const subBatch = writeBatch(db);
                    const chunk = col.items.slice(i, i + CHUNK_SIZE);
                    chunk.forEach(item => {
                        subBatch.delete(doc(db, col.name, item.id));
                    });
                    await subBatch.commit();
                }
            }
            console.log("System Reset: All academic data cleared successfully.");
        } catch (error) {
            console.error("Critical error during system reset:", error);
            throw error; // Let UI handle error display
        }
    };


    // Mentor Tasks Actions
    const addMentorTask = async (taskData) => {
        await addDoc(collection(db, 'mentorTasks'), {
            ...taskData,
            createdAt: new Date().toISOString(),
            submissions: {} // mentorId: { completed: bool, completedAt: iso }
        });
    };

    const updateMentorTask = async (taskId, updates) => {
        await updateDoc(doc(db, 'mentorTasks', taskId), updates);
    };

    const deleteMentorTask = async (taskId) => {
        await deleteDoc(doc(db, 'mentorTasks', taskId));
    };

    const toggleMentorTaskStatus = async (taskId, mentorId, isCompleted) => {
        const task = mentorTasks.find(t => t.id === taskId);
        if (!task) return;

        const submissions = { ...task.submissions };
        if (isCompleted) {
            submissions[mentorId] = {
                status: 'completed',
                completed: true,
                completedAt: new Date().toISOString()
            };
        } else {
            delete submissions[mentorId];
        }

        await updateDoc(doc(db, 'mentorTasks', taskId), { submissions });
    };

    const submitMentorTask = async (taskId, mentorId) => {
        const task = mentorTasks.find(t => t.id === taskId);
        if (!task) return;

        const submissions = { ...task.submissions };
        submissions[mentorId] = {
            status: 'under_review',
            submittedAt: new Date().toISOString()
        };

        await updateDoc(doc(db, 'mentorTasks', taskId), { submissions });
    };

    const resolveMentorTask = async (taskId, mentorId, approved, note = '') => {
        const task = mentorTasks.find(t => t.id === taskId);
        if (!task) return;

        const submissions = { ...task.submissions };
        if (approved) {
            submissions[mentorId] = {
                ...submissions[mentorId],
                status: 'completed',
                completed: true,
                completedAt: new Date().toISOString(),
                adminNote: note
            };
        } else {
            submissions[mentorId] = {
                ...submissions[mentorId],
                status: 'rejected',
                rejectedAt: new Date().toISOString(),
                adminNote: note
            };
        }

        await updateDoc(doc(db, 'mentorTasks', taskId), { submissions });
    };

    const clearSubstitutionRequests = async () => {
        if (substitutionRequests.length === 0) return;
        const batch = writeBatch(db);
        substitutionRequests.forEach(req => batch.delete(doc(db, 'substitutionRequests', req.id)));
        await batch.commit();
        console.log("Substitution data cleared.");
    };

    // Activities
    const addActivity = async (activity) => {
        const docRef = await addDoc(collection(db, 'activities'), { ...activity, status: 'Active', createdAt: new Date().toISOString() });
        await addNotification({
            title: 'New Activity Assigned',
            message: `A new activity "${activity.title}" has been posted for your class.`,
            audience: 'specific_class',
            classId: activity.classId,
            senderId: currentUser?.id,
            senderName: currentUser?.name,
            senderRole: currentUser?.role,
            type: 'activity'
        });
        return docRef;
    };
    const updateActivity = async (id, updates) => await updateDoc(doc(db, 'activities', id), updates);
    const deleteActivity = async (id) => await deleteDoc(doc(db, 'activities', id));
    const toggleActivityStatus = async (id) => {
        const act = activities.find(a => a.id === id);
        if (act) await updateDoc(doc(db, 'activities', id), { status: act.status === 'Active' ? 'Inactive' : 'Active' });
    };

    const markActivityAsDone = async (activityId, studentId, points = 0, classId = null) => {
        try {
            // Resolve Class ID: Priority: 1. Passed classId, 2. Activity's classId, 3. Student's classId, 4. Fallback
            let targetClassId = classId;
            if (!targetClassId) {
                const act = activities.find(a => a.id === activityId);
                targetClassId = act?.classId;
            }
            if (!targetClassId) {
                const student = (students.length > 0 ? students : allStudents).find(s => s.id === studentId);
                targetClassId = student?.classId || '';
            }

            const submissionData = {
                activityId,
                studentId,
                classId: targetClassId || '',
                status: 'Completed',
                points: points ?? 0,
                timestamp: new Date().toISOString()
            };

            // Use deterministic ID to natively prevent any duplicate rapid-clicks
            const docId = `${activityId}_${studentId}`;

            // Always write the canonical doc first — that's the user-visible action.
            await setDoc(doc(db, 'activitySubmissions', docId), submissionData, { merge: true });

            // Then opportunistically clean up any legacy auto-id duplicates from before
            // deterministic IDs were introduced. Best-effort: a failure here must NOT block the mark.
            const legacyDuplicates = activitySubmissions.filter(
                s => s.activityId === activityId && s.studentId === studentId && s.id && s.id !== docId
            );
            if (legacyDuplicates.length > 0) {
                try {
                    const batch = writeBatch(db);
                    legacyDuplicates.forEach(dup => batch.delete(doc(db, 'activitySubmissions', dup.id)));
                    await batch.commit();
                } catch (cleanupErr) {
                    console.warn('[markActivityAsDone] legacy duplicate cleanup failed:', cleanupErr);
                }
            }
        } catch (error) {
            console.error("Error in markActivityAsDone:", error);
            alert("Failed to mark activity: " + error.message);
        }
    };

    const markActivityAsPending = async (activityId, studentId) => {
        try {
            const batch = writeBatch(db);
            const deterministicId = `${activityId}_${studentId}`;
            const deletedIds = new Set();

            // Delete the deterministic ID if it exists
            batch.delete(doc(db, 'activitySubmissions', deterministicId));
            deletedIds.add(deterministicId);

            // Also delete any legacy duplicates that might exist in the database
            const duplicates = activitySubmissions.filter(s => s.activityId === activityId && s.studentId === studentId);
            duplicates.forEach(docSnap => {
                if (!deletedIds.has(docSnap.id)) {
                    batch.delete(doc(db, 'activitySubmissions', docSnap.id));
                    deletedIds.add(docSnap.id);
                }
            });

            await batch.commit();
        } catch (error) {
            console.error("Error in markActivityAsPending:", error);
            alert("Failed to unmark activity: " + error.message);
        }
    };

    const getStudentActivityPoints = React.useCallback((studentId, classId) => {
        // Manual override (set by mentor/admin from the activity tracker) takes precedence
        const studentRecord = (students.length > 0 ? students : allStudents).find(s => s.id === studentId);
        const manual = studentRecord?.manualActivityPoints;
        if (manual !== undefined && manual !== null && manual !== '') {
            const n = Number(manual);
            if (!Number.isNaN(n)) return n;
        }

        // Only count points from submissions whose activity is still Active
        const activeActivities = activities.filter(
            a => a.status === 'Active' && (!classId || a.classId === classId)
        );
        const activeActivityMap = new Map(activeActivities.map(a => [a.id, a]));
        const processedActivityIds = new Set();

        return activitySubmissions
            .filter(sub => sub.studentId === studentId && sub.status === 'Completed')
            .reduce((total, sub) => {
                // Ensure we only process each active activity once per student (ignore duplicate/legacy submissions)
                if (activeActivityMap.has(sub.activityId) && !processedActivityIds.has(sub.activityId)) {
                    processedActivityIds.add(sub.activityId);
                    return total + (Number(activeActivityMap.get(sub.activityId)?.maxPoints) || 0);
                }
                return total;
            }, 0);
    }, [students, allStudents, activities, activitySubmissions]);


    // Log Entries
    const addLogEntry = async (entry) => {
        const docRef = await addDoc(collection(db, 'logEntries'), { 
            ...entry, 
            completionStatus: entry.completionStatus || 'fully', // Default to fully for backward compatibility/simplicity
            timestamp: new Date().toISOString() 
        });
        
        // Update Syllabus Status only if fully completed
        if (entry.classId && entry.subjectId && entry.chapter && (entry.completionStatus === 'fully' || !entry.completionStatus)) {
            const statusId = `${entry.classId}_${entry.subjectId}`;
            const chapter = entry.chapter.trim();
            
            const existing = syllabusStatuses.find(s => s.id === statusId);
            const completedChapters = existing ? [...(existing.completedChapters || [])] : [];
            
            if (!completedChapters.includes(chapter)) {
                completedChapters.push(chapter);
                await setDoc(doc(db, 'syllabusStatus', statusId), {
                    classId: entry.classId,
                    subjectId: entry.subjectId,
                    completedChapters
                }, { merge: true });
            }
        }
        return docRef;
    };

    const updateLogEntry = async (id, updates) => {
        const log = logEntries.find(l => l.id === id);
        await updateDoc(doc(db, 'logEntries', id), updates);

        // If completion status changed to fully, or chapter changed
        if (updates.completionStatus || updates.chapter) {
            const finalLog = { ...log, ...updates };
            const statusId = `${finalLog.classId}_${finalLog.subjectId}`;
            const chapter = finalLog.chapter.trim();
            const existing = syllabusStatuses.find(s => s.id === statusId);
            let completedChapters = existing ? [...(existing.completedChapters || [])] : [];

            if (finalLog.completionStatus === 'fully') {
                if (!completedChapters.includes(chapter)) {
                    completedChapters.push(chapter);
                    await setDoc(doc(db, 'syllabusStatus', statusId), {
                        classId: finalLog.classId,
                        subjectId: finalLog.subjectId,
                        completedChapters
                    }, { merge: true });
                }
            } else if (finalLog.completionStatus === 'partially') {
                // If it was fully before and now it's partially, check if ANY OTHER log for this chapter is 'fully'
                const otherFullLogs = logEntries.filter(l => 
                    l.id !== id && 
                    l.classId === finalLog.classId && 
                    l.subjectId === finalLog.subjectId && 
                    l.chapter.trim() === chapter && 
                    l.completionStatus === 'fully'
                );
                if (otherFullLogs.length === 0) {
                    completedChapters = completedChapters.filter(ch => ch !== chapter);
                    await updateDoc(doc(db, 'syllabusStatus', statusId), { completedChapters });
                }
            }
        }
    };

    const deleteLogEntry = async (id) => {
        const log = logEntries.find(l => l.id === id);
        await deleteDoc(doc(db, 'logEntries', id));

        if (log && log.classId && log.subjectId && log.chapter && log.completionStatus === 'fully') {
            const chapter = log.chapter.trim();
            // Check if any OTHER 'fully' logs exist for this same chapter
            const q = query(collection(db, 'logEntries'), 
                where('classId', '==', log.classId), 
                where('subjectId', '==', log.subjectId),
                where('chapter', '==', log.chapter),
                where('completionStatus', '==', 'fully'),
                limit(1)
            );
            const snapshot = await getDocs(q);
            if (snapshot.empty) {
                // No more 'fully' logs for this chapter, remove it from syllabus status
                const statusId = `${log.classId}_${log.subjectId}`;
                const existing = syllabusStatuses.find(s => s.id === statusId);
                if (existing) {
                    const updated = (existing.completedChapters || []).filter(ch => ch !== chapter);
                    await updateDoc(doc(db, 'syllabusStatus', statusId), { completedChapters: updated });
                }
            }
        }
    };

    const syncSyllabusStatus = async () => {
        const snapshot = await getDocs(collection(db, 'logEntries'));
        const allLogs = snapshot.docs.map(d => ({ ...d.data(), id: d.id }));
        
        const statusMap = {};
        allLogs.forEach(log => {
            if (log.classId && log.subjectId && log.chapter) {
                const id = `${log.classId}_${log.subjectId}`;
                if (!statusMap[id]) {
                    statusMap[id] = {
                        classId: log.classId,
                        subjectId: log.subjectId,
                        completedChapters: new Set()
                    };
                }
                statusMap[id].completedChapters.add(log.chapter.trim());
            }
        });
        
        const batch = writeBatch(db);
        Object.entries(statusMap).forEach(([id, data]) => {
            batch.set(doc(db, 'syllabusStatus', id), {
                ...data,
                completedChapters: Array.from(data.completedChapters)
            });
        });
        
        await batch.commit();
        return allLogs.length;
    };

    // Prayer Records
    const addPrayerRecord = async (record) => {
        // Composite ID for uniqueness per day per student
        const docId = `${record.date}_${record.studentId}`;
        // classId is required so the mentor's subscription (filtered by classId) can find these records
        const student = students.find(s => s.id === record.studentId) || allStudents.find(s => s.id === record.studentId);
        const classId = record.classId || student?.classId || (currentUser?.id === record.studentId ? currentUser.classId : null);
        await setDoc(doc(db, 'prayerRecords', docId), { ...record, classId, timestamp: new Date().toISOString() }, { merge: true });
    };

    const batchAddPrayerRecords = async (recordsList) => {
        if (!recordsList || recordsList.length === 0) return;
        const batch = writeBatch(db);
        const ts = new Date().toISOString();
        recordsList.forEach(record => {
            const docId = `${record.date}_${record.studentId}`;
            const student = students.find(s => s.id === record.studentId) || allStudents.find(s => s.id === record.studentId);
            const classId = record.classId || student?.classId || (currentUser?.id === record.studentId ? currentUser.classId : null);
            const ref = doc(db, 'prayerRecords', docId);
            batch.set(ref, { ...record, classId, timestamp: ts }, { merge: true });
        });
        await batch.commit();
    };
    const getPrayerRecordsByStudent = (studentId) => prayerRecords.filter(r => r.studentId === studentId); // Local filter is fine as we sync all

    const deletePrayerRecordsForStudents = async (studentIds) => {
        const batch = writeBatch(db);
        // We need to find all records that belong to these students
        // Since we have all prayerRecords in state (synced), we can filter them here to get IDs
        // However, for large datasets, a query might be better. But consistent with this app's pattern:
        const toDelete = prayerRecords.filter(r => studentIds.includes(r.studentId));

        if (toDelete.length === 0) return;

        toDelete.forEach(r => {
            // The ID in prayerRecords state includes the doc ID? 
            // Yes, subscribe logic: `snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }))`
            batch.delete(doc(db, 'prayerRecords', r.id));
        });

        await batch.commit();
    };

    // Leave Requests
    const addLeaveRequest = async (request) => {
        await addDoc(collection(db, 'leaveRequests'), { ...request, status: 'Pending', createdAt: new Date().toISOString() });
    };
    const updateLeaveRequest = async (id, updates) => {
        const oldReq = leaveRequests.find(r => r.id === id);
        await updateDoc(doc(db, 'leaveRequests', id), updates);
        
        if (updates.status && updates.status !== oldReq?.status) {
            await addNotification({
                title: `Leave Request ${updates.status}`,
                message: `Your leave request for ${oldReq.date} has been ${updates.status.toLowerCase()}.`,
                audience: 'specific_student',
                targetId: oldReq.studentId,
                senderId: currentUser?.id,
                senderName: currentUser?.name,
                senderRole: currentUser?.role,
                type: 'leave'
            });
        }
    };
    const deleteLeaveRequest = async (id) => await deleteDoc(doc(db, 'leaveRequests', id));
    const deleteLeaveRequests = async (ids) => {
        const batch = writeBatch(db);
        ids.forEach(id => batch.delete(doc(db, 'leaveRequests', id)));
        await batch.commit();
    };

    // Syllabus
    const addSyllabus = async (syllabus) => await addDoc(collection(db, 'syllabi'), { ...syllabus, timestamp: new Date().toISOString() });
    const updateSyllabus = async (id, updates) => await updateDoc(doc(db, 'syllabi', id), updates);
    const deleteSyllabus = async (id) => await deleteDoc(doc(db, 'syllabi', id));

    // Other Setters for settings (AdminRequest, ChatSettings, etc.)
    // These seemed to be missing explicit actions in the original file, or just used useState setters directly?
    // In the original, they just had useState. We can add wrapper Actions if needed, 
    // or just let the components use specific Firestore calls.
    // For now, let's assume the components might not call anything if actions didn't exist?
    // Re-checking original file... 
    // Ah, `setStarDeclarations`, `setAdminRequests` etc were just exposed state. 
    // If components called `setStarDeclarations` directly, that breaks.
    // We must provide replacement functions if they were exposed.
    // Creating generic update wrappers for those settings if they were just local state.

    // For now, if components used `set...` directly from useData context return, we need to bridge that.
    // But typically context exposes specific functions.

    // Additional Exports based on State Analysis:
    // `starDeclarations`: Need `addStarDeclaration`? 
    // Checked usage in other files: StarOfTheMonth.jsx likely uses it.
    // Let's implement generic save/update for these misc collections.

    const updateChatSettings = async (settings) => {
        // Assuming single doc or array? Original was array.
        // Let's just save it as one doc for simplicity? Or individual docs?
        // Original: `localStorage.setItem('chatSettings', JSON.stringify(chatSettings))`
        // We can store it as a single doc in settings.
        await setDoc(doc(db, 'settings', 'chat'), { items: settings });
    };
    // Note: The listener above `subscribe('chatSettings', setChatSettings)` works for a collection.
    // If we change structure, we break the app. 
    // Let's stick to collection for consistency if it was an array.

    // New Implementation for MentorChat
    const toggleChatForClass = async (classId) => {
        const existing = chatSettings.find(s => s.classId === classId);
        if (existing) {
            const next = !existing.isEnabled;
            await updateDoc(doc(db, 'chatSettings', existing.id), { isEnabled: next });
            setChatSettings(prev => prev.map(s => s.id === existing.id ? { ...s, isEnabled: next } : s));
        } else {
            // Default to true if creating for the first time
            const docRef = await addDoc(collection(db, 'chatSettings'), { classId, isEnabled: true, allowStudentGroupChat: true });
            setChatSettings(prev => [...prev, { id: docRef.id, classId, isEnabled: true, allowStudentGroupChat: true }]);
        }
    };

    const toggleGroupChatForClass = async (classId) => {
        const existing = chatSettings.find(s => s.classId === classId);
        if (existing) {
            const currentVal = existing.allowStudentGroupChat !== undefined ? existing.allowStudentGroupChat : true;
            const next = !currentVal;
            await updateDoc(doc(db, 'chatSettings', existing.id), { allowStudentGroupChat: next });
            setChatSettings(prev => prev.map(s => s.id === existing.id ? { ...s, allowStudentGroupChat: next } : s));
        } else {
            const docRef = await addDoc(collection(db, 'chatSettings'), { classId, isEnabled: false, allowStudentGroupChat: false });
            setChatSettings(prev => [...prev, { id: docRef.id, classId, isEnabled: false, allowStudentGroupChat: false }]);
        }
    };

    const markMessagesAsRead = async (messageIds) => {
        if (!messageIds || messageIds.length === 0) return;
        const batch = writeBatch(db);
        messageIds.forEach(id => {
            const ref = doc(db, 'chatMessages', id);
            batch.update(ref, { isRead: true });
        });
        await batch.commit();
    };

    const deleteChatConversation = async (studentId, mentorId) => {
        const msgs = chatMessages.filter(m =>
            (m.senderId === studentId && m.receiverId === mentorId) ||
            (m.senderId === mentorId && m.receiverId === studentId)
        );

        if (msgs.length === 0) return;

        const batch = writeBatch(db);
        msgs.forEach(msg => {
            batch.delete(doc(db, 'chatMessages', msg.id));
        });
        await batch.commit();
    };

    const saveStarDeclaration = async (dec) => await addDoc(collection(db, 'starDeclarations'), dec);
    const deleteStarDeclaration = async (id) => await deleteDoc(doc(db, 'starDeclarations', id));

    const saveClassPerformance = async (studentId, classId, month, year, marks) => {
        const id = `${studentId}_${month}_${year}`;
        const newRecord = { studentId, classId, month, year, marks, timestamp: new Date().toISOString() };
        
        setClassPerformances(prev => {
            const existingIdx = prev.findIndex(p => p.id === id);
            if (existingIdx >= 0) {
                const newArr = [...prev];
                newArr[existingIdx] = { ...newArr[existingIdx], ...newRecord };
                return newArr;
            }
            return [...prev, { ...newRecord, id }];
        });

        await setDoc(doc(db, 'classPerformances', id), newRecord, { merge: true });
    };

    const updateStarConfig = async (classId, newConfig) => {
        await setDoc(doc(db, 'starConfigs', classId), { classId, config: newConfig }, { merge: true });
    };

    const addAdminRequest = async (req) => await addDoc(collection(db, 'adminRequests'), req);
    const updateAdminRequest = async (id, upd) => await updateDoc(doc(db, 'adminRequests', id), upd);
    const deleteAdminRequest = async (id) => await deleteDoc(doc(db, 'adminRequests', id));

    // Question Suggestions
    const suggestQuestions = async (suggestion) => await addDoc(collection(db, 'questionSuggestions'), { ...suggestion, status: 'Pending', timestamp: new Date().toISOString() });
    
    const resolveQuestionSuggestion = async (suggestionId, action) => {
        // action is 'Accepted' or 'Rejected'
        if (action === 'Rejected') {
            await deleteDoc(doc(db, 'questionSuggestions', suggestionId));
        } else if (action === 'Accepted') {
            await updateDoc(doc(db, 'questionSuggestions', suggestionId), { status: 'Accepted' });
        }
    };


    // Exam Settings
    const updateExamSetting = async (examId, classId, subjectId, updates) => {
        const docId = `${examId}_${classId}_${subjectId}`;
        await setDoc(doc(db, 'examSettings', docId), { examId, classId, subjectId, ...updates }, { merge: true });
        setExamSettings(prev => {
            const idx = prev.findIndex(s => s.id === docId);
            const merged = { id: docId, examId, classId, subjectId, ...(idx >= 0 ? prev[idx] : {}), ...updates };
            return idx >= 0 ? prev.map((s, i) => i === idx ? merged : s) : [...prev, merged];
        });
    };

    // --- Login Helpers (Direct DB Queries to avoid massive full-list reads) ---
    const fetchStudentByRegisterNo = async (regNo) => {
        const cleanReg = regNo.trim().toUpperCase();
        const searchTerms = [cleanReg, cleanReg.toLowerCase()];
        const fieldNames = ['registerNo', 'regNo', 'uid'];

        for (const field of fieldNames) {
            for (const term of searchTerms) {
                const q = query(collection(db, 'students'), where(field, '==', term), limit(1));
                const s = await getDocs(q);
                if (!s.empty) return { ...s.docs[0].data(), id: s.docs[0].id };
            }
        }

        return null;
    };

    const fetchMentorByEmail = async (email) => {
        const q = query(collection(db, 'mentors'), where('email', '==', email), limit(1));
        const snapshot = await getDocs(q);
        if (snapshot.empty) return null;
        return { ...snapshot.docs[0].data(), id: snapshot.docs[0].id };
    };

    const getHistoricalAttendanceStats = React.useCallback(async (classId, year, month) => {
        const firstDayOfCurrentMonth = `${year}-${String(month + 1).padStart(2, '0')}-01`;
        const firstDayOfNextMonth = month === 11 
            ? `${year + 1}-01-01` 
            : `${year}-${String(month + 2).padStart(2, '0')}-01`;
        
        // Dynamically calculate the start of the academic year based on the selected date.
        // Uses the configured academicYearStartMonth (defaults to 3 for April).
        // If the selected month is before the start month, it belongs to the previous year's academic session.
        const startMonthIndex = institutionSettings?.academicYearStartMonth !== undefined ? parseInt(institutionSettings.academicYearStartMonth, 10) : 3;
        const startYearNum = month >= startMonthIndex ? year : year - 1;
        const academicYearStartDate = `${startYearNum}-${String(startMonthIndex + 1).padStart(2, '0')}-01`;
        
        // We intentionally query ALL attendance records for the students in this class.
        // We do NOT optimize by classId, because we MUST fetch a student's attendance history
        // across all classes they have been part of (e.g., if transferred from TTS to MWF batch)
        // so their "Previous Total" carries over correctly.

        // Fallback: Query by student IDs (handles old records without classId and missing indexes)
        const classStudentIds = students
            .filter(s => s.classId === classId)
            .map(s => s.id);

        if (classStudentIds.length === 0) return { studentTotals: {}, totalWorkingDays: 0 };

        // All records for these students, in batches of 30 (Firestore 'in' limit);
        // served from per-student attendance logs once they are ready.
        const allRecords = await fetchAttendanceForStudents(classStudentIds, attendanceLogsReady);

        // Filter by date in memory
        const filteredRecords = allRecords.filter(r => r.date && r.date >= academicYearStartDate && r.date < firstDayOfNextMonth);
        return processHistoricalRecords(filteredRecords, firstDayOfCurrentMonth, classId);
    }, [institutionSettings, students, attendanceLogsReady]);

    const processHistoricalRecords = (records, firstDayOfCurrentMonth, targetClassId) => {
        const studentTotals = {};
        const uniqueDates = new Set();
        const currentMonthRecords = [];
        
        records.forEach(r => {
            if (!r.date) return;
            if (r.date < firstDayOfCurrentMonth) {
                // Historical
                if (r.status === 'Present') {
                    studentTotals[r.studentId] = (studentTotals[r.studentId] || 0) + 1;
                }
                // ONLY count the working day if the class actually met
                if (r.classId === targetClassId || !r.classId) {
                    uniqueDates.add(r.date);
                }
            } else {
                // Current Month
                currentMonthRecords.push(r);
            }
        });
        
        return {
            studentTotals,
            totalWorkingDays: uniqueDates.size,
            currentMonthRecords
        };
    };

    const uniqueResults = React.useMemo(() => {
        const unique = {};
        results.forEach(r => {
            const key = `${r.examId}_${r.subjectId}_${r.studentId}`;
            const rTime = r.timestamp ? new Date(r.timestamp).getTime() : 0;
            const uTime = unique[key]?.timestamp ? new Date(unique[key].timestamp).getTime() : -1;
            if (!unique[key] || rTime > uTime) {
                unique[key] = r;
            }
        });
        return Object.values(unique);
    }, [results]);

    const value = {
        classes, addClass, updateClass, deleteClass, deleteClasses, transferStudentsAndBulkDeleteClass,
        students, addStudent, updateStudent, deleteStudent, deleteStudents, deleteAllStudents, autoDetectStudentAdmissionDates,
        allStudents, 
        
        mentors, addMentor, updateMentor, deleteMentor, deleteMentors,
        attendance, attendanceLogsReady, recordAttendance, deleteAttendanceBatch, deleteAllAttendanceForStudentIds, deleteAttendanceRecord,
        subjects, addSubject, updateSubject, deleteSubject, deleteSubjects,
        exams, addExam, updateExam, deleteExam,
        classEssentials, addClassEssential, updateClassEssential, deleteClassEssential,
        results: uniqueResults, recordResult, deleteResultBatch, deleteExamResultsForClass,
        questions, addQuestion, updateQuestion, deleteQuestion,
        studentResponses, submitExam, deleteStudentResponse: async (e, s, stuk) => {
            // First try local state (fast path)
            let matches = studentResponses.filter(x => x.examId == e && x.subjectId == s && x.studentId == stuk);
            if (matches.length > 0) {
                for (const r of matches) {
                    await deleteDoc(doc(db, 'studentResponses', r.id));
                }
                return;
            }
            // Fallback: query Firestore directly (handles missing classId on old docs)
            try {
                const q1 = query(collection(db, 'studentResponses'),
                    where('examId', '==', e),
                    where('subjectId', '==', s),
                    where('studentId', '==', stuk)
                );
                const snap1 = await getDocs(q1);
                if (!snap1.empty) {
                    for (const d of snap1.docs) await deleteDoc(d.ref);
                    return;
                }
                // Also try matching by subjectName (legacy submissions store name instead of GUID)
                const sub = subjects.find(x => x.id === s);
                if (sub?.name) {
                    const q2 = query(collection(db, 'studentResponses'),
                        where('examId', '==', e),
                        where('subjectName', '==', sub.name),
                        where('studentId', '==', stuk)
                    );
                    const snap2 = await getDocs(q2);
                    for (const d of snap2.docs) await deleteDoc(d.ref);
                }
            } catch (err) {
                console.error('[deleteStudentResponse] Firestore fallback error:', err);
            }
        },

        currentUser, login, logout, impersonate, stopImpersonating,
        fetchStudentByRegisterNo, fetchMentorByEmail,
        institutionSettings, updateInstitutionSettings,
        adminCredentials, updateAdminCredentials, validateAdmin,
        superAdminCredentials, updateSuperAdminCredentials, validateSuperAdmin,
        studentStatuses, updateStudentStatuses,

        // Pagination & Counts
        allStudentsLimit, setAllStudentsLimit, loadMoreAllStudents,
        allMentorsLimit, setAllMentorsLimit, loadMoreAllMentors,
        allClassesLimit, setAllClassesLimit, loadMoreAllClasses,
        attendanceLimit, loadMoreAttendance,
        resultsLimit, loadMoreResults,
        activitiesLimit, loadMoreActivities,
        getCount,
        totalCounts,
        allMentors,
        allClasses,

        activities, addActivity, updateActivity, deleteActivity, toggleActivityStatus,
        activitySubmissions, markActivityAsDone, markActivityAsPending, getStudentActivityPoints,

        logEntries, addLogEntry, updateLogEntry, deleteLogEntry,
        logLimit, setLogLimit, loadMoreLogs,
        syllabusStatuses, syncSyllabusStatus,
        getPrayerRecordsForMonth: async (studentId, monthStr) => {
            try {
                // Fetch all for student to avoid composite index requirement
                const q = query(
                    collection(db, 'prayerRecords'),
                    where('studentId', '==', studentId)
                );
                const snap = await getDocs(q);
                const all = snap.docs.map(d => ({ ...d.data(), id: d.id }));
                
                // Filter by month in JS
                const start = `${monthStr}-01`;
                const end = `${monthStr}-31`;
                return all.filter(r => r.date >= start && r.date <= end);
            } catch (error) {
                console.error("[DataContext] Error fetching monthly prayer records:", error);
                return [];
            }
        },
        prayerRecords, addPrayerRecord, batchAddPrayerRecords, getPrayerRecordsByStudent, deletePrayerRecordsForStudents,
        leaveRequests, addLeaveRequest, updateLeaveRequest, deleteLeaveRequest, deleteLeaveRequests,

        // New / Misc
        starDeclarations, saveStarDeclaration, deleteStarDeclaration,
        classPerformances, saveClassPerformance,
        starConfigs, updateStarConfig,
        adminRequests, addAdminRequest, updateAdminRequest, deleteAdminRequest,
        admissionRequests, 
        addAdmissionRequest: async (req) => await addDoc(collection(db, 'admissionRequests'), { ...req, createdAt: new Date().toISOString() }),
        updateAdmissionRequest: async (id, upd) => await updateDoc(doc(db, 'admissionRequests', id), upd),
        deleteAdmissionRequest: async (id) => await deleteDoc(doc(db, 'admissionRequests', id)),
        repairAllSubjects,
        questionSuggestions,
        resolveQuestionSuggestion,
        isUpdateAvailable,
        chatMessages, unreadChats, sendMessage: async (msg) => await addDoc(collection(db, 'chatMessages'), { ...msg, timestamp: new Date().toISOString() }),
        markMessagesAsRead, deleteChatConversation,

        examSettings, updateExamSetting,
        chatSettings, toggleChatForClass, toggleGroupChatForClass,
        substitutionRequests, clearSubstitutionRequests, 
        mentorTasks, addMentorTask, updateMentorTask, deleteMentorTask, toggleMentorTaskStatus,
        submitMentorTask, resolveMentorTask,
        syllabi, addSyllabus, updateSyllabus, deleteSyllabus,

        mentorSettings, 
        updateMentorSettings: async (s) => {
            if (currentUser) {
                await setDoc(doc(db, 'mentorSettings', currentUser.id), s, { merge: true });
            }
        },

        studentFeatureFlags, updateStudentFeatureFlags: async (flags) => await setDoc(doc(db, 'settings', 'studentFeatures'), flags, { merge: true }),
        mentorFeatureFlags, updateMentorFeatureFlags: async (flags) => await setDoc(doc(db, 'settings', 'mentorFeatures'), flags, { merge: true }),
        classFeatureFlags,
        updateClassFeatureFlags: async (classId, flags) => await setDoc(doc(db, 'classFeatureFlags', classId), { classId, ...flags }, { merge: true }),
        updateBulkClassFeatureFlags: async (classIds, flags) => {
            const batch = writeBatch(db);
            classIds.forEach(id => batch.set(doc(db, 'classFeatureFlags', id), { classId: id, ...flags }, { merge: true }));
            await batch.commit();
        },

        gameProgress,
        updateGameProgress: async (studentId, updateFields) => {
            const studentDoc = (students || []).find(s => s.id === studentId) || (allStudents || []).find(s => s.id === studentId);
            const classId = studentDoc?.classId || currentUser?.classId || '';
            const progressRef = doc(db, 'gameProgress', studentId);
            await setDoc(progressRef, {
                ...updateFields,
                studentId,
                classId,
                lastUpdated: new Date().toISOString()
            }, { merge: true });
        },

        liveClasses,
        updateLiveClassConfig: async (classId, config) => await setDoc(doc(db, 'liveClasses', classId), { classId, ...config }, { merge: true }),

        repairAttendanceData: async () => {
            const batch = writeBatch(db);
            let count = 0;
            
            // Get all attendance records
            const snapshot = await getDocs(collection(db, 'attendance'));
            snapshot.docs.forEach(docSnap => {
                const data = docSnap.data();
                if (!data.classId) {
                    const student = students.find(s => s.id === data.studentId);
                    if (student && student.classId) {
                        batch.update(docSnap.ref, { classId: student.classId });
                        count++;
                    }
                }
            });

            if (count > 0) {
                await batch.commit();
            }
            return count;
        },

        resetData,
        isDataLoaded,
        requireFeature,
        getHistoricalAttendanceStats,

        // Special Prayers
        specialPrayers,
        addSpecialPrayer: async (p) => {
            const created = { ...p, createdAt: new Date().toISOString() };
            const docRef = await addDoc(collection(db, 'specialPrayers'), created);
            setSpecialPrayers(prev => [...prev, { ...created, id: docRef.id }]);
            return docRef;
        },
        updateSpecialPrayer: async (id, u) => {
            await updateDoc(doc(db, 'specialPrayers', id), u);
            setSpecialPrayers(prev => prev.map(p => p.id === id ? { ...p, ...u } : p));
        },
        deleteSpecialPrayer: async (id) => {
            await deleteDoc(doc(db, 'specialPrayers', id));
            setSpecialPrayers(prev => prev.filter(p => p.id !== id));
        },

        // Ramadan & Quran Tracking
        ramadanLogs,
        addRamadanLog: async (log) => {
            // classId is required so the mentor's classId-based subscription can find these logs
            const student = students.find(s => s.id === log.studentId) || allStudents.find(s => s.id === log.studentId);
            const classId = log.classId || student?.classId || null;
            // Fixed id per student + day, so saving the same day twice can never create a duplicate
            const ref = doc(db, 'ramadanLogs', `${log.studentId}_day${parseInt(log.dayNumber)}`);
            await setDoc(ref, { ...log, classId, timestamp: new Date().toISOString() });
            return ref;
        },
        updateRamadanLog: async (id, u) => await updateDoc(doc(db, 'ramadanLogs', id), u),
        deleteRamadanLog: async (id) => {
            // Also clear older duplicates of the same day, otherwise one of them would reappear
            const target = rawRamadanLogs.find(l => l.id === id);
            const ids = target ? rawRamadanLogs.filter(l => isSameFastingDay(l, target)).map(l => l.id) : [id];
            const batch = writeBatch(db);
            ids.forEach(logId => batch.delete(doc(db, 'ramadanLogs', logId)));
            await batch.commit();
        },

        quranProgress,
        quranProgressReady: !!uid && quranProgressLoadedFor === uid,
        updateQuranProgress: async (studentId, data) => {
            const existing = quranProgress.find(q => q.studentId === studentId);
            // classId is required so the mentor's classId-based subscription can find this progress
            const student = students.find(s => s.id === studentId) || allStudents.find(s => s.id === studentId);
            const classId = data.classId || student?.classId || existing?.classId || null;
            // One document per student (id = student id): a save is always exactly 1 write.
            // Existing values are carried over for students who only have an older document.
            await setDoc(doc(db, 'quranProgress', studentId), {
                lastPage: existing?.lastPage || 0,
                juz: existing?.juz || 1,
                completedKhatms: existing?.completedKhatms || 0,
                ...data,
                studentId,
                classId,
                lastUpdated: new Date().toISOString()
            }, { merge: true });
        },

        quranRecitations,
        sunnahRecitations,
        sunnahSettings,

        // Notifications
        notifications,
        addNotification,
        deleteNotification: async (id) => await deleteDoc(doc(db, 'notifications', id)),
        updateNotification: async (id, data) => await updateDoc(doc(db, 'notifications', id), data),
        markNotificationAsRead,
        markNotificationAsDismissed,

        // Evaluations
        evaluationForms,
        createEvaluationForm: async (form) => await addDoc(collection(db, 'evaluationForms'), { 
            ...form, 
            creatorId: currentUser?.id || 'admin',
            createdAt: new Date().toISOString() 
        }),
        updateEvaluationForm: async (id, data) => await updateDoc(doc(db, 'evaluationForms', id), data),
        deleteEvaluationForm: async (id) => await deleteDoc(doc(db, 'evaluationForms', id)),
        
        evaluationSubmissions,
        submitEvaluationResponse: async (response) => await addDoc(collection(db, 'evaluationSubmissions'), { ...response, submittedAt: new Date().toISOString() }),

        // Student Evaluation Templates
        studentEvaluationTemplates,
        createStudentEvaluationTemplate: async (template) => {
            const created = { ...template, createdAt: new Date().toISOString() };
            const docRef = await addDoc(collection(db, 'studentEvaluationTemplates'), created);
            setStudentEvaluationTemplates(prev => [...prev, { ...created, id: docRef.id }]);
            return docRef;
        },
        updateStudentEvaluationTemplate: async (id, data) => {
            await updateDoc(doc(db, 'studentEvaluationTemplates', id), data);
            setStudentEvaluationTemplates(prev => prev.map(t => t.id === id ? { ...t, ...data } : t));
        },
        deleteStudentEvaluationTemplate: async (id) => {
            await deleteDoc(doc(db, 'studentEvaluationTemplates', id));
            setStudentEvaluationTemplates(prev => prev.filter(t => t.id !== id));
        },

        // Parent Feedback Templates
        parentFeedbackTemplates,
        createParentFeedbackTemplate: async (template) => {
            const created = { ...template, createdAt: new Date().toISOString() };
            const docRef = await addDoc(collection(db, 'parentFeedbackTemplates'), created);
            setParentFeedbackTemplates(prev => [...prev, { ...created, id: docRef.id }]);
            return docRef;
        },
        updateParentFeedbackTemplate: async (id, data) => {
            await updateDoc(doc(db, 'parentFeedbackTemplates', id), data);
            setParentFeedbackTemplates(prev => prev.map(t => t.id === id ? { ...t, ...data } : t));
        },
        deleteParentFeedbackTemplate: async (id) => {
            await deleteDoc(doc(db, 'parentFeedbackTemplates', id));
            setParentFeedbackTemplates(prev => prev.filter(t => t.id !== id));
        },

        // Mentor Performance Leaderboard
        leaderboardRules,
        leaderboardCompletions,
        leaderboardSettings,
        addLeaderboardRule: async (rule) => await addDoc(collection(db, 'leaderboardRules'), { ...rule, createdAt: new Date().toISOString() }),
        updateLeaderboardRule: async (id, updates) => await updateDoc(doc(db, 'leaderboardRules', id), updates),
        deleteLeaderboardRule: async (id) => {
            // Also delete all completions for this rule
            const batch = writeBatch(db);
            batch.delete(doc(db, 'leaderboardRules', id));
            leaderboardCompletions.filter(c => c.ruleId === id).forEach(c => batch.delete(doc(db, 'leaderboardCompletions', c.id)));
            await batch.commit();
        },
        toggleLeaderboardCompletion: async (ruleId, mentorId, month, currentUser) => {
            const existing = leaderboardCompletions.find(c => c.ruleId === ruleId && c.mentorId === mentorId && c.month === month);
            if (existing) {
                await deleteDoc(doc(db, 'leaderboardCompletions', existing.id));
            } else {
                await addDoc(collection(db, 'leaderboardCompletions'), {
                    ruleId, mentorId, month,
                    completedAt: new Date().toISOString(),
                    markedBy: currentUser?.id || 'admin'
                });
            }
        },
        duplicateRulesForMonth: async (sourceMonth, targetMonth) => {
            const sourceRules = leaderboardRules.filter(r => r.month === sourceMonth);
            const batch = writeBatch(db);
            sourceRules.forEach(rule => {
                const newRef = doc(collection(db, 'leaderboardRules'));
                const { id, createdAt, ...rest } = rule;
                batch.set(newRef, { ...rest, month: targetMonth, createdAt: new Date().toISOString() });
            });
            await batch.commit();
        },
        updateLeaderboardSettings: async (settings) => {
            await setDoc(doc(db, 'settings', 'leaderboard'), settings, { merge: true });
            setLeaderboardSettings(prev => ({ ...prev, ...settings }));
        },

        // Student Assessments & Parent Feedback
        studentEvaluations,
        addStudentEvaluation: async (evaluation) => await addDoc(collection(db, 'studentEvaluations'), { ...evaluation, createdAt: new Date().toISOString() }),
        updateStudentEvaluation: async (id, data) => await updateDoc(doc(db, 'studentEvaluations', id), data),
        deleteStudentEvaluation: async (id) => await deleteDoc(doc(db, 'studentEvaluations', id)),
        
        parentFeedbacks,
        addParentFeedback: async (feedback) => await addDoc(collection(db, 'parentFeedbacks'), { ...feedback, status: 'pending', readByAdmin: false, submittedAt: new Date().toISOString() }),
        updateParentFeedbackStatusAndComment: async (id, data) => {
            await updateDoc(doc(db, 'parentFeedbacks', id), data);
            setParentFeedbacks(prev => prev.map(f => f.id === id ? { ...f, ...data } : f));
        },
        deleteParentFeedback: async (id) => await deleteDoc(doc(db, 'parentFeedbacks', id)),

        feedbackSettings,
        updateFeedbackSettings: async (classId, settings) => {
            await setDoc(doc(db, 'feedbackSettings', classId), { classId, ...settings }, { merge: true });
        },

        // Office & Fee Collection Management
        feeStructures,
        feePayments,
        validateOffice: (username, password) => {
            return (username === 'office' && password === 'Office123') ||
                   (username === officeCredentials.username && password === officeCredentials.password);
        },
        saveFeeStructure: async (targetId, structureData) => {
            const docRef = doc(db, 'feeStructures', targetId);
            await setDoc(docRef, { ...structureData, id: targetId, updatedAt: new Date().toISOString() }, { merge: true });
            setFeeStructures(prev => {
                const existing = prev.find(f => f.id === targetId);
                if (existing) {
                    return prev.map(f => f.id === targetId ? { ...f, ...structureData, updatedAt: new Date().toISOString() } : f);
                } else {
                    return [...prev, { id: targetId, ...structureData, updatedAt: new Date().toISOString() }];
                }
            });
        },
        recordFeePayment: async (paymentData) => {
            const year = new Date().getFullYear();
            const randomNum = Math.floor(1000 + Math.random() * 9000);
            const receiptId = paymentData.receiptId || `REC-${year}-${randomNum}`;
            const payload = {
                ...paymentData,
                receiptId,
                createdAt: new Date().toISOString(),
                paymentDate: paymentData.paymentDate || new Date().toISOString()
            };
            const docRef = await addDoc(collection(db, 'feePayments'), payload);
            const created = { ...payload, id: docRef.id };
            setFeePayments(prev => {
                if (prev.some(p => p.id === docRef.id)) return prev;
                return [...prev, created];
            });
            return created;
        },
        deleteFeePayment: async (paymentId) => {
            await deleteDoc(doc(db, 'feePayments', paymentId));
            setFeePayments(prev => prev.filter(p => p.id !== paymentId));
        },
        updateFeePayment: async (paymentId, updatedData) => {
            if (!paymentId) return;
            const payload = {
                ...updatedData,
                updatedAt: new Date().toISOString()
            };
            await updateDoc(doc(db, 'feePayments', paymentId), payload);
            setFeePayments(prev => prev.map(p => p.id === paymentId ? { ...p, ...payload } : p));
        },
        clearAllFeePayments: async () => {
            const snap = await getDocs(collection(db, 'feePayments'));
            const docs = snap.docs;
            if (docs.length === 0) return 0;
            
            for (let i = 0; i < docs.length; i += 500) {
                const batch = writeBatch(db);
                const chunk = docs.slice(i, i + 500);
                chunk.forEach(d => batch.delete(d.ref));
                await batch.commit();
            }
            setFeePayments([]);
            return docs.length;
        },
        sendStudentFeeNotification: async (studentId, title, body, remainingDues = 0) => {
            const payload = {
                title: title || '⚠️ Fee Payment Due Notice',
                body,
                message: body,
                senderName: 'Office Accounts',
                senderRole: 'Office',
                remainingDues: Number(remainingDues) || 0,
                audience: 'specific_student',
                targetId: studentId,
                type: 'fee_notice_popup',
                isPopup: true,
                isBrowserNotification: false,
                dismissedBy: [],
                readBy: [],
                createdAt: new Date().toISOString()
            };
            await addDoc(collection(db, 'notifications'), payload);
        }
    };

    // --- Global Bulk Excel/CSV Upload Processing (Persists across navigation) ---
    const [uploadingCSV, setUploadingCSV] = useState(false);
    const [uploadProgress, setUploadProgress] = useState({ current: 0, total: 0, percent: 0 });

    const parseCSVDate = (str) => {
        if (!str) return new Date().toISOString();
        const ddmmyyyyMatch = String(str).match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
        if (ddmmyyyyMatch) {
            const day = parseInt(ddmmyyyyMatch[1], 10);
            const month = parseInt(ddmmyyyyMatch[2], 10) - 1;
            const year = parseInt(ddmmyyyyMatch[3], 10);
            const dateObj = new Date(year, month, day);
            if (!isNaN(dateObj.getTime())) {
                return dateObj.toISOString();
            }
        }
        const parsed = new Date(str);
        if (!isNaN(parsed.getTime())) {
            return parsed.toISOString();
        }
        return new Date().toISOString();
    };

    const handleBulkCSVUpload = async (file, showAlert) => {
        if (!file) return;

        setUploadingCSV(true);
        setUploadProgress({ current: 0, total: 0, percent: 0 });

        try {
            const rows = await parseCSV(file, 'fee_payments');
            if (!rows || rows.length === 0) {
                if (showAlert) showAlert('CSV Empty', 'The selected CSV file contains no data rows.', 'warning');
                return;
            }

            const totalRows = rows.length;
            let successCount = 0;
            let skippedCount = 0;
            const skippedLog = [];

            const instNames = {
                inst1: 'Installment 1 (Admission)',
                inst2: 'Installment 2 (Mid-Term)',
                inst3: 'Installment 3 (Final Term)'
            };

            const studentPoolList = (allStudents && allStudents.length > 0) ? allStudents : (students || []);
            const activeStudents = studentPoolList.filter(s => s.status === 'Active' || s.status === 'active' || s.status === 'Payment Pending');

            for (let i = 0; i < totalRows; i++) {
                const current = i + 1;
                const percent = Math.round((current / totalRows) * 100);
                setUploadProgress({ current, total: totalRows, percent });

                const r = rows[i];
                const regNo = (r.registerno || r.regno || r['register no'] || r['reg no'] || '').trim().toLowerCase();
                const sName = (r.studentname || r.name || r['student name'] || '').trim().toLowerCase();

                if (!regNo && !sName) {
                    skippedCount++;
                    continue;
                }

                const matchedStudent = activeStudents.find(s => {
                    const sReg = (s.registerNo || '').trim().toLowerCase();
                    const sN = (s.name || '').trim().toLowerCase();
                    if (regNo && sReg === regNo) return true;
                    if (sName && sN === sName) return true;
                    return false;
                });

                if (!matchedStudent) {
                    skippedCount++;
                    skippedLog.push(`Row ${i + 2}: Student not found (${regNo || sName})`);
                    continue;
                }

                const rawMode = (r.paymentmode || r.mode || r['payment mode'] || 'Cash').trim();
                let paymentMode = 'Cash';
                if (/upi|gpay|phonepe/i.test(rawMode)) paymentMode = 'UPI';
                else if (/bank|neft|imps|transfer/i.test(rawMode)) paymentMode = 'Bank Transfer';
                else if (/cheque|check/i.test(rawMode)) paymentMode = 'Cheque';
                else paymentMode = 'Cash';

                const academicYear = '2026-2027';

                const rawDate = r.paymentdate || r['payment date'] || r.date || r.createdat || r['created at'];
                const paymentDate = parseCSVDate(rawDate);
                const remarks = r.remarks || 'Bulk CSV Import';

                const studentClassObj = (classes || []).find(c => c.id === matchedStudent.classId);
                const classNameStr = studentClassObj ? `${studentClassObj.name}-${studentClassObj.division}` : (matchedStudent.className || 'N/A');

                // 1. Process ApplicableAmount if present (supports 0 for fee exempt/scholarship)
                const rawApplicable = r.applicableamount || r['applicable amount'] || r['applicable_amount'] || r.applicableAmount;
                const appAmount = Number(rawApplicable);
                if (rawApplicable !== undefined && rawApplicable !== '' && !isNaN(appAmount) && appAmount >= 0) {
                    const part = appAmount === 0 ? 0 : Math.floor(appAmount / 3);
                    const remainder = appAmount === 0 ? 0 : appAmount - (part * 2);
                    const feeStructPayload = {
                        targetType: 'student',
                        targetId: matchedStudent.id,
                        totalAmount: appAmount,
                        sumInstallments: appAmount,
                        installments: {
                            inst1: { amount: part, name: 'Installment 1 (Admission)', dueDate: '2026-05-30' },
                            inst2: { amount: part, name: 'Installment 2 (Mid-Term)', dueDate: '2026-09-30' },
                            inst3: { amount: remainder, name: 'Installment 3 (Final Term)', dueDate: '2027-01-30' }
                        },
                        updatedAt: new Date().toISOString()
                    };
                    try {
                        const docRef = doc(db, 'feeStructures', matchedStudent.id);
                        await setDoc(docRef, { ...feeStructPayload, id: matchedStudent.id, updatedAt: new Date().toISOString() }, { merge: true });
                        setFeeStructures(prev => {
                            const existing = prev.find(f => f.id === matchedStudent.id);
                            if (existing) {
                                return prev.map(f => f.id === matchedStudent.id ? { ...f, ...feeStructPayload } : f);
                            } else {
                                return [...prev, { id: matchedStudent.id, ...feeStructPayload }];
                            }
                        });
                    } catch (e) {
                        console.error('Error updating fee structure for student:', matchedStudent.id, e);
                    }
                }

                // Check 3 separate installment columns
                const valInst1 = Number(r.installment1 || r['installment 1'] || r['installment_1'] || r.inst1 || r['inst 1'] || 0);
                const valInst2 = Number(r.installment2 || r['installment 2'] || r['installment_2'] || r.inst2 || r['inst 2'] || 0);
                const valInst3 = Number(r.installment3 || r['installment 3'] || r['installment_3'] || r.inst3 || r['inst 3'] || 0);

                const hasMultiInst = (!isNaN(valInst1) && valInst1 > 0) || (!isNaN(valInst2) && valInst2 > 0) || (!isNaN(valInst3) && valInst3 > 0);

                if (hasMultiInst) {
                    const instItems = [
                        { key: 'inst1', amount: valInst1 },
                        { key: 'inst2', amount: valInst2 },
                        { key: 'inst3', amount: valInst3 }
                    ];

                    for (const instItem of instItems) {
                        if (!isNaN(instItem.amount) && instItem.amount > 0) {
                            const payload = {
                                studentId: matchedStudent.id,
                                studentName: matchedStudent.name,
                                registerNo: matchedStudent.registerNo || 'N/A',
                                classId: matchedStudent.classId || '',
                                className: classNameStr,
                                installmentKey: instItem.key,
                                installmentName: instNames[instItem.key] || instItem.key,
                                amountPaid: instItem.amount,
                                paymentMode,
                                academicYear,
                                paymentDate,
                                remarks,
                                receivedBy: 'Office Accountant (CSV)'
                            };

                            const existingPayment = (feePayments || []).find(p => 
                                p.studentId === matchedStudent.id && 
                                p.installmentKey === instItem.key && 
                                (p.academicYear || '2026-2027') === academicYear
                            );

                            try {
                                if (existingPayment) {
                                    const payRef = doc(db, 'feePayments', existingPayment.id);
                                    await updateDoc(payRef, { ...payload, updatedAt: new Date().toISOString() });
                                    setFeePayments(prev => prev.map(p => p.id === existingPayment.id ? { ...p, ...payload } : p));
                                } else {
                                    const year = new Date().getFullYear();
                                    const randomNum = Math.floor(1000 + Math.random() * 9000);
                                    const receiptId = payload.receiptId || `REC-${year}-${randomNum}`;
                                    const fullPayload = { ...payload, receiptId, createdAt: new Date().toISOString() };
                                    const docRef = await addDoc(collection(db, 'feePayments'), fullPayload);
                                    setFeePayments(prev => {
                                        if (prev.some(p => p.id === docRef.id)) return prev;
                                        return [...prev, { ...fullPayload, id: docRef.id }];
                                    });
                                }
                                successCount++;
                            } catch (err) {
                                console.error(`Failed to record ${instItem.key} for row ${i + 2}:`, err);
                                skippedCount++;
                                skippedLog.push(`Row ${i + 2}: Error saving payment for ${instItem.key}`);
                            }
                        }
                    }
                } else {
                    const rawAmount = r.amountpaid || r.amount || r['amount paid'] || r['amount'];
                    const amount = Number(rawAmount);

                    if (isNaN(amount) || amount <= 0) {
                        if (isNaN(appAmount) || appAmount <= 0) {
                            skippedCount++;
                            skippedLog.push(`Row ${i + 2}: Invalid amount (${rawAmount})`);
                        }
                        continue;
                    }

                    const rawInst = (r.installmentkey || r.installment || r['installment key'] || r['installment'] || 'inst1').trim().toLowerCase();
                    let installmentKey = 'inst1';
                    if (rawInst.includes('2') || rawInst.includes('mid')) installmentKey = 'inst2';
                    else if (rawInst.includes('3') || rawInst.includes('final')) installmentKey = 'inst3';

                    const payload = {
                        studentId: matchedStudent.id,
                        studentName: matchedStudent.name,
                        registerNo: matchedStudent.registerNo || 'N/A',
                        classId: matchedStudent.classId || '',
                        className: classNameStr,
                        installmentKey,
                        installmentName: instNames[installmentKey] || installmentKey,
                        amountPaid: amount,
                        paymentMode,
                        academicYear,
                        paymentDate,
                        remarks,
                        receivedBy: 'Office Accountant (CSV)'
                    };

                    const existingPayment = (feePayments || []).find(p => 
                        p.studentId === matchedStudent.id && 
                        p.installmentKey === installmentKey && 
                        (p.academicYear || '2026-2027') === academicYear
                    );

                    try {
                        if (existingPayment) {
                            const payRef = doc(db, 'feePayments', existingPayment.id);
                            await updateDoc(payRef, { ...payload, updatedAt: new Date().toISOString() });
                            setFeePayments(prev => prev.map(p => p.id === existingPayment.id ? { ...p, ...payload } : p));
                        } else {
                            const year = new Date().getFullYear();
                            const randomNum = Math.floor(1000 + Math.random() * 9000);
                            const receiptId = payload.receiptId || `REC-${year}-${randomNum}`;
                            const fullPayload = { ...payload, receiptId, createdAt: new Date().toISOString() };
                            const docRef = await addDoc(collection(db, 'feePayments'), fullPayload);
                            setFeePayments(prev => {
                                if (prev.some(p => p.id === docRef.id)) return prev;
                                return [...prev, { ...fullPayload, id: docRef.id }];
                            });
                        }
                        successCount++;
                    } catch (err) {
                        console.error(`Failed to record row ${i + 2}:`, err);
                        skippedCount++;
                        skippedLog.push(`Row ${i + 2}: System error saving payment`);
                    }
                }
            }

            if (successCount > 0) {
                let msg = `Successfully imported and recorded ${successCount} fee payment(s)!`;
                if (skippedCount > 0) {
                    msg += ` (${skippedCount} item(s) skipped: check reg numbers / amounts)`;
                }
                if (showAlert) showAlert('CSV Upload Complete', msg, 'success');
            } else {
                if (showAlert) showAlert('CSV Upload Failed', `Could not process payments. ${skippedLog.slice(0, 3).join('; ')}`, 'error');
            }
        } catch (err) {
            console.error('Error parsing CSV file:', err);
            if (showAlert) showAlert('CSV Error', 'Failed to parse CSV file: ' + err.message, 'error');
        } finally {
            setUploadingCSV(false);
            setUploadProgress({ current: 0, total: 0, percent: 0 });
        }
    };

    const combinedValue = {
        ...value,
        uploadingCSV,
        uploadProgress,
        handleBulkCSVUpload
    };

    return (
        <DataContext.Provider value={combinedValue}>
            {children}
            {/* Global Persistent Floating Upload Progress Card (persists across tab/page navigation) */}
            {uploadingCSV && (
                <div className="fixed bottom-6 right-6 z-[9999] bg-slate-900 text-white px-5 py-4 rounded-2xl shadow-2xl border border-slate-700 max-w-sm w-full animate-in slide-in-from-bottom-5 duration-200">
                    <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                            <Loader2 className="w-4 h-4 text-indigo-400 animate-spin" />
                            <span className="text-xs font-bold tracking-wide">Processing Excel Import</span>
                        </div>
                        <span className="text-xs font-black text-emerald-400 bg-emerald-950/80 px-2 py-0.5 rounded-md border border-emerald-800/50">
                            {uploadProgress.percent}%
                        </span>
                    </div>
                    <div className="w-full bg-slate-800 rounded-full h-2.5 overflow-hidden mb-2">
                        <div 
                            className="bg-gradient-to-r from-indigo-500 via-purple-500 to-emerald-400 h-full transition-all duration-150 rounded-full"
                            style={{ width: `${uploadProgress.percent}%` }}
                        />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
                        <span>Row: <strong className="text-white">{uploadProgress.current}</strong> / {uploadProgress.total}</span>
                        <span>Saving records...</span>
                    </div>
                </div>
            )}
        </DataContext.Provider>
    );
};

export default DataContext;
