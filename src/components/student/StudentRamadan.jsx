import React, { useState, useEffect, useMemo } from 'react';
import { useData } from '../../contexts/DataContext';
import { useUI } from '../../contexts/UIContext';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { ConfirmationModal } from '../ui/ConfirmationModal';
import { BookOpen, Moon, Calendar, Trophy, CheckCircle2, ChevronLeft, ChevronRight, X, Edit2, Medal } from 'lucide-react';
import { getQuranProgressStats, TOTAL_QURAN_PAGES, TOTAL_JUZ } from '../../utils/quranUtils';
import { clsx } from 'clsx';
import confetti from 'canvas-confetti';
import { ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';

// Ramadan 30-day constant
const RAMADAN_DAYS = Array.from({ length: 30 }, (_, i) => i + 1);

// zIndex keeps the confetti above the success popup
const celebrate = (big = false) => {
    const shot = { zIndex: 200, disableForReducedMotion: true, colors: ['#9333EA', '#4F46E5', '#10B981', '#FBBF24'] };
    confetti({ ...shot, particleCount: big ? 160 : 90, spread: big ? 110 : 75, origin: { y: 0.65 } });
    if (big) {
        confetti({ ...shot, particleCount: 80, angle: 60, spread: 60, origin: { x: 0, y: 0.7 } });
        confetti({ ...shot, particleCount: 80, angle: 120, spread: 60, origin: { x: 1, y: 0.7 } });
    }
};

const StudentRamadan = () => {
    const { currentUser, students, quranProgress, quranProgressReady, updateQuranProgress, ramadanLogs, addRamadanLog, updateRamadanLog, deleteRamadanLog, requireFeature } = useData();
    const { showAlert } = useUI();

    // --- State: Quran Tracker ---
    const [pageInput, setPageInput] = useState('');
    const [currentQuranData, setCurrentQuranData] = useState(null);
    const [isSavingQuran, setIsSavingQuran] = useState(false);

    // --- State: Fasting Tracker ---
    const [selectedDay, setSelectedDay] = useState(null);
    const [fastingStatus, setFastingStatus] = useState(''); // 'Fasting', 'Not Fasting', 'Excused'
    const [activeTab, setActiveTab] = useState('fasting'); // 'fasting' | 'quran'

    // --- State: Modals ---
    const [isKhatmModalOpen, setIsKhatmModalOpen] = useState(false);
    const [isEditKhatmOpen, setIsEditKhatmOpen] = useState(false);
    const [editKhatmCount, setEditKhatmCount] = useState('');

    // Load only the data the open tab shows
    const neededFeature = activeTab === 'quran' ? 'quranProgress' : 'ramadan';
    useEffect(() => requireFeature(neededFeature), [requireFeature, neededFeature]);

    // Load Data
    useEffect(() => {
        if (currentUser) {
            // Load Quran Progress
            const studentQuran = quranProgress.find(q => q.studentId === currentUser.id);
            if (studentQuran) {
                setCurrentQuranData(studentQuran);
                setPageInput(studentQuran.lastPage || '');
            } else {
                setCurrentQuranData({ lastPage: 0, completedKhatms: 0, juz: 1 });
            }
        }
    }, [currentUser, quranProgress]);

    // Calculate Personal Rankings
    const { fastingRank, quranRank, fastingLeaderboard, quranLeaderboard } = useMemo(() => {
        if (!currentUser || !currentUser.classId || !students) return { fastingRank: null, quranRank: null, fastingLeaderboard: [], quranLeaderboard: [] };

        // 1. Get all students in my class
        const myClassStudents = students.filter(s => s.classId === currentUser.classId && s.status === 'Active');

        // 2. Fasting Rankings List
        const fastingList = myClassStudents.map(student => {
            const fLogs = ramadanLogs.filter(log => log.studentId === student.id && log.status === 'Fasting');
            return { id: student.id, name: student.name, totalFasts: fLogs.length };
        }).sort((a, b) => {
            if (b.totalFasts !== a.totalFasts) return b.totalFasts - a.totalFasts;
            if (a.id === currentUser?.id) return -1;
            if (b.id === currentUser?.id) return 1;
            return a.name.localeCompare(b.name);
        });

        // Assign rank to fastingList (handling ties)
        let currentFastingRank = 1;
        fastingList.forEach((s, i) => {
            if (i > 0 && s.totalFasts !== fastingList[i - 1].totalFasts) {
                currentFastingRank = i + 1;
            }
            s.rank = currentFastingRank;
        });

        const myFastingData = fastingList.find(s => s.id === currentUser.id);
        const fRank = myFastingData ? myFastingData.rank : null;

        // 3. Quran Rankings List
        const quranList = myClassStudents.map(student => {
            const p = quranProgress.find(q => q.studentId === student.id) || { completedKhatms: 0, juz: 1, lastPage: 0 };
            return {
                id: student.id,
                name: student.name,
                completedKhatms: p.completedKhatms || 0,
                juz: p.juz || 1,
                lastPage: p.lastPage || 0
            };
        }).sort((a, b) => {
            if (b.completedKhatms !== a.completedKhatms) return b.completedKhatms - a.completedKhatms;
            if (b.juz !== a.juz) return b.juz - a.juz;
            if (b.lastPage !== a.lastPage) return b.lastPage - a.lastPage;
            if (a.id === currentUser?.id) return -1;
            if (b.id === currentUser?.id) return 1;
            return a.name.localeCompare(b.name);
        });

        // Assign rank to quranList (handling ties)
        let currentQuranRank = 1;
        const isTie = (a, b) => a.completedKhatms === b.completedKhatms && a.juz === b.juz && a.lastPage === b.lastPage;
        quranList.forEach((s, i) => {
            if (i > 0 && !isTie(s, quranList[i - 1])) {
                currentQuranRank = i + 1;
            }
            s.rank = currentQuranRank;
        });

        const myQuranData = quranList.find(s => s.id === currentUser.id);
        const qRank = myQuranData ? myQuranData.rank : null;

        return { fastingRank: fRank, quranRank: qRank, fastingLeaderboard: fastingList, quranLeaderboard: quranList };
    }, [currentUser, students, ramadanLogs, quranProgress]);

    // Handle Fasting Submission
    const handleFastingSubmit = async (day, status) => {
        if (!currentUser) return;

        const dateStr = new Date().toISOString().split('T')[0]; // Current date as record date
        const existingLog = ramadanLogs.find(log => log.studentId === currentUser.id && parseInt(log.dayNumber) === parseInt(day));

        try {
            if (status === 'Clear') {
                if (existingLog) await deleteRamadanLog(existingLog.id);
            } else if (existingLog) {
                await updateRamadanLog(existingLog.id, { status, date: dateStr });
            } else {
                await addRamadanLog({
                    studentId: currentUser.id,
                    dayNumber: day,
                    date: dateStr,
                    status
                });
            }
            setSelectedDay(null);
        } catch (error) {
            console.error('Failed to save fasting status:', error);
            showAlert('Not Saved', 'Your fasting status could not be saved. Please try again.', 'error');
        }
    };

    // Get Log for a specific day
    const getLogForDay = (day) => {
        return ramadanLogs.find(log => log.studentId === currentUser?.id && parseInt(log.dayNumber) === parseInt(day));
    };

    // Saves Quran progress and reports failures. Returns true when saved.
    const saveQuranProgress = async (data) => {
        // Never save before the current progress has loaded: it would overwrite the Khatm count
        if (!quranProgressReady || isSavingQuran) return false;
        setIsSavingQuran(true);
        try {
            await updateQuranProgress(currentUser.id, data);
            return true;
        } catch (error) {
            console.error('Failed to save Quran progress:', error);
            showAlert('Not Saved', 'Your progress could not be saved. Please check your connection and try again.', 'error');
            return false;
        } finally {
            setIsSavingQuran(false);
        }
    };

    // Handle Quran Page Update
    const handlePageSubmit = async () => {
        if (!currentUser || !pageInput) return;
        let newPage = parseInt(pageInput, 10);

        if (isNaN(newPage) || newPage < 1 || newPage > TOTAL_QURAN_PAGES) {
            showAlert('Invalid Page', `Please enter a valid page number (1-${TOTAL_QURAN_PAGES})`, 'warning');
            return;
        }

        if (newPage === currentQuranData?.lastPage) {
            showAlert('Already Saved', `Page ${newPage} is already your saved page.`, 'info');
            return;
        }

        let khatms = currentQuranData?.completedKhatms || 0;
        let isKhatmTriggered = false;

        // Auto-increment Khatm if they land on the final page (604)
        if (newPage === 604) {
            khatms += 1;
            newPage = 1; // Reset tracker back to beginning for the next recital
            isKhatmTriggered = true;
        }
        // If they wrap around (e.g. going from 600 back to 5) assume Khatm completed
        else if (currentQuranData && currentQuranData.lastPage > 550 && newPage < 50) {
            khatms += 1;
            isKhatmTriggered = true;
        }

        const stats = getQuranProgressStats(newPage);

        const saved = await saveQuranProgress({
            lastPage: newPage,
            juz: stats.currentJuz,
            completedKhatms: khatms
        });
        if (!saved) return;

        celebrate(isKhatmTriggered);
        if (isKhatmTriggered) {
            showAlert('Mashallah! 🎉', 'You have completed a Khatm! Your total count has been increased.', 'success');
            setPageInput(String(newPage));
        } else {
            showAlert('Mashallah! 🎉', `Page ${newPage} saved. You are in Juz ${stats.currentJuz}. Keep going!`, 'success');
        }
    };

    const handleManualKhatm = () => {
        setIsKhatmModalOpen(true);
    };

    const confirmManualKhatm = async () => {
        if (!currentUser) return;
        const saved = await saveQuranProgress({
            lastPage: 1,
            juz: 1,
            completedKhatms: (currentQuranData?.completedKhatms || 0) + 1
        });
        if (!saved) return;
        setPageInput(1);
        celebrate(true);
        showAlert('Mashallah! 🎉', 'You have completed a Khatm! Your total count has been increased.', 'success');
    };

    const handleEditKhatmSubmit = async () => {
        if (!currentUser) return;
        const newCount = parseInt(editKhatmCount, 10);
        if (isNaN(newCount) || newCount < 0) {
            showAlert('Invalid Number', 'Please enter a valid positive number', 'warning');
            return;
        }

        const saved = await saveQuranProgress({ completedKhatms: newCount });
        if (saved) setIsEditKhatmOpen(false);
    };

    if (!currentUser || !currentQuranData) return null;

    const stats = getQuranProgressStats(currentQuranData.lastPage || 1);
    const ringData = [
        { name: 'Completed', value: stats.globalProgressPercentage },
        { name: 'Remaining', value: 100 - stats.globalProgressPercentage }
    ];

    // Fasting Summary Stats
    const myLogs = ramadanLogs.filter(l => l.studentId === currentUser.id);
    const fastingCount = myLogs.filter(l => l.status === 'Fasting').length;
    const notFastingCount = myLogs.filter(l => l.status === 'Not Fasting').length;
    const excusedCount = myLogs.filter(l => l.status === 'Excused').length;

    const renderLeaderboard = (data, type) => {
        if (!data || data.length === 0) return null;

        return (
            <Card className="mt-8 border border-gray-100 shadow-sm bg-white overflow-hidden rounded-3xl">
                <div className={`p-5 border-b ${type === 'fasting' ? 'bg-indigo-50/50 border-indigo-100' : 'bg-purple-50/50 border-purple-100'}`}>
                    <h3 className={`font-black flex items-center gap-2 ${type === 'fasting' ? 'text-indigo-900' : 'text-purple-900'}`}>
                        <Trophy className={`w-5 h-5 ${type === 'fasting' ? 'text-indigo-500' : 'text-purple-500'}`} />
                        Class Top 10
                    </h3>
                </div>
                
                {/* Mobile Card View */}
                <div className="md:hidden divide-y divide-gray-50">
                    {data.slice(0, 10).map((student) => {
                        const isMe = student.id === currentUser?.id;
                        return (
                            <div key={student.id} className={clsx("p-4 flex items-center justify-between", isMe && (type === 'fasting' ? "bg-indigo-50/50" : "bg-purple-50/50"))}>
                                <div className="flex items-center gap-4">
                                    <div className="w-8 h-8 flex items-center justify-center shrink-0">
                                        {student.rank === 1 ? <Trophy className="w-5 h-5 text-yellow-500" /> :
                                            student.rank === 2 ? <Medal className="w-5 h-5 text-gray-400" /> :
                                                student.rank === 3 ? <Medal className="w-5 h-5 text-orange-600" /> :
                                                    <span className="text-sm font-black text-gray-400">{student.rank}</span>}
                                    </div>
                                    <div>
                                        <p className="font-black text-gray-900 text-sm flex items-center gap-2">
                                            {student.name}
                                            {isMe && <span className="text-[8px] font-black px-1.5 py-0.5 bg-white text-gray-400 rounded border border-gray-100 uppercase tracking-widest">YOU</span>}
                                        </p>
                                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-tighter">
                                            {type === 'fasting' ? 'Fasting Record' : `Juz ${student.juz} • Pg ${student.lastPage}`}
                                        </p>
                                    </div>
                                </div>
                                <div className="text-right">
                                    <p className={clsx("text-lg font-black leading-none", type === 'fasting' ? 'text-indigo-600' : 'text-purple-600')}>
                                        {type === 'fasting' ? student.totalFasts : student.completedKhatms}
                                    </p>
                                    <p className="text-[8px] font-black text-gray-400 uppercase tracking-widest mt-1">
                                        {type === 'fasting' ? 'Fasts' : 'Khatms'}
                                    </p>
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Desktop Table View */}
                <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                        <thead className="bg-gray-50 text-gray-500 text-xs uppercase font-semibold">
                            <tr>
                                <th className="p-4 w-16 text-center">Rank</th>
                                <th className="p-4">Student</th>
                                {type === 'fasting' ? (
                                    <th className="p-4 text-right">Total Fasts</th>
                                ) : (
                                    <th className="p-4 text-right">Progress</th>
                                )}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 text-sm">
                            {data.map((student) => {
                                const isMe = student.id === currentUser?.id;
                                return (
                                    <tr key={student.id} className={clsx("hover:bg-gray-50 transition-colors", isMe && (type === 'fasting' ? "bg-indigo-50 hover:bg-indigo-100" : "bg-purple-50 hover:bg-purple-100"))}>
                                        <td className="p-4 text-center flex justify-center items-center">
                                            {student.rank === 1 ? <Trophy className="w-5 h-5 text-yellow-500" /> :
                                                student.rank === 2 ? <Medal className="w-5 h-5 text-gray-400" /> :
                                                    student.rank === 3 ? <Medal className="w-5 h-5 text-amber-600" /> :
                                                        <span className="text-sm font-bold text-gray-500 w-5 text-center">{student.rank}</span>}
                                        </td>
                                        <td className="p-4">
                                            <div className="font-semibold text-gray-900 flex items-center gap-2">
                                                {student.name}
                                                {isMe && <span className={`px-2 py-0.5 text-[10px] items-center justify-center font-bold tracking-wider rounded-full ${type === 'fasting' ? 'bg-indigo-100 text-indigo-700' : 'bg-purple-100 text-purple-700'}`}>YOU</span>}
                                            </div>
                                        </td>
                                        <td className="p-4 text-right">
                                            {type === 'fasting' ? (
                                                <span className="font-bold text-indigo-700">{student.totalFasts}</span>
                                            ) : (
                                                <div className="flex flex-col items-end">
                                                    <span className="font-bold text-purple-700">{student.completedKhatms} <span className="text-xs font-normal text-purple-600">Khatms</span></span>
                                                    <span className="text-xs text-gray-500">Juz {student.juz} • Pg {student.lastPage}</span>
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </Card>
        );
    };

    return (
        <div className="p-4 sm:p-8 max-w-5xl mx-auto space-y-6 sm:space-y-8 animate-fadeIn">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <h1 className="text-3xl font-bold text-gray-900 flex items-center gap-3">
                    <Moon className="w-8 h-8 text-indigo-600" />
                    Ramadan Tracker
                </h1>

                {/* Personal Rank Cards */}
                <div className="flex flex-row gap-3 w-full md:w-auto overflow-x-auto pb-2 md:pb-0 hide-scrollbar shrink-0">
                    {fastingRank && activeTab === 'fasting' && (
                        <div className="bg-gradient-to-br from-indigo-50 to-blue-50 border border-indigo-100 rounded-2xl p-3 flex items-center gap-4 min-w-[140px] shadow-sm">
                            <div className="bg-indigo-100 p-2 rounded-xl text-indigo-600">
                                <Trophy className="w-6 h-6" />
                            </div>
                            <div>
                                <p className="text-[11px] font-bold text-indigo-600 uppercase tracking-wider mb-0.5">Fasting Rank</p>
                                <p className="text-xl font-extrabold text-indigo-900 leading-none">#{fastingRank}</p>
                            </div>
                        </div>
                    )}
                    {quranRank && activeTab === 'quran' && (
                        <div className="bg-gradient-to-br from-purple-50 to-fuchsia-50 border border-purple-100 rounded-2xl p-3 flex items-center gap-4 min-w-[140px] shadow-sm">
                            <div className="bg-purple-100 p-2 rounded-xl text-purple-600">
                                <Trophy className="w-6 h-6" />
                            </div>
                            <div>
                                <p className="text-[11px] font-bold text-purple-600 uppercase tracking-wider mb-0.5">Quran Rank</p>
                                <p className="text-xl font-extrabold text-purple-900 leading-none">#{quranRank}</p>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Tabs */}
            <div className="flex bg-white p-1 rounded-xl border border-gray-200 w-full sm:w-auto shadow-sm inline-flex mb-2">
                <button
                    onClick={() => setActiveTab('fasting')}
                    className={clsx(
                        "flex items-center gap-2 px-6 py-2.5 text-sm font-bold rounded-lg transition-all flex-1 sm:flex-none justify-center",
                        activeTab === 'fasting'
                            ? "bg-indigo-50 text-indigo-700 shadow-sm border border-indigo-100/50"
                            : "text-gray-500 hover:bg-gray-50 hover:text-gray-900"
                    )}
                >
                    <Calendar className="w-5 h-5" />
                    Fasting Tracker
                </button>
                <button
                    onClick={() => setActiveTab('quran')}
                    className={clsx(
                        "flex items-center gap-2 px-6 py-2.5 text-sm font-bold rounded-lg transition-all flex-1 sm:flex-none justify-center",
                        activeTab === 'quran'
                            ? "bg-purple-50 text-purple-700 shadow-sm border border-purple-100/50"
                            : "text-gray-500 hover:bg-gray-50 hover:text-gray-900"
                    )}
                >
                    <BookOpen className="w-5 h-5" />
                    Quran Progress
                </button>
            </div>

            {/* --- Fasting Tracker Section --- */}
            {activeTab === 'fasting' && (
                <div className="space-y-6 animate-fadeIn">
                    <Card className="p-6 bg-white overflow-hidden shadow-sm border border-gray-100">
                        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
                            <div>
                                <h2 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                                    <Calendar className="w-6 h-6 text-indigo-500" />
                                    Daily Fasting Tracker
                                </h2>
                                <p className="text-gray-500">Mark your fasting status for all 30 days of Ramadan.</p>
                            </div>
                            <div className="grid grid-cols-3 gap-2 sm:gap-3 md:flex md:gap-6 mt-5 md:mt-0 w-full md:w-auto">
                                {/* Fasting Badge */}
                                <div className="flex items-center justify-between bg-[#e6fceb] rounded-full py-1.5 px-1.5 md:py-2.5 md:px-3 shadow-none">
                                    <div className="flex items-center gap-1.5 md:gap-3 pl-1 md:pl-2">
                                        <div className="w-2.5 h-2.5 md:w-4 md:h-4 rounded-full bg-[#00C853] shrink-0"></div>
                                        <span className="text-[#00C853] font-bold text-[11px] sm:text-[14px] md:text-[22px] leading-none tracking-tight">Fasted</span>
                                    </div>
                                    <div className="flex items-center justify-center bg-[#00C853] text-white font-bold text-[11px] sm:text-[13px] md:text-[20px] min-w-[22px] md:min-w-[40px] h-[22px] md:h-[40px] px-1.5 md:px-2 rounded-[8px] md:rounded-[14px] leading-none ml-2 md:ml-4 shrink-0">
                                        {fastingCount}
                                    </div>
                                </div>

                                {/* Missed Badge */}
                                <div className="flex items-center justify-between bg-[#fcedee] rounded-full py-1.5 px-1.5 md:py-2.5 md:px-3 shadow-none">
                                    <div className="flex items-center gap-1.5 md:gap-3 pl-1 md:pl-2">
                                        <div className="w-2.5 h-2.5 md:w-4 md:h-4 rounded-full bg-[#FF3B43] shrink-0"></div>
                                        <span className="text-[#FF3B43] font-bold text-[11px] sm:text-[14px] md:text-[22px] leading-none tracking-tight">Missed</span>
                                    </div>
                                    <div className="flex items-center justify-center bg-[#FF3B43] text-white font-bold text-[11px] sm:text-[13px] md:text-[20px] min-w-[22px] md:min-w-[40px] h-[22px] md:h-[40px] px-1.5 md:px-2 rounded-[8px] md:rounded-[14px] leading-none ml-2 md:ml-4 shrink-0">
                                        {notFastingCount}
                                    </div>
                                </div>

                                {/* Excused Badge */}
                                <div className="flex items-center justify-between bg-[#fff6cc] rounded-full py-1.5 px-1.5 md:py-2.5 md:px-3 shadow-none">
                                    <div className="flex items-center gap-1.5 md:gap-3 pl-1 md:pl-2">
                                        <div className="w-2.5 h-2.5 md:w-4 md:h-4 rounded-full bg-[#F5B000] shrink-0"></div>
                                        <span className="text-[#F5B000] font-bold text-[11px] sm:text-[14px] md:text-[22px] leading-none tracking-tight">Excused</span>
                                    </div>
                                    <div className="flex items-center justify-center bg-[#F5B000] text-white font-bold text-[11px] sm:text-[13px] md:text-[20px] min-w-[22px] md:min-w-[40px] h-[22px] md:h-[40px] px-1.5 md:px-2 rounded-[8px] md:rounded-[14px] leading-none ml-2 md:ml-4 shrink-0">
                                        {excusedCount}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="grid grid-cols-5 md:grid-cols-10 gap-2 sm:gap-4 mt-6">
                            {RAMADAN_DAYS.map(day => {
                                const log = getLogForDay(day);
                                let bgClass = "bg-white hover:bg-indigo-50 border-gray-100 text-gray-400";
                                if (log?.status === 'Fasting') bgClass = "bg-green-500 border-green-500 text-white font-black shadow-lg shadow-green-100";
                                if (log?.status === 'Not Fasting') bgClass = "bg-red-500 border-red-500 text-white font-black shadow-lg shadow-red-100";
                                if (log?.status === 'Excused') bgClass = "bg-orange-500 border-orange-500 text-white font-black shadow-lg shadow-orange-100";

                                return (
                                    <button
                                        key={day}
                                        onClick={() => setSelectedDay(parseInt(day))}
                                        className={clsx(
                                            "aspect-square flex flex-col items-center justify-center rounded-2xl border transition-all duration-200 active:scale-95",
                                            bgClass
                                        )}
                                    >
                                        <span className="text-[8px] uppercase tracking-widest font-black opacity-60 mb-1">Day</span>
                                        <span className="text-lg font-black leading-none">{day}</span>
                                    </button>
                                );
                            })}
                        </div>

                        {/* Day Selection Action Panel */}
                        {selectedDay && (
                            <>
                                {/* Mobile Backdrop - NO BLUR */}
                                <div
                                    className="fixed inset-0 bg-black/40 z-40 animate-fadeIn"
                                    onClick={() => setSelectedDay(null)}
                                />

                                <div className="fixed inset-x-4 bottom-6 md:inset-auto md:top-1/2 md:left-1/2 md:-translate-x-1/2 md:-translate-y-1/2 z-50 bg-white rounded-3xl p-5 shadow-2xl animate-slideUp max-w-[340px] mx-auto border border-gray-100">
                                    <h3 className="font-bold text-[17px] text-gray-800 mb-5 flex items-center justify-between px-1">
                                        <span>Update status for Day {selectedDay}</span>
                                        <button className="p-1.5 bg-gray-200 text-gray-600 hover:bg-gray-300 rounded-full transition-colors" onClick={() => setSelectedDay(null)}>
                                            <X className="w-5 h-5" />
                                        </button>
                                    </h3>
                                    <div className="grid grid-cols-2 gap-3">
                                        <button
                                            onClick={() => handleFastingSubmit(selectedDay, 'Fasting')}
                                            className="py-3 px-2 bg-[#fdfdfd] border-2 border-[#10B981] text-[#10B981] font-semibold text-sm rounded-xl shadow-[0_4px_14px_0_rgba(16,185,129,0.25)] active:scale-95 transition-all outline-none"
                                        >
                                            I'm Fasting
                                        </button>
                                        <button
                                            onClick={() => handleFastingSubmit(selectedDay, 'Not Fasting')}
                                            className="py-3 px-2 bg-[#fdfdfd] border-2 border-[#EF4444] text-[#EF4444] font-semibold text-sm rounded-xl shadow-[0_4px_14px_0_rgba(239,68,68,0.25)] active:scale-95 transition-all outline-none"
                                        >
                                            Not Fasting
                                        </button>
                                        <button
                                            onClick={() => handleFastingSubmit(selectedDay, 'Excused')}
                                            className="py-3 px-2 bg-[#fdfdfd] border-2 border-[#F59E0B] text-[#F59E0B] font-semibold text-sm rounded-xl shadow-[0_4px_14px_0_rgba(245,158,11,0.25)] active:scale-95 transition-all outline-none"
                                        >
                                            Excused
                                        </button>
                                        <button
                                            onClick={() => handleFastingSubmit(selectedDay, 'Clear')}
                                            className="py-3 px-2 bg-[#fdfdfd] border-2 border-[#6B7280] text-[#4B5563] font-semibold text-sm rounded-xl shadow-[0_4px_14px_0_rgba(107,114,128,0.25)] active:scale-95 transition-all outline-none"
                                        >
                                            Clear
                                        </button>
                                    </div>
                                </div>
                            </>
                        )}
                    </Card>

                    {/* Fasting Leaderboard */}
                    {renderLeaderboard(fastingLeaderboard, 'fasting')}
                </div>
            )}

            {/* --- Quran Tracker Section --- */}
            {activeTab === 'quran' && (
                <div className="space-y-6 animate-fadeIn">
                    <div className="grid md:grid-cols-3 gap-6">

                        {/* Visual Progress Card */}
                        <Card className="p-6 md:col-span-1 bg-gradient-to-br from-indigo-600 to-purple-700 text-white relative overflow-hidden flex flex-col items-center justify-center min-h-[300px]">
                            <h2 className="text-xl font-bold mb-2 z-10 text-center">Current Khatm Progress</h2>
                            <div className="h-48 w-48 relative z-10 my-4">
                                <ResponsiveContainer width="100%" height="100%">
                                    <PieChart>
                                        <Pie
                                            data={ringData}
                                            cx="50%"
                                            cy="50%"
                                            innerRadius={60}
                                            outerRadius={80}
                                            paddingAngle={5}
                                            dataKey="value"
                                            stroke="none"
                                        >
                                            <Cell fill="#10B981" /> {/* Completed: Green */}
                                            <Cell fill="rgba(255,255,255,0.2)" /> {/* Remaining: Transparent white */}
                                        </Pie>
                                    </PieChart>
                                </ResponsiveContainer>
                                <div className="absolute inset-0 flex flex-col items-center justify-center">
                                    <span className="text-3xl font-bold">{Math.round(stats.globalProgressPercentage)}%</span>
                                </div>
                            </div>
                            {/* Background decorations */}
                            <BookOpen className="w-64 h-64 absolute -bottom-16 -right-16 text-white opacity-5 transform -rotate-12" />
                        </Card>

                        {/* Tracking Input Card */}
                        <Card className="p-6 md:col-span-2 flex flex-col justify-between">
                            <div>
                                <div className="flex justify-between items-start mb-6">
                                    <h2 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                                        <BookOpen className="w-6 h-6 text-purple-600" />
                                        Quran Recitation
                                    </h2>
                                    <div className="text-right flex flex-col items-end">
                                        <div className="flex items-center gap-2 mb-1 group cursor-pointer" onClick={() => {
                                            setEditKhatmCount(currentQuranData.completedKhatms.toString());
                                            setIsEditKhatmOpen(true);
                                        }}>
                                            <span className="text-4xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-purple-600 to-indigo-600">
                                                {currentQuranData.completedKhatms}
                                            </span>
                                            <button className="text-gray-300 group-hover:text-purple-500 transition-colors bg-gray-50 p-1.5 rounded-lg border border-transparent group-hover:border-purple-200">
                                                <Edit2 className="w-4 h-4" />
                                            </button>
                                        </div>
                                        <p className="text-sm font-bold text-gray-500 uppercase tracking-widest">Total Khatms</p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-4 mb-8">
                                    <div className="bg-purple-50 p-4 rounded-xl border border-purple-100">
                                        <p className="text-sm text-purple-600 font-semibold mb-1">Current Page</p>
                                        <p className="text-3xl font-bold text-purple-900">{stats.currentPage} <span className="text-lg font-medium text-purple-400">/ 604</span></p>
                                    </div>
                                    <div className="bg-indigo-50 p-4 rounded-xl border border-indigo-100">
                                        <p className="text-sm text-indigo-600 font-semibold mb-1">Current Juz / Para</p>
                                        <p className="text-3xl font-bold text-indigo-900">{stats.currentJuz} <span className="text-lg font-medium text-indigo-400">/ 30</span></p>
                                    </div>
                                </div>
                            </div>

                            <div className="bg-gray-50 p-5 rounded-xl border border-gray-200">
                                <label className="block text-sm font-bold text-gray-700 mb-2">Update Recitation Progress</label>
                                <div className="flex flex-col sm:flex-row gap-3">
                                    <div className="flex-1 relative">
                                        <input
                                            type="number"
                                            value={pageInput}
                                            onChange={(e) => setPageInput(e.target.value)}
                                            placeholder="Enter current page number (1-604)"
                                            className="w-full bg-white border border-gray-300 text-gray-900 rounded-xl focus:ring-purple-500 focus:border-purple-500 block p-3 pr-10 shadow-sm"
                                            min="1"
                                            max="604"
                                        />
                                        <span className="absolute right-3 top-3.5 text-gray-400 font-medium text-sm">/ 604</span>
                                    </div>
                                    <button
                                        onClick={handlePageSubmit}
                                        disabled={!quranProgressReady || isSavingQuran}
                                        className="px-6 py-3 bg-purple-600 hover:bg-purple-700 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold rounded-xl shadow-sm transition-colors"
                                    >
                                        {isSavingQuran ? 'Saving...' : (quranProgressReady ? 'Save Page' : 'Loading...')}
                                    </button>
                                </div>

                                <div className="mt-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-t border-gray-200 pt-5">
                                    <p className="text-sm text-gray-500 font-medium md:w-2/3">
                                        Finished reciting the entire Quran? Mark a new Khatm to restart tracking from page 1.
                                    </p>
                                    <button
                                        onClick={handleManualKhatm}
                                        className="w-full md:w-auto justify-center px-4 py-3 md:py-2 bg-emerald-100 text-emerald-700 hover:bg-emerald-200 font-bold rounded-lg border border-emerald-200 flex items-center gap-2 transition-colors shrink-0"
                                    >
                                        <CheckCircle2 className="w-5 h-5" />
                                        Mark Complete Khatm
                                    </button>
                                </div>
                            </div>
                        </Card>
                    </div>

                    {/* Quran Leaderboard */}
                    {renderLeaderboard(quranLeaderboard, 'quran')}
                </div>
            )}

            {/* Complete Khatm Modal */}
            <ConfirmationModal
                isOpen={isKhatmModalOpen}
                onClose={() => setIsKhatmModalOpen(false)}
                onConfirm={confirmManualKhatm}
                title="Mark Khatm as Complete?"
                message="This will add +1 to your Total Khatms count and reset your current page tracker back to Page 1 so you can start a new recital."
                confirmText="Yes, Complete Khatm"
            />

            {/* Edit Total Khatms Modal */}
            {isEditKhatmOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fadeIn">
                    <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden transform transition-all animate-slideUp p-6">
                        <div className="flex justify-between items-center mb-5">
                            <h3 className="text-lg font-bold text-gray-900">Edit Total Khatms</h3>
                            <button onClick={() => setIsEditKhatmOpen(false)} className="text-gray-400 hover:bg-gray-100 p-1 rounded-full text-gray-600">
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                        <p className="text-gray-500 text-sm mb-4">
                            Update your total completed Khatm count. You can use this to correct mistakes.
                        </p>
                        <input
                            type="number"
                            value={editKhatmCount}
                            onChange={(e) => setEditKhatmCount(e.target.value)}
                            className="w-full bg-gray-50 border border-gray-300 text-gray-900 rounded-xl focus:ring-purple-500 focus:border-purple-500 block p-3 mb-6"
                            min="0"
                        />
                        <div className="flex gap-3">
                            <button
                                onClick={() => setIsEditKhatmOpen(false)}
                                className="flex-1 py-2.5 bg-white border border-gray-300 text-gray-700 font-bold rounded-xl hover:bg-gray-50 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleEditKhatmSubmit}
                                className="flex-1 py-2.5 bg-purple-600 text-white font-bold rounded-xl hover:bg-purple-700 shadow-sm transition-colors"
                            >
                                Save Changes
                            </button>
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
};

export default StudentRamadan;
