import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { ref, set, update, onValue } from "firebase/database";
import { db } from "../firebase";
import { LESSONS } from "../data/lessons";
import TeacherAuthGate from "./TeacherAuthGate";

const TEAM_NAMES = ["Nhóm 1", "Nhóm 2", "Nhóm 3", "Nhóm 4"];

const TIMER_PRESETS = [
  { label: "30s", seconds: 30 },
  { label: "1 phút", seconds: 60 },
  { label: "2 phút", seconds: 120 },
  { label: "3 phút", seconds: 180 },
  { label: "5 phút", seconds: 300 },
  { label: "7 phút", seconds: 420 },
  { label: "10 phút", seconds: 600 },
];

const FONT_SIZE_PRESETS = [
  { label: "Vừa (24px)", value: 24 },
  { label: "Lớn (30px)", value: 30 },
  { label: "Rất lớn (36px)", value: 36 },
  { label: "Siêu lớn (42px)", value: 42 },
];

const DEFAULT_QUESTION_FONT_SIZE = 30;

function createDefaultTimers() {
  return {
    s1: { remaining: 60, running: false, updatedAt: Date.now() },
    s2: { remaining: 300, running: false, updatedAt: Date.now() },
    s3: { remaining: 180, running: false, updatedAt: Date.now() },
    s4: { remaining: 180, running: false, updatedAt: Date.now() },
  };
}

function toYoutubeEmbedUrl(rawUrl) {
  const url = (rawUrl || "").trim();
  if (!url) return "";
  const shortMatch = url.match(/youtu\.be\/([a-zA-Z0-9_-]{6,})/);
  if (shortMatch) return `https://www.youtube.com/embed/${shortMatch[1]}`;
  const watchMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{6,})/);
  if (watchMatch) return `https://www.youtube.com/embed/${watchMatch[1]}`;
  const embedMatch = url.match(/youtube\.com\/embed\/([a-zA-Z0-9_-]{6,})/);
  if (embedMatch) return `https://www.youtube.com/embed/${embedMatch[1]}`;
  return "";
}

function buildStationDefaults(lesson, stationNum) {
  if (stationNum === 1) {
    return {
      questions: [
        {
          type: "mcq",
          prompt: lesson.station1.prompt,
          options: [...lesson.station1.options],
          answer: lesson.station1.answer || "B",
          fontSize: DEFAULT_QUESTION_FONT_SIZE,
        },
      ],
      media: [],
    };
  }
  if (stationNum === 2) {
    return {
      questions: [
        {
          type: "text",
          prompt: lesson.station2,
          options: [],
          answer: "",
          fontSize: DEFAULT_QUESTION_FONT_SIZE,
        },
      ],
      media: [],
    };
  }
  if (stationNum === 3) {
    return {
      questions: [
        {
          type: "mcq",
          prompt: lesson.station3.prompt,
          options: [...lesson.station3.options],
          answer: lesson.station3.answer || "C",
          fontSize: DEFAULT_QUESTION_FONT_SIZE,
        },
      ],
      media: [],
    };
  }
  return {
    questions: [
      {
        type: "text",
        prompt: lesson.station4,
        options: [],
        answer: "",
        fontSize: DEFAULT_QUESTION_FONT_SIZE,
      },
    ],
    media: [],
  };
}

function playAlarmBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [0, 0.28, 0.56].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.22, ctx.currentTime + offset + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.24);
    });
  } catch {
    // Bỏ qua nếu trình duyệt chặn âm thanh
  }
}

function computeRemaining(timerObj) {
  if (!timerObj) return 0;
  const base = Number(timerObj.remaining || 0);
  if (!timerObj.running) return Math.max(0, base);
  const elapsed = Math.floor((Date.now() - Number(timerObj.updatedAt || Date.now())) / 1000);
  return Math.max(0, base - elapsed);
}

function formatDuration(sec) {
  const safe = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  if (m === 0) return `${s}s`;
  return `${m}p ${String(s).padStart(2, "0")}s`;
}

const compressImageToDataUrl = (file, { maxWidth = 1280, maxHeight = 720, quality = 0.72 } = {}) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Không đọc được tệp ảnh."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Tệp không phải ảnh hợp lệ."));
      img.onload = () => {
        const ratio = Math.min(maxWidth / img.width, maxHeight / img.height, 1);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * ratio));
        canvas.height = Math.max(1, Math.round(img.height * ratio));
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        let currentQuality = quality;
        let dataUrl = canvas.toDataURL("image/jpeg", currentQuality);
        while (dataUrl.length > 450_000 && currentQuality > 0.35) {
          currentQuality -= 0.1;
          dataUrl = canvas.toDataURL("image/jpeg", currentQuality);
        }
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
function formatStation3Answers(team) {
  if (!team) return "-";

  // 1. Ưu tiên đọc submissions.s3.answers (đã gộp cả trắc nghiệm + tự luận từ cổng HS)
  const answers = team.submissions?.s3?.answers;
  if (answers && typeof answers === "object") {
    const entries = Object.entries(answers)
      .filter(([, val]) => String(val ?? "").trim() !== "")
      .sort(([a], [b]) => {
        const na = Number(String(a).replace(/\D/g, ""));
        const nb = Number(String(b).replace(/\D/g, ""));
        return (Number.isFinite(na) ? na : 0) - (Number.isFinite(nb) ? nb : 0);
      })
      .map(([key, val], idx) => {
        const num = String(key).replace(/\D/g, "");
        return `C${num ? Number(num) + 1 : idx + 1}:${String(val).trim()}`;
      });
    if (entries.length > 0) return entries.join(" · ");
  }

  // 2. Dự phòng detailS3 nếu chưa có answers
  if (team.detailS3 && String(team.detailS3).trim()) {
    return String(team.detailS3).trim();
  }

  // 3. Dự phòng đáp án đơn cũ
  return team.answerS3 || "-";
}


export default function TeacherDashboard({ roomCode, setRoomCode }) {
  const containerRef = useRef(null);
    const prevRoomStationRef = useRef(null);

  const alarmPlayedRef = useRef({ s1: false, s2: false, s3: false, s4: false });

  const [activeTab, setActiveTab] = useState("present"); // "present" | "admin"
  const [previewStation, setPreviewStation] = useState(1);
  const [selectedTeamS2, setSelectedTeamS2] = useState("");
  const [phtZoom, setPhtZoom] = useState(1);
  const [phtFitMode, setPhtFitMode] = useState("contain"); // "contain" | "cover"

  const [room, setRoom] = useState(null);
  const [qrUrl, setQrUrl] = useState("");
  const [selectedSecondsByStation, setSelectedSecondsByStation] = useState({
    s1: 60,
    s2: 300,
    s3: 180,
    s4: 180,
  });
  const [displayByStation, setDisplayByStation] = useState({ s1: 60, s2: 300, s3: 180, s4: 180 });
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [authApi, setAuthApi] = useState(null);
const [showChangePass, setShowChangePass] = useState(false);
const [oldPass, setOldPass] = useState("");
const [newPass, setNewPass] = useState("");
const [confirmPass, setConfirmPass] = useState("");
const [passMsg, setPassMsg] = useState("");

  const [customLessonTitleInput, setCustomLessonTitleInput] = useState("");
  const [libraryLessons, setLibraryLessons] = useState({});
  const [selectedLibraryLessonId, setSelectedLibraryLessonId] = useState("");


  const [isEditing, setIsEditing] = useState(false);
  const [draftPrompt, setDraftPrompt] = useState("");
  const [draftOptions, setDraftOptions] = useState(["A. ", "B. ", "C. ", "D. "]);
  const [draftAnswer, setDraftAnswer] = useState("B");
  const [draftFontSize, setDraftFontSize] = useState(DEFAULT_QUESTION_FONT_SIZE);

  const [showAddQuestion, setShowAddQuestion] = useState(false);
  const [newQPrompt, setNewQPrompt] = useState("");
  const [newQType, setNewQType] = useState("mcq");
  const [newQOptions, setNewQOptions] = useState(["A. ", "B. ", "C. ", "D. "]);
  const [newQAnswer, setNewQAnswer] = useState("B");
  const [newQFontSize, setNewQFontSize] = useState(DEFAULT_QUESTION_FONT_SIZE);

  const [showAddVideo, setShowAddVideo] = useState(false);
  const [showAddImage, setShowAddImage] = useState(false);
  const [expandedVideoId, setExpandedVideoId] = useState(null);
  const [videoTitle, setVideoTitle] = useState("");
  const [videoUrl, setVideoUrl] = useState("");


  const joinUrl = `${window.location.origin}/?room=${roomCode}&role=member`;

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    QRCode.toDataURL(joinUrl, { width: 180, margin: 1 })
      .then(setQrUrl)
      .catch(() => setQrUrl(""));
  }, [joinUrl]);

  useEffect(() => {
    const roomRef = ref(db, `rooms/${roomCode}`);
    const unsub = onValue(roomRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        setRoom(val);
        const nextStation = Number(val.station) || 1;
        if (prevRoomStationRef.current === null) {
          setPreviewStation(nextStation);
        }
        prevRoomStationRef.current = nextStation;

        if (!val.stationTimers) {
          const fallback = createDefaultTimers();
          if (val.timer) fallback[`s${Number(val.station || 1)}`] = val.timer;
          update(ref(db, `rooms/${roomCode}`), { stationTimers: fallback }).catch(() => {});
        }
      } else {
        const initTeams = {};
        TEAM_NAMES.forEach((name, idx) => {
          initTeams[`t${idx + 1}`] = {
            name,
            score: 0,
            answerS1: "",
            answerS3: "",
            phtStatus: "Chưa nộp",
            phtSummary: "",
            phtImageUrl: "",
            phtImageName: "",
            s4Status: "Chưa nộp",
            s4Summary: "",
            s4ImageUrl: "",
            s4ImageName: "",
            ideaS4: "",
          };
        });
        set(roomRef, {
          grade: "cn6",
          station: 1,
          stepS2: 1,
          pickedTeam: "",
          stationTimers: createDefaultTimers(),
          teams: initTeams,
          peerReviews: {},
          customLessons: {},
          stationQuestionIdx: { s1: 0, s2: 0, s3: 0, s4: 0 },
        }).catch((err) => setErrMsg(err.message));
      }
    });
    return () => unsub();
  }, [roomCode]);
  useEffect(() => {
  const gKey = room?.grade || "cn6";
  const libRef = ref(db, `lessonLibrary/${gKey}`);
  const unsub = onValue(libRef, (snap) => {
    setLibraryLessons(snap.exists() ? snap.val() : {});
  });
  return () => unsub();
}, [room?.grade]);

  


  const stationTimers = room?.stationTimers || createDefaultTimers();

  useEffect(() => {
    const updateAllDisplays = () => {
      const nextDisplay = { s1: 0, s2: 0, s3: 0, s4: 0 };
      ["s1", "s2", "s3", "s4"].forEach((key) => {
        const t = stationTimers[key];
        const rem = computeRemaining(t);
        nextDisplay[key] = rem;
        if (rem > 0) alarmPlayedRef.current[key] = false;
        else if (t?.running && !alarmPlayedRef.current[key]) {
          alarmPlayedRef.current[key] = true;
          if (soundEnabled) playAlarmBeep();
        }
      });

      setDisplayByStation((prev) => {
        const same =
          prev.s1 === nextDisplay.s1 &&
          prev.s2 === nextDisplay.s2 &&
          prev.s3 === nextDisplay.s3 &&
          prev.s4 === nextDisplay.s4;
        return same ? prev : nextDisplay;
      });
    };

    updateAllDisplays();
    const id = setInterval(updateAllDisplays, 500);
    return () => clearInterval(id);
  }, [stationTimers, soundEnabled]);

  const gradeKey = room?.grade || "cn6";
  const syncedStationNum = Number(room?.station || 1);
  const activeViewStationNum = activeTab === "present" ? previewStation : syncedStationNum;
  const stationKey = `s${activeViewStationNum}`;
  const lesson = LESSONS[gradeKey];
  const displayLessonTitle =
  room?.customLessonTitle?.trim() || `${lesson.gradeLabel} – ${lesson.title}`;
    const displayGameTitle = room?.gameTitle?.trim() || "Hành trình săn kho báu";
  const [isEditingGameTitle, setIsEditingGameTitle] = useState(false);
  const [draftGameTitle, setDraftGameTitle] = useState(displayGameTitle);
    const stationNames = room?.stationNames || {};
  const getStationLabel = (num) => stationNames?.[num]?.trim() || `Trạm ${num}`;

  const [editingStationName, setEditingStationName] = useState(false);
  const [draftStationNames, setDraftStationNames] = useState({
    1: getStationLabel(1),
    2: getStationLabel(2),
    3: getStationLabel(3),
    4: getStationLabel(4),
  });



useEffect(() => {
  setCustomLessonTitleInput(room?.customLessonTitle || `${lesson.gradeLabel} – ${lesson.title}`);
}, [room?.customLessonTitle, lesson.gradeLabel, lesson.title, roomCode]);
  useEffect(() => {
    setDraftGameTitle(room?.gameTitle?.trim() || "Hành trình săn kho báu");
  }, [room?.gameTitle, roomCode]);

  useEffect(() => {
    const names = room?.stationNames || {};
    setDraftStationNames({
      1: names?.[1]?.trim() || "Trạm 1",
      2: names?.[2]?.trim() || "Trạm 2",
      3: names?.[3]?.trim() || "Trạm 3",
      4: names?.[4]?.trim() || "Trạm 4",
    });
  }, [room?.stationNames, roomCode]);


const saveCustomLessonTitle = async () => {
  const trimmed = customLessonTitleInput.trim();
  await safeUpdate(`rooms/${roomCode}`, { customLessonTitle: trimmed });
  setStatusMsg(trimmed ? `Đã cập nhật tên môn/bài: ${trimmed}` : "Đã khôi phục tên môn/bài mặc định.");
};
  const saveLessonToLibrary = async () => {
    const gKey = room?.grade || "cn6";
    const title =
      (customLessonTitleInput || "").trim() || `${lesson.gradeLabel} – ${lesson.title}`;
    const lessonId = selectedLibraryLessonId || `bai-${Date.now()}`;
    const payload = {
      id: lessonId,
      title,
      grade: gKey,
      updatedAt: Date.now(),
      stationNames: room?.stationNames || {},
      customLessons: room?.customLessons?.[gKey] || {},
    };
    await safeUpdate(`lessonLibrary/${gKey}/${lessonId}`, payload);
    setSelectedLibraryLessonId(lessonId);
    setStatusMsg(`Đã lưu vào kho (${gKey.toUpperCase()}): ${title}`);
  };
    const deleteLessonFromLibrary = async () => {
    const gKey = room?.grade || "cn6";
    if (!selectedLibraryLessonId) {
      setStatusMsg("Hãy chọn một bài trong kho trước khi xóa.");
      return;
    }
    const item = libraryLessons?.[selectedLibraryLessonId];
    const title = item?.title || selectedLibraryLessonId;
    if (!window.confirm(`Bạn có chắc muốn xóa bài "${title}" khỏi kho (${gKey.toUpperCase()})?`)) {
      return;
    }
    await safeUpdate(`lessonLibrary/${gKey}`, { [selectedLibraryLessonId]: null });
    setSelectedLibraryLessonId("");
    setStatusMsg(`Đã xóa bài khỏi kho (${gKey.toUpperCase()}): ${title}`);
  };


     const loadLessonFromLibrary = async (lessonId) => {
    const gKey = gradeKey || room?.grade || "cn6";
    const item = libraryLessons?.[lessonId];
    if (!item) return;

    const nextTitle = (item.title || "").trim() || lessonId;
    setSelectedLibraryLessonId(lessonId);
    setCustomLessonTitleInput(nextTitle);
    setIsEditing(false);
    setShowAddQuestion(false);
    setShowAddVideo(false);
    setShowAddImage(false);

    await safeUpdate(`rooms/${roomCode}`, {
      customLessonTitle: nextTitle,
      stationNames: item.stationNames || {},
      stationQuestionIdx: { s1: 0, s2: 0, s3: 0, s4: 0 },
      pickedTeam: "",
    });

    setErrMsg("");
    await set(ref(db, `rooms/${roomCode}/customLessons/${gKey}`), item.customLessons || {}).catch(
      (err) => setErrMsg(err.message)
    );

    setStatusMsg(`Đã nạp bài từ kho (${gKey.toUpperCase()}): ${nextTitle}`);


    if (item.customLessons) {
      await safeUpdate(`rooms/${roomCode}/customLessons/${gKey}`, item.customLessons);
    }

    setStatusMsg(`Đã nạp bài từ kho (${gKey.toUpperCase()}): ${nextTitle}`);
  };


  const teams = room?.teams || {};
  const peerReviews = room?.peerReviews || {};

  const currentTimerObj = stationTimers[stationKey] || {
    remaining: 180,
    running: false,
    updatedAt: Date.now(),
  };
  const displaySec = displayByStation[stationKey] ?? 0;
  const selectedSeconds = selectedSecondsByStation[stationKey] ?? 180;

  const defaults = buildStationDefaults(lesson, activeViewStationNum);
  const savedStation = room?.customLessons?.[gradeKey]?.[stationKey];
  const isClearedStation =
  (Number(activeViewStationNum) === 1 || Number(activeViewStationNum) === 3) &&
  savedStation?.questionsCleared === true;
const questions = isClearedStation
  ? []
  : Array.isArray(savedStation?.questions) && savedStation.questions.length > 0
    ? savedStation.questions
    : defaults.questions;

  const mediaList = Array.isArray(savedStation?.media) ? savedStation.media : [];
  const bgImageUrl = savedStation?.bgImageUrl || "";
  const bgOverlay = Math.min(0.85, Math.max(0, Number(savedStation?.bgOverlay ?? 0.35)));

  const qIdxRaw = Number(room?.stationQuestionIdx?.[stationKey] || 0);
  const qIdx = Math.min(Math.max(0, qIdxRaw), questions.length - 1);
  const currentQ = questions[qIdx] || defaults.questions[0];
  const currentFontSize = Number(currentQ?.fontSize) || DEFAULT_QUESTION_FONT_SIZE;

  const safeUpdate = (path, data) => {
    setErrMsg("");
    return update(ref(db, path), data).catch((err) => setErrMsg(err.message));
  };

  const setGrade = (grade) => {
    setIsEditing(false);
    setShowAddQuestion(false);
    setShowAddVideo(false);
    setSelectedLibraryLessonId("");
    safeUpdate(`rooms/${roomCode}`, { grade, pickedTeam: "" });
  };

  const setStation = (station) => {
    setIsEditing(false);
    setShowAddQuestion(false);
    setShowAddVideo(false);
    setPreviewStation(station);
    if (station !== 2 && station !== 4) setSelectedTeamS2("");
    safeUpdate(`rooms/${roomCode}`, { station, pickedTeam: "" });
  };

  const handleSelectPresentStation = (st) => {
    setPreviewStation(st);
    setIsEditing(false);
    setShowAddQuestion(false);
    setShowAddVideo(false);
    if (st !== 2 && st !== 4) setSelectedTeamS2("");
  };

  const syncPreviewToStudents = () => {
    safeUpdate(`rooms/${roomCode}`, { station: previewStation, pickedTeam: "" });
    setStatusMsg(`Đã đồng bộ Trạm ${previewStation} cho học sinh.`);
  };

  const setStepS2 = (stepS2) => safeUpdate(`rooms/${roomCode}`, { stepS2 });

  const selectPresetForCurrentStation = (seconds) => {
    setSelectedSecondsByStation((prev) => ({ ...prev, [stationKey]: seconds }));
    alarmPlayedRef.current[stationKey] = false;
    safeUpdate(`rooms/${roomCode}/stationTimers/${stationKey}`, {
      remaining: seconds,
      running: false,
      updatedAt: Date.now(),
    });
  };

  const startStationTimer = () => {
    const baseSec = displaySec > 0 ? displaySec : Math.max(1, Number(selectedSeconds) || 180);
    alarmPlayedRef.current[stationKey] = false;
    safeUpdate(`rooms/${roomCode}/stationTimers/${stationKey}`, {
      remaining: baseSec,
      running: true,
      updatedAt: Date.now(),
    });
  };

  const restartStationTimer = () => {
    const sec = Math.max(1, Number(selectedSeconds) || 180);
    alarmPlayedRef.current[stationKey] = false;
    safeUpdate(`rooms/${roomCode}/stationTimers/${stationKey}`, {
      remaining: sec,
      running: true,
      updatedAt: Date.now(),
    });
  };
    const resetStationTimer = () => {
    const sec = Math.max(1, Number(selectedSeconds) || 180);
    alarmPlayedRef.current[stationKey] = false;
    safeUpdate(`rooms/${roomCode}/stationTimers/${stationKey}`, {
      remaining: sec,
      running: false,
      updatedAt: Date.now(),
    });
  };


  const stopStationTimer = () =>
    safeUpdate(`rooms/${roomCode}/stationTimers/${stationKey}`, {
      remaining: displaySec,
      running: false,
      updatedAt: Date.now(),
    });

  const openEditCurrent = () => {
    setDraftPrompt(currentQ.prompt || "");
    const opts =
      currentQ.options?.length === 4 ? [...currentQ.options] : ["A. ", "B. ", "C. ", "D. "];
    setDraftOptions(opts);
    setDraftAnswer(currentQ.answer || "B");
    setDraftFontSize(Number(currentQ.fontSize) || DEFAULT_QUESTION_FONT_SIZE);
    setIsEditing(true);
    setShowAddQuestion(false);
  };

  const updateCurrentQuestionFontSize = async (nextFontSize) => {
    const size = Number(nextFontSize) || DEFAULT_QUESTION_FONT_SIZE;
    const updatedQuestions = questions.map((q, i) => (i === qIdx ? { ...q, fontSize: size } : q));
    await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
      questions: updatedQuestions,
      media: mediaList,
    });
    setDraftFontSize(size);
    setStatusMsg(`Đã đổi cỡ chữ câu ${qIdx + 1} (Trạm ${activeViewStationNum}) thành ${size}px.`);
  };

  const saveCurrentQuestion = async () => {
    const updatedQuestions = questions.map((q, i) =>
      i === qIdx
        ? {
            ...q,
            prompt: draftPrompt.trim() || q.prompt,
            options: q.type === "mcq" ? draftOptions.map((o) => o.trim()) : [],
            answer: q.type === "mcq" ? draftAnswer : "",
            fontSize: Number(draftFontSize) || DEFAULT_QUESTION_FONT_SIZE,
          }
        : q
    );
    await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
      questions: updatedQuestions,
      media: mediaList,
    });
    setIsEditing(false);
    setStatusMsg(`Đã lưu sửa câu hỏi Trạm ${activeViewStationNum}.`);
  };

  const handleAddQuestion = async () => {
    if (!newQPrompt.trim()) return;
    const item = {
      type: newQType,
      prompt: newQPrompt.trim(),
      options: newQType === "mcq" ? newQOptions.map((o) => o.trim()) : [],
      answer: newQType === "mcq" ? newQAnswer : "",
      fontSize: Number(newQFontSize) || DEFAULT_QUESTION_FONT_SIZE,
    };
    const updatedQuestions = [...questions, item];
    await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
            questions: updatedQuestions,
      questionsCleared: false,
      media: mediaList,

    });
    await safeUpdate(`rooms/${roomCode}/stationQuestionIdx`, {
      [stationKey]: updatedQuestions.length - 1,
    });
    setNewQPrompt("");
    setShowAddQuestion(false);
    setStatusMsg(`Đã thêm câu hỏi mới vào Trạm ${activeViewStationNum}.`);
  };

    const handleDeleteQuestion = async () => {
    const isStation1Or3 =
      Number(syncedStationNum) === 1 || Number(syncedStationNum) === 3;

    if (!isStation1Or3 && questions.length <= 1) {
      setStatusMsg(
        "Mỗi trạm cần giữ ít nhất 1 câu hỏi; bạn có thể bấm Sửa câu hỏi."
      );
      return;
    }

    const updatedQuestions = questions.filter((_, i) => i !== qIdx);
    const nextIdx =
      updatedQuestions.length === 0
        ? 0
        : Math.max(0, Math.min(qIdx - 1, updatedQuestions.length - 1));

    await safeUpdate(
      `rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`,
      {
              questions: updatedQuestions.length === 0 ? null : updatedQuestions,
      questionsCleared: updatedQuestions.length === 0,
      media: mediaList,

      }
    );
    await safeUpdate(`rooms/${roomCode}/stationQuestionIdx`, {
      [stationKey]: nextIdx,
    });
    setStatusMsg(
      updatedQuestions.length === 0
        ? "Đã xóa câu hỏi cuối cùng của trạm."
        : "Đã xóa câu hỏi hiện tại."
    );
  };

  const switchQuestion = (delta) => {
    const next = Math.min(Math.max(0, qIdx + delta), questions.length - 1);
    safeUpdate(`rooms/${roomCode}/stationQuestionIdx`, { [stationKey]: next });
  };

  const handleQuestionImageUpload = async (e, index) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imageDataUrl = await compressImageToDataUrl(file);
      const nextQuestions = questions.map((q, idx) =>
        idx === index ? { ...q, imageUrl: imageDataUrl } : q
      );
      await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
        questions: nextQuestions,
        media: mediaList,
      });
      setShowAddImage(false);
      e.target.value = "";
    } catch (err) {
      setErrMsg(err?.message || "Không tải được ảnh câu hỏi.");
    }
  };

  const handleRemoveQuestionImage = async (index = qIdx) => {
    try {
      const nextQuestions = questions.map((q, idx) => {
        if (idx !== index) return q;
        const { imageUrl, ...rest } = q;
        return rest;
      });
      await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
        questions: nextQuestions,
        media: mediaList,
      });
      setStatusMsg(`Đã xóa ảnh của câu hỏi ${index + 1}.`);
    } catch (err) {
      setErrMsg(err?.message || "Không xóa được ảnh câu hỏi.");
    }
  };

  const handleBgOverlayChange = async (nextOverlay) => {
    if (!roomCode) return;
    const clamped = Math.min(0.85, Math.max(0, Number(nextOverlay)));
    await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
      bgOverlay: clamped,
    });
  };

  const handleLessonBgUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const bgDataUrl = await compressImageToDataUrl(file);
      const currentOverlay = Number(savedStation?.bgOverlay);
      const overlay = Number.isFinite(currentOverlay) ? currentOverlay : 0.35;
      await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
        questions,
        media: mediaList,
        bgImageUrl: bgDataUrl,
        bgOverlay: overlay,
      });
      setStatusMsg(`Đã cập nhật hình nền cho Trạm ${activeViewStationNum}.`);
      e.target.value = "";
    } catch (err) {
      setErrMsg(err?.message || "Không tải được hình nền.");
    }
  };

  const handleRemoveLessonBg = async () => {
    try {
      await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
        questions,
        media: mediaList,
        bgImageUrl: null,
      });
      setStatusMsg(`Đã gỡ hình nền của Trạm ${activeViewStationNum}.`);
    } catch (err) {
      setErrMsg(err?.message || "Không gỡ được hình nền.");
    }
  };

  const handleAddVideo = async () => {
    const url = videoUrl.trim();
    if (!url) return;
    const embedUrl = toYoutubeEmbedUrl(url);
    const entry = {
      id: `v_${Date.now()}`,
      title: videoTitle.trim() || "Video minh họa",
      url,
      embedUrl,
      kind: embedUrl ? "youtube" : "file",
    };
    await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
      questions,
      media: [...mediaList, entry],
    });
    setVideoTitle("");
    setVideoUrl("");
    setShowAddVideo(false);
    setStatusMsg(`Đã gắn video vào Trạm ${activeViewStationNum}.`);
  };

  const handleLocalVideoFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const blobUrl = URL.createObjectURL(file);
    setVideoUrl(blobUrl);
    if (!videoTitle.trim()) setVideoTitle(file.name);
  };

  const removeMedia = async (mediaId) => {
    const nextMedia = mediaList.filter((m) => m.id !== mediaId);
    await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
      questions,
      media: nextMedia,
    });
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) await containerRef.current?.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      setErrMsg("Trình duyệt không hỗ trợ chế độ toàn màn hình trên khung này.");
    }
  };

  const pickRandomTeam = () => {
    const keys = Object.keys(teams);
    if (!keys.length) return;
    const chosen = keys[Math.floor(Math.random() * keys.length)];
    safeUpdate(`rooms/${roomCode}`, { pickedTeam: teams[chosen].name });
  };

  const adjustScore = (teamKey, delta) => {
    const current = Number(teams[teamKey]?.score || 0);
    safeUpdate(`rooms/${roomCode}/teams/${teamKey}`, { score: current + delta });
  };

  const awardPointsByRank = () => {
    const ranked = Object.entries(teams)
      .map(([key, t]) => ({
        key,
        name: t.name,
        score: Number(t.score || 0),
        sub: t.submissions?.[stationKey] || null,
      }))
      .filter((r) => r.sub)
      .sort((a, b) => Number(a.sub.durationSec || 999999) - Number(b.sub.durationSec || 999999));

    if (!ranked.length) {
      setStatusMsg("Chưa có nhóm nào nộp bài ở trạm này để cộng điểm theo hạng.");
      return;
    }

    const updates = {};
    if (ranked[0]) updates[`rooms/${roomCode}/teams/${ranked[0].key}/score`] = ranked[0].score + 2;
    if (ranked[1]) updates[`rooms/${roomCode}/teams/${ranked[1].key}/score`] = ranked[1].score + 1;

    update(ref(db), updates)
      .then(() => {
        setStatusMsg(
          ranked[1]
            ? `Đã cộng +2 cho ${ranked[0].name} (#1) và +1 cho ${ranked[1].name} (#2).`
            : `Đã cộng +2 cho ${ranked[0].name} (#1).`
        );
      })
      .catch((err) => setErrMsg(err.message));
  };

  const clearTeamsActivity = (resetScores = false) => {
    const label = resetScores
      ? "Xóa toàn bộ nội dung hoạt động VÀ đưa điểm 4 nhóm về 0?"
      : "Xóa toàn bộ đáp án T1/T3, PHT T2, Sản phẩm T4 và bài nộp trắc nghiệm của 4 nhóm? (Vẫn giữ nguyên điểm)";
    if (!window.confirm(label)) return;

    const updates = {};
    Object.keys(teams).forEach((key) => {
      updates[`rooms/${roomCode}/teams/${key}/answerS1`] = "";
      updates[`rooms/${roomCode}/teams/${key}/answerS3`] = "";
      updates[`rooms/${roomCode}/teams/${key}/detailS3`] = "";
      updates[`rooms/${roomCode}/teams/${key}/phtStatus`] = "Chưa nộp";
      updates[`rooms/${roomCode}/teams/${key}/phtSummary`] = "";
      updates[`rooms/${roomCode}/teams/${key}/phtImageUrl`] = "";
      updates[`rooms/${roomCode}/teams/${key}/phtImageName`] = "";
      updates[`rooms/${roomCode}/teams/${key}/s4Status`] = "Chưa nộp";
      updates[`rooms/${roomCode}/teams/${key}/s4Summary`] = "";
      updates[`rooms/${roomCode}/teams/${key}/s4ImageUrl`] = "";
      updates[`rooms/${roomCode}/teams/${key}/s4ImageName`] = "";
      updates[`rooms/${roomCode}/teams/${key}/ideaS4`] = "";
      updates[`rooms/${roomCode}/teams/${key}/submissions`] = null;
      if (resetScores) updates[`rooms/${roomCode}/teams/${key}/score`] = 0;
    });

    update(ref(db), updates)
      .then(() => {
        setSelectedTeamS2("");
        setStatusMsg(
          resetScores
            ? "Đã xóa nội dung hoạt động và đưa điểm 4 nhóm về 0."
            : "Đã xóa nội dung hoạt động của 4 nhóm (giữ nguyên điểm)."
        );
      })
      .catch((err) => setErrMsg(err.message));
  };

  const approveReview = (reviewId, review) => {
    const targetKey = review.toTeamKey;
    const current = Number(teams[targetKey]?.score || 0);
    safeUpdate(`rooms/${roomCode}/teams/${targetKey}`, {
      score: current + Number(review.points || 0),
    });
    safeUpdate(`rooms/${roomCode}/peerReviews/${reviewId}`, { status: "approved" });
  };

  const createNewRoom = () => {
    const code = `CN-${Math.floor(100 + Math.random() * 900)}`;
      prevRoomStationRef.current = null;
    setRoomCode(code);
  };

  const formatMMSS = (sec) =>
    `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

  const presentBgStyle = bgImageUrl
    ? {
        backgroundImage: `linear-gradient(rgba(15, 23, 42, ${bgOverlay}), rgba(15, 23, 42, ${bgOverlay})), url("${bgImageUrl}")`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        color: "#ffffff",
      }
    : {
        background: "#ffffff",
        color: "#0f172a",
      };

  const pendingPeerReviews = Object.entries(peerReviews).filter(([, r]) => r.status === "pending");
  const optionFontSize = Math.max(20, Math.round(currentFontSize * 0.8));
  const isStation2Present = activeTab === "present" && previewStation === 2;
  const isStation4Present = activeTab === "present" && previewStation === 4;
  const isStationMediaPresent = isStation2Present || isStation4Present;
  const activeTeamS2 = selectedTeamS2 && teams[selectedTeamS2] ? teams[selectedTeamS2] : null;
  const getTeamMedia = (t) =>
    isStation4Present
      ? {
          imageUrl: t?.s4ImageUrl || "",
          imageName: t?.s4ImageName || "Ảnh sản phẩm Trạm 4",
          summary: t?.s4Summary || "Sản phẩm Trạm 4",
          status: t?.s4Status || "Chưa nộp",
        }
      : {
          imageUrl: t?.phtImageUrl || "",
          imageName: t?.phtImageName || "Ảnh sản phẩm PHT",
          summary: t?.phtSummary || "PHT",
          status: t?.phtStatus || "Chưa nộp",
        };
  const activeTeamMedia = activeTeamS2 ? getTeamMedia(activeTeamS2) : null;

  return (
    <TeacherAuthGate onAuthReady={setAuthApi}>

    <div
      ref={containerRef}
      style={{
        padding: "8px 12px",
        fontFamily: "system-ui, sans-serif",
        width: "100%",
        maxWidth: "100%",
        margin: "0 auto",
        textAlign: "left",
        background: "#f8fafc",
        minHeight: "100vh",
        boxSizing: "border-box",
      }}
    >
      {/* Thanh tiêu đề + Đồng hồ Trạm 2/4 + 2 thẻ Trình chiếu / Quản trị */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          alignItems: "center",
          background: "#ffffff",
          padding: "8px 14px",
          borderRadius: 12,
          border: "1px solid #cbd5e1",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
  <h2 style={{ margin: 0, fontSize: 20 }}>Cổng Giáo viên – {displayGameTitle}</h2>
  <button
    type="button"
    onClick={() => {
      setDraftGameTitle(displayGameTitle);
      setIsEditingGameTitle((prev) => !prev);
    }}
  >
    Sửa tên game
  </button>
  <button
  type="button"
  onClick={() => {
    setDraftStationNames({
      1: getStationLabel(1),
      2: getStationLabel(2),
      3: getStationLabel(3),
      4: getStationLabel(4),
    });
    setEditingStationName((prev) => !prev);
  }}
>
  Đổi tên các trạm
</button>

</div>

          <p style={{ margin: "2px 0 0", color: "#475569", fontSize: 13 }}>
           Phòng: <strong>{roomCode}</strong> · {displayLessonTitle} · HS đang ở{" "}
            <strong>{getStationLabel(syncedStationNum)}</strong>

          </p>
          {editingStationName && (
  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
    {[1, 2, 3, 4].map((num) => (
      <input
        key={num}
        value={draftStationNames[num] ?? ""}
        onChange={(e) =>
          setDraftStationNames((prev) => ({ ...prev, [num]: e.target.value }))
        }
        placeholder={`Tên Trạm ${num}`}
        style={{ padding: "4px 8px", width: 150 }}
      />
    ))}
    <button
      type="button"
      onClick={async () => {
        const cleaned = {
          1: (draftStationNames[1] || "").trim() || "Trạm 1",
          2: (draftStationNames[2] || "").trim() || "Trạm 2",
          3: (draftStationNames[3] || "").trim() || "Trạm 3",
          4: (draftStationNames[4] || "").trim() || "Trạm 4",
        };
        await safeUpdate(`rooms/${roomCode}`, { stationNames: cleaned });
        setEditingStationName(false);
        setStatusMsg("Đã cập nhật tên các trạm cho cả phòng.");
      }}
    >
      Lưu tên trạm
    </button>
  </div>
)}

          {isEditingGameTitle && (
  <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
    <input
      value={draftGameTitle}
      onChange={(e) => setDraftGameTitle(e.target.value)}
      placeholder="Nhập tên game..."
      style={{ padding: "4px 8px" }}
    />
    <button
      type="button"
      onClick={async () => {
        const nextTitle = draftGameTitle.trim() || "Hành trình săn kho báu";
        await safeUpdate(`rooms/${roomCode}`, { gameTitle: nextTitle });
        setIsEditingGameTitle(false);
        setStatusMsg("Đã cập nhật tên game cho cả phòng.");
      }}
    >
      Lưu tên game
    </button>
  </div>
)}

        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {isStationMediaPresent && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "4px 10px",
                borderRadius: 10,
                background: "#ecfdf5",
                border: "1px solid #10b981",
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, color: "#047857" }}>T{previewStation}:</span>
              <strong
                style={{
                  fontSize: 22,
                  fontVariantNumeric: "tabular-nums",
                  color: displaySec <= 10 && currentTimerObj?.running ? "#dc2626" : "#0f766e",
                }}
              >
                {formatMMSS(displaySec)}
              </strong>
              <button type="button" onClick={startStationTimer}>Chạy</button>
              <button type="button" onClick={stopStationTimer}>Dừng</button>
              <button type="button" onClick={resetStationTimer}>Đặt lại</button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setActiveTab("present")}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid #0f766e",
              background: activeTab === "present" ? "#0f766e" : "#ffffff",
              color: activeTab === "present" ? "#ffffff" : "#0f766e",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Trình chiếu
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("admin")}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid #0f172a",
              background: activeTab === "admin" ? "#0f172a" : "#ffffff",
              color: activeTab === "admin" ? "#ffffff" : "#0f172a",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Quản trị
          </button>
          <button type="button" onClick={() => setSoundEnabled((s) => !s)} style={{ padding: "8px 10px" }}>
            {soundEnabled ? "Chuông: Bật" : "Chuông: Tắt"}
          </button>
          <button type="button" onClick={toggleFullscreen} style={{ padding: "8px 10px" }}>
            {isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"}
          </button>
          <button
  type="button"
  onClick={() => {
    setPassMsg("");
    setShowChangePass((v) => !v);
  }}
  style={{ padding: "8px 10px" }}
>
  Đổi mật khẩu
</button>
<button
  type="button"
  onClick={() => authApi?.logout?.()}
  style={{ padding: "8px 10px", color: "#b91c1c" }}
>
  Đăng xuất
</button>

        </div>
      </div>
{showChangePass && (
  <div
    style={{
      marginTop: 8,
      padding: 12,
      borderRadius: 10,
      background: "#ffffff",
      border: "1px solid #cbd5e1",
      display: "flex",
      gap: 8,
      flexWrap: "wrap",
      alignItems: "center",
    }}
  >
    <input
      type="password"
      value={oldPass}
      onChange={(e) => setOldPass(e.target.value)}
      placeholder="Mật khẩu hiện tại"
      style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
    />
    <input
      type="password"
      value={newPass}
      onChange={(e) => setNewPass(e.target.value)}
      placeholder="Mật khẩu mới (≥ 6 ký tự)"
      style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
    />
    <input
      type="password"
      value={confirmPass}
      onChange={(e) => setConfirmPass(e.target.value)}
      placeholder="Nhập lại mật khẩu mới"
      style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
    />
    <button
      type="button"
      onClick={async () => {
        if (newPass !== confirmPass) {
          setPassMsg("Mật khẩu mới nhập lại không khớp.");
          return;
        }
        const res = await authApi?.changePassword?.(oldPass, newPass);
        setPassMsg(res?.message || "Không thể đổi mật khẩu.");
        if (res?.ok) {
          setOldPass("");
          setNewPass("");
          setConfirmPass("");
        }
      }}
      style={{ padding: "7px 12px", background: "#0f766e", color: "#fff", border: "none", borderRadius: 6, fontWeight: 600, cursor: "pointer" }}
    >
      Lưu mật khẩu
    </button>
    <button type="button" onClick={() => setShowChangePass(false)} style={{ padding: "7px 10px" }}>
      Đóng
    </button>
    {passMsg && <span style={{ fontSize: 13, fontWeight: 600, color: "#0f766e" }}>{passMsg}</span>}
  </div>
)}

      {errMsg && (
        <div style={{ marginTop: 8, padding: "8px 12px", borderRadius: 8, background: "#fee2e2", color: "#991b1b" }}>
          Lỗi đồng bộ Firebase: {errMsg}
        </div>
      )}
      {statusMsg && (
        <div style={{ marginTop: 8, padding: "6px 12px", borderRadius: 8, background: "#ecfdf5", color: "#065f46", fontSize: 13 }}>
          {statusMsg}
        </div>
      )}

      {/* ================= THẺ TRÌNH CHIẾU ================= */}
      {activeTab === "present" && (
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 10 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: isStationMediaPresent ? "172px 1fr" : "132px 1fr",
              gap: 10,
              alignItems: "stretch",
            }}
          >
            {/* Cột trái: 4 nút Trạm (+ Nhóm 1–4 xếp dọc ở Trạm 2 và Trạm 4) */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: isStationMediaPresent ? 4 : 6,
                background: "#ffffff",
                padding: 8,
                borderRadius: 12,
                border: "1px solid #cbd5e1",
              }}
            >
              {[1, 2, 3, 4].map((st) => {
                const key = `s${st}`;
                const isSelected = previewStation === st;
                const isSynced = syncedStationNum === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handleSelectPresentStation(st)}
                    style={{
                      padding: isStationMediaPresent ? "6px 8px" : "14px 10px",
                      borderRadius: 10,
                      border: isSynced ? "2px solid #0f766e" : "1px solid #cbd5e1",
                      background: isSelected ? "#0f766e" : "#f1f5f9",
                      color: isSelected ? "#ffffff" : "#0f172a",
                      fontWeight: 700,
                      fontSize: 14,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <div>{getStationLabel(st)}</div>

                    <div style={{ fontSize: 11, opacity: 0.9, marginTop: 1 }}>
                      {formatMMSS(displayByStation[key] ?? 0)}
                      {stationTimers[key]?.running ? " ▶" : ""}
                      {isSynced ? " · HS" : ""}
                    </div>
                  </button>
                );
              })}

              {isStationMediaPresent && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 2 }}>
                  {Object.entries(teams).map(([key, t]) => {
                    const isViewing = selectedTeamS2 === key;
                    const teamMedia = getTeamMedia(t);
                    return (
                      <div
                        key={key}
                        onClick={() => {
                          setSelectedTeamS2(key);
                          setPhtZoom(1);
                        }}
                        style={{
                          padding: "5px 8px",
                          borderRadius: 10,
                          border: isViewing ? "2px solid #0369a1" : "1px solid #cbd5e1",
                          background: isViewing ? "#e0f2fe" : "#f8fafc",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <strong style={{ fontSize: 13 }}>{t.name}</strong>
                          <span style={{ fontSize: 14, fontWeight: 800, color: "#0f766e" }}>{t.score} đ</span>
                        </div>
                        <div style={{ fontSize: 11, color: "#475569", marginTop: 1 }}>
                          {teamMedia.imageUrl ? `Có ảnh Trạm ${previewStation}` : teamMedia.status}
                        </div>
                        <div
                          style={{ display: "flex", gap: 4, marginTop: 3 }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button type="button" onClick={() => adjustScore(key, 1)}>+1</button>
                          <button type="button" onClick={() => adjustScore(key, 2)}>+2</button>
                          <button type="button" onClick={() => adjustScore(key, -1)}>-1</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                onClick={syncPreviewToStudents}
                style={{
                  marginTop: isStationMediaPresent ? 4 : "auto",
                  padding: "7px 8px",
                  borderRadius: 8,
                  border: "1px solid #0369a1",
                  background: "#e0f2fe",
                  color: "#0369a1",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Đồng bộ HS → {getStationLabel(previewStation)}

              </button>
            </div>

            {/* Khung chính bên phải */}
                       <div
              style={{
                flex: 1,
                minWidth: 0,
                alignSelf: "flex-start",
                marginTop: 0,
                border: "1px solid #cbd5e1",
                borderRadius: 12,
                padding: isStationMediaPresent && activeTeamS2 ? 10 : 20,
                height: isStationMediaPresent ? "calc(100vh - 210px)" : "auto",
                maxHeight: isStationMediaPresent ? "calc(100vh - 210px)" : "none",
                minHeight: isStationMediaPresent ? 0 : 420,
                overflowY: "hidden",
                overflowX: "hidden",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                boxSizing: "border-box",
                ...(isStationMediaPresent && activeTeamS2
                  ? { background: "#0f172a", color: "#ffffff" }
                  : presentBgStyle),
              }}
            >
              {isStationMediaPresent && activeTeamS2 ? (
                <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 8 }}>
                  {/* Thanh điều khiển ảnh gọn 1 dòng */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                      background: "rgba(15, 23, 42, 0.85)",
                      padding: "6px 10px",
                      borderRadius: 8,
                    }}
                  >
                    <div style={{ fontSize: 15, fontWeight: 700 }}>
                      {activeTeamS2.name} ({activeTeamS2.score} đ) · {activeTeamMedia?.summary || `Trạm ${previewStation}`}
                    </div>

                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      {Object.entries(teams).map(([k, tm]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => {
                            setSelectedTeamS2(k);
                            setPhtZoom(1);
                          }}
                          style={{
                            padding: "4px 8px",
                            fontSize: 12,
                            fontWeight: selectedTeamS2 === k ? 700 : 500,
                          }}
                        >
                          {tm.name}
                        </button>
                      ))}

                      <button
                        type="button"
                        onClick={() => setPhtZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
                      >
                        -
                      </button>
                      <input
                        type="range"
                        min={1}
                        max={2.5}
                        step={0.05}
                        value={phtZoom}
                        onChange={(e) => setPhtZoom(Number(e.target.value))}
                        style={{ width: 88 }}
                      />
                      <button
                        type="button"
                        onClick={() => setPhtZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                      >
                        +
                      </button>
                      <button type="button" onClick={() => setPhtZoom(1)}>
                        {Math.round(phtZoom * 100)}%
                      </button>

                      <button
                        type="button"
                        onClick={() => setPhtFitMode((m) => (m === "contain" ? "cover" : "contain"))}
                      >
                        {phtFitMode === "contain" ? "Phủ kín" : "Trọn lề"}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTeamS2("");
                          setPhtZoom(1);
                        }}
                        style={{
                          padding: "4px 12px",
                          background: "#dc2626",
                          color: "#ffffff",
                          border: "none",
                          borderRadius: 6,
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        Đóng
                      </button>
                    </div>
                  </div>

                  {/* Vùng ảnh phủ rộng + hỗ trợ zoom */}
                  <div
                    style={{
                      flex: 1,
                      overflow: "auto",
                      borderRadius: 8,
                      background: "#ffffff",
                      display: "flex",
                      alignItems: phtZoom > 1 ? "flex-start" : "center",
                      justifyContent: phtZoom > 1 ? "flex-start" : "center",
                                minHeight: "calc(100vh - 210px)",
          maxHeight: "calc(100vh - 210px)",
        }}

                  >
                    {activeTeamMedia?.imageUrl ? (
                      <img
                        key={`${previewStation}-${selectedTeamS2}`}
                        src={activeTeamMedia.imageUrl}
                        alt={`${activeTeamMedia.summary || `Trạm ${previewStation}`} ${activeTeamS2.name}`}
                        style={{
                          width: phtZoom === 1 ? "100%" : `${phtZoom * 100}%`,
                          height: phtZoom === 1 ? "100%" : "auto",
                          maxWidth: "none",
                          objectFit: phtZoom === 1 ? phtFitMode : "contain",
                          display: "block",
                        }}
                      />
                    ) : (
                      <div style={{ color: "#475569", fontSize: 22, padding: 24 }}>
                        Nhóm chưa tải ảnh sản phẩm Trạm {previewStation}.
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 14,
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={{ fontSize: 15, fontWeight: 700, opacity: 0.92 }}>
                      {getStationLabel(previewStation).toUpperCase()} · Câu {qIdx + 1}/{questions.length}
                      </span>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                        <select
                          value={currentFontSize}
                          onChange={(e) => updateCurrentQuestionFontSize(e.target.value)}
                          title="Chọn cỡ chữ cho câu hỏi hiện tại"
                          style={{
                            padding: "4px 8px",
                            borderRadius: 6,
                            border: "1px solid #cbd5e1",
                            background: "#ffffff",
                            color: "#0f172a",
                            fontSize: 13,
                            fontWeight: 600,
                          }}
                        >
                          {FONT_SIZE_PRESETS.map((p) => (
                            <option key={p.value} value={p.value}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                        {(questions.length > 1 || syncedStationNum === 1 || syncedStationNum === 3) && (
  <>
    {questions.length > 1 && (
      <>
        <button
          type="button"
          onClick={() => switchQuestion(-1)}
          disabled={qIdx === 0}
        >
          ← Câu trước
        </button>
        <button
          type="button"
          onClick={() => switchQuestion(1)}
          disabled={qIdx >= questions.length - 1}
        >
          Câu sau →
        </button>
      </>
    )}
    {(syncedStationNum === 1 || syncedStationNum === 3) && (
      <button
        type="button"
        onClick={handleDeleteQuestion}
        style={{ color: "#b91c1c" }}
      >
        Xóa câu
      </button>
    )}
  </>
)}

                        <button type="button" onClick={pickRandomTeam}>
                          Bốc thăm
                        </button>
                      </div>
                    </div>

                    <div style={{ fontSize: currentFontSize, fontWeight: 700, lineHeight: 1.35, whiteSpace: "pre-line" }}>
  {currentQ.prompt}
</div>


                   {currentQ?.imageUrl && (
  <div
    style={{
      marginTop: 14,
      width: "100%",
      display: "flex",
      justifyContent: "center",
    }}
  >
    <img
      src={currentQ.imageUrl}
      alt={`Ảnh Trạm ${previewStation}`}
      style={{
        width: "100%",
        maxWidth: 960,
        maxHeight: "62vh",
        objectFit: "contain",
        borderRadius: 10,
        background: "rgba(255,255,255,0.95)",
        padding: 6,
      }}
    />
  </div>
)}


                    {currentQ.type === "mcq" && Array.isArray(currentQ.options) && (
                      <ul
                        style={{
                          paddingLeft: 28,
                          margin: "14px 0 0",
                          fontSize: optionFontSize,
                          lineHeight: 1.5,
                        }}
                      >
                        {currentQ.options.map((o, i) => (
                          <li key={i}>{o}</li>
                        ))}
                      </ul>
                    )}

                    {mediaList.length > 0 && (
                      <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 12 }}>
                                                {mediaList.map((m) => {
                          const isExpanded = expandedVideoId === m.id;
                          return (
                            <div
                              key={m.id}
                              style={
                                isExpanded
                                  ? {
                                      position: "fixed",
                                      inset: 0,
                                      zIndex: 9999,
                                      background: "#0f172a",
                                      color: "#ffffff",
                                      padding: 16,
                                      display: "flex",
                                      flexDirection: "column",
                                      gap: 10,
                                      boxSizing: "border-box",
                                    }
                                  : {
                                      background: "rgba(255,255,255,0.95)",
                                      color: "#0f172a",
                                      borderRadius: 10,
                                      padding: 10,
                                    }
                              }
                            >
                              <div
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  gap: 8,
                                }}
                              >
                                <div style={{ fontWeight: 700 }}>Video: {m.title}</div>
                                <button
                                  type="button"
                                  onClick={() => setExpandedVideoId(isExpanded ? null : m.id)}
                                  style={{
                                    padding: "6px 12px",
                                    borderRadius: 8,
                                    border: "1px solid #0f766e",
                                    background: isExpanded ? "#dc2626" : "#0f766e",
                                    color: "#ffffff",
                                    fontWeight: 700,
                                    cursor: "pointer",
                                  }}
                                >
                                  {isExpanded ? "Thu nhỏ" : "Phóng to"}
                                </button>
                              </div>

                              {m.kind === "youtube" && m.embedUrl ? (
                                <iframe
                                  src={m.embedUrl}
                                  title={m.title}
                                  style={{
                                    width: "100%",
                                    height: isExpanded ? "100%" : "clamp(340px, 48vh, 520px)",
                                    flex: isExpanded ? 1 : undefined,
                                    border: 0,
                                    borderRadius: 8,
                                  }}
                                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                  allowFullScreen
                                />
                              ) : (
                                <video
                                  src={m.url}
                                  controls
                                  style={{
                                    width: "100%",
                                    maxHeight: isExpanded ? "calc(100vh - 80px)" : "52vh",
                                    flex: isExpanded ? 1 : undefined,
                                    borderRadius: 8,
                                  }}
                                />
                              )}
                            </div>
                          );
                        })}

                      
                      </div>
                    )}
                  </div>

                  {room?.pickedTeam && (
                    <div
                      style={{
                        marginTop: 16,
                        padding: "8px 14px",
                        borderRadius: 8,
                        background: "#fef3c7",
                        color: "#92400e",
                        fontWeight: 700,
                        fontSize: 18,
                        alignSelf: "flex-start",
                      }}
                    >
                      Đang báo cáo: {room.pickedTeam}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Thanh ngang phía dưới cho Trạm 1, 3 */}
          {!isStationMediaPresent && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "230px repeat(4, 1fr)",
                gap: 10,
                background: "#ffffff",
                padding: 12,
                borderRadius: 12,
                border: "1px solid #cbd5e1",
              }}
            >
              <div
                style={{
                  border: "1px solid #cbd5e1",
                  borderRadius: 10,
                  padding: 12,
                  background: "#f8fafc",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 700, color: "#475569" }}>
                  Thời gian · {getStationLabel(previewStation)}

                </div>
                <div
                  style={{
                    fontSize: 40,
                    fontWeight: 800,
                    fontVariantNumeric: "tabular-nums",
                    color: displaySec <= 10 && currentTimerObj?.running ? "#dc2626" : "#0f766e",
                  }}
                >
                  {formatMMSS(displaySec)}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button type="button" onClick={startStationTimer}>Chạy</button>
                  <button type="button" onClick={stopStationTimer}>Dừng</button>
                  <button type="button" onClick={resetStationTimer}>Đặt lại</button>
                </div>
              </div>

              {Object.entries(teams).map(([key, t]) => (
                <div
                  key={key}
                  style={{
                    border: "1px solid #cbd5e1",
                    borderRadius: 10,
                    padding: 12,
                    background: "#ffffff",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong style={{ fontSize: 17 }}>{t.name}</strong>
                    <span style={{ fontSize: 26, fontWeight: 800, color: "#0f766e" }}>{t.score} đ</span>
                  </div>
                  <div style={{ fontSize: 14, color: "#475569", marginTop: 6 }}>
                    {previewStation === 1 && `Đáp án: ${t.answerS1 || "-"}`}
                    {previewStation === 3 && `Đáp án: ${formatStation3Answers(t)}`}
                    {previewStation === 4 && `Ý tưởng: ${t.ideaS4 ? "Đã gửi" : "-"}`}
                  </div>
                  <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                    <button type="button" onClick={() => adjustScore(key, 1)}>+1</button>
                    <button type="button" onClick={() => adjustScore(key, 2)}>+2</button>
                    <button type="button" onClick={() => adjustScore(key, -1)}>-1</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Duyệt chấm chéo chỉ nổi bật ở Trạm 2 */}
          {isStation2Present && pendingPeerReviews.length > 0 && (
            <div
              style={{
                background: "#ffffff",
                border: "1px solid #f59e0b",
                borderRadius: 12,
                padding: 12,
              }}
            >
              <strong>Chấm điểm chéo chờ duyệt (Trạm 2)</strong>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
                {pendingPeerReviews.map(([id, r]) => (
                  <div
                    key={id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      border: "1px solid #e2e8f0",
                      borderRadius: 8,
                      padding: 8,
                    }}
                  >
                    <div>
                      <strong>{r.fromTeamName}</strong> đánh giá <strong>{r.toTeamName}</strong>:{" "}
                      <span>+{r.points} điểm</span> — <em>{r.reason}</em>
                    </div>
                    <button type="button" onClick={() => approveReview(id, r)}>
                      Duyệt cộng điểm
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= THẺ QUẢN TRỊ ================= */}
      {activeTab === "admin" && (
        <div style={{ marginTop: 14 }}>
          <div
            style={{
              display: "flex",
              gap: 8,
              alignItems: "center",
              flexWrap: "wrap",
              background: "#ffffff",
              padding: 12,
              borderRadius: 12,
              border: "1px solid #cbd5e1",
              marginBottom: 14,
            }}
          >
            <select value={gradeKey} onChange={(e) => setGrade(e.target.value)} style={{ padding: 8 }}>
              {Object.values(LESSONS).map((l) => (
                <option key={l.id} value={l.id}>
                {{ cn6: "Công nghệ 6", cn7: "Công nghệ 7", cn8: "Công nghệ 8", cn9: "Công nghệ 9" }[l.id] || l.gradeLabel}

                </option>
              ))}
            </select>
            <button type="button" onClick={createNewRoom} style={{ padding: "8px 12px" }}>
              Tạo phòng mới
            </button>
                        <input
              type="text"
              value={customLessonTitleInput}
              onChange={(e) => setCustomLessonTitleInput(e.target.value)}
              placeholder="Tên môn / bài (vd: Công nghệ 7 – Bài 5)"
              style={{ padding: "8px 10px", minWidth: 260, borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
            <button
              type="button"
              onClick={saveCustomLessonTitle}
              style={{ padding: "8px 12px", background: "#0f766e", color: "#fff", border: "none", borderRadius: 6, fontWeight: 600, cursor: "pointer" }}
            >
              Lưu tên môn/bài
            </button>
            {room?.customLessonTitle && (
              <button
                type="button"
                onClick={() => {
                  setCustomLessonTitleInput("");
                  safeUpdate(`rooms/${roomCode}`, { customLessonTitle: "" });
                  setStatusMsg("Đã khôi phục tên môn/bài mặc định.");
                }}
                style={{ padding: "8px 10px" }}
              >
                Mặc định
              </button>
            )}

          </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8, marginBottom: 12, alignItems: "center" }}>
        <select
          value={selectedLibraryLessonId}
          onChange={(e) => {
            const id = e.target.value;
            setSelectedLibraryLessonId(id);
            if (id) loadLessonFromLibrary(id);
          }}
          style={{ padding: 8, minWidth: 260 }}
        >
          <option value="">-- Chọn bài đã lưu trong kho ({gradeKey.toUpperCase()}) --</option>
          {Object.values(libraryLessons || {})
            .sort((a, b) => (b?.updatedAt || 0) - (a?.updatedAt || 0))
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.title || item.id}
              </option>
            ))}
        </select>

        <button type="button" onClick={saveLessonToLibrary} style={{ padding: "8px 12px" }}>
          Lưu vào kho
        </button>

        <button
          type="button"
          onClick={() => {
            setSelectedLibraryLessonId("");
            setCustomLessonTitleInput("");
            setStatusMsg("Đã sẵn sàng tạo bài mới cho kho. Hãy nhập tên bài rồi bấm Lưu vào kho.");
          }}
          style={{ padding: "8px 12px" }}
        >
          + Bài mới
        </button>
        <button
  type="button"
  onClick={deleteLessonFromLibrary}
  disabled={!selectedLibraryLessonId}
  style={{
    padding: "8px 12px",
    background: selectedLibraryLessonId ? "#fee2e2" : "#f1f5f9",
    color: selectedLibraryLessonId ? "#b91c1c" : "#94a3b8",
    border: "1px solid #fecaca",
    borderRadius: 6,
    cursor: selectedLibraryLessonId ? "pointer" : "not-allowed",
  }}
>
  Xóa bài
</button>

      </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 200px", gap: 16 }}>
            <div style={{ border: "1px solid #cbd5e1", borderRadius: 10, padding: 16, background: "#ffffff" }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                {[1, 2, 3, 4].map((st) => {
                  const key = `s${st}`;
                  const tRunning = stationTimers[key]?.running;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStation(st)}
                      style={{
                        padding: "8px 14px",
                        background: syncedStationNum === st ? "#0f766e" : "#e2e8f0",
                        color: syncedStationNum === st ? "#fff" : "#0f172a",
                        border: "none",
                        borderRadius: 6,
                        cursor: "pointer",
                      }}
                    >
                      {getStationLabel(st)} · {formatMMSS(displayByStation[key] ?? 0)}
                      {tRunning ? " ▶" : ""}
                    </button>
                  );
                })}
                <button type="button" onClick={pickRandomTeam} style={{ padding: "8px 14px", marginLeft: "auto" }}>
                  Bốc thăm báo cáo
                </button>
              </div>

              <div
                style={{
                  display: "flex",
                  gap: 8,
                  flexWrap: "wrap",
                  alignItems: "center",
                  padding: "8px 10px",
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderRadius: 8,
                  marginBottom: 12,
                }}
              >
                <button type="button" onClick={openEditCurrent} style={{ padding: "6px 10px", fontWeight: 600 }}>
                  Sửa câu hỏi
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddQuestion((v) => !v);
                    setIsEditing(false);
                  }}
                  style={{ padding: "6px 10px" }}
                >
                  + Thêm câu hỏi
                </button>
                <button type="button" onClick={() => setShowAddVideo((v) => !v)} style={{ padding: "6px 10px" }}>
                  + Thêm video
                </button>
                <button type="button" onClick={() => setShowAddImage((v) => !v)} style={{ padding: "6px 10px" }}>
                  + Ảnh câu hỏi
                </button>
                <label
                  style={{
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid #0f766e",
                    background: "#f0fdfa",
                    color: "#0f766e",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  + Nền trạm
                  <input type="file" accept="image/*" onChange={handleLessonBgUpload} style={{ display: "none" }} />
                </label>
                <button type="button" onClick={handleRemoveLessonBg} style={{ padding: "6px 10px", color: "#b91c1c" }}>
                  Xóa nền
                </button>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#334155" }}>
                  <span>Độ mờ nền:</span>
                  <input
                    type="range"
                    min={0}
                    max={0.85}
                    step={0.05}
                    value={bgOverlay}
                    onChange={(e) => handleBgOverlayChange(e.target.value)}
                  />
                  <strong>{Math.round((1 - bgOverlay) * 100)}% rõ</strong>
                </label>

                {(questions.length > 1 || Number(syncedStationNum) === 1 || Number(syncedStationNum) === 3) && (

                  <div style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
                    <button type="button" onClick={() => switchQuestion(-1)} disabled={qIdx === 0}>
                      Câu trước
                    </button>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      Câu {qIdx + 1}/{questions.length}
                    </span>
                    <button type="button" onClick={() => switchQuestion(1)} disabled={qIdx >= questions.length - 1}>
                      Câu sau
                    </button>
                    <button type="button" onClick={handleDeleteQuestion} style={{ color: "#b91c1c" }}>
                      Xóa câu
                    </button>
                  </div>
                )}
              </div>

              <div style={{ whiteSpace: "pre-line", lineHeight: 1.5 }}>
                <strong>Trạm {syncedStationNum}:</strong> {currentQ.prompt}
                {currentQ?.imageUrl && (
                  <div style={{ margin: "10px 0" }}>
                    <img
                      src={currentQ.imageUrl}
                      alt={`Ảnh câu hỏi ${qIdx + 1}`}
                      style={{ maxWidth: "100%", maxHeight: 280, objectFit: "contain", borderRadius: 8, border: "1px solid #cbd5e1" }}
                    />
                  </div>
                )}
                {currentQ.type === "mcq" && Array.isArray(currentQ.options) && (
                  <ul style={{ paddingLeft: 20, margin: "8px 0 0" }}>
                    {currentQ.options.map((o, i) => (
                      <li key={i}>{o}</li>
                    ))}
                  </ul>
                )}
                
              </div>

              {isEditing && (
                <div style={{ marginTop: 12, padding: 12, background: "#f8fafc", border: "1px solid #0f766e", borderRadius: 8 }}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Sửa nội dung Trạm {syncedStationNum}</div>
                  <textarea
                    rows={3}
                    value={draftPrompt}
                    onChange={(e) => setDraftPrompt(e.target.value)}
                    style={{ width: "100%", padding: 8, boxSizing: "border-box" }}
                  />
                  {currentQ.type === "mcq" && (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
                      {draftOptions.map((opt, idx) => (
                        <input
                          key={idx}
                          value={opt}
                          onChange={(e) => {
                            const copy = [...draftOptions];
                            copy[idx] = e.target.value;
                            setDraftOptions(copy);
                          }}
                          style={{ padding: 6 }}
                        />
                      ))}
                      <label style={{ fontSize: 13 }}>
                        Đáp án đúng:{" "}
                        <select value={draftAnswer} onChange={(e) => setDraftAnswer(e.target.value)} style={{ padding: 4 }}>
                          {["A", "B", "C", "D"].map((k) => (
                            <option key={k} value={k}>{k}</option>
                          ))}
                        </select>
                      </label>
                      <label style={{ fontSize: 13 }}>
                        Cỡ chữ trình chiếu:{" "}
                        <select value={draftFontSize} onChange={(e) => setDraftFontSize(Number(e.target.value))} style={{ padding: 4 }}>
                          {FONT_SIZE_PRESETS.map((p) => (
                            <option key={p.value} value={p.value}>{p.label}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                  {currentQ.type !== "mcq" && (
                    <label style={{ display: "block", fontSize: 13, marginTop: 8 }}>
                      Cỡ chữ trình chiếu:{" "}
                      <select value={draftFontSize} onChange={(e) => setDraftFontSize(Number(e.target.value))} style={{ padding: 4 }}>
                        {FONT_SIZE_PRESETS.map((p) => (
                          <option key={p.value} value={p.value}>{p.label}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <button type="button" onClick={saveCurrentQuestion}>Lưu vào phòng</button>
                    <button type="button" onClick={() => setIsEditing(false)}>Hủy</button>
                  </div>
                </div>
              )}

              {showAddQuestion && (
                <div style={{ marginTop: 12, padding: 12, background: "#f8fafc", border: "1px solid #0284c7", borderRadius: 8 }}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Thêm câu hỏi mới cho Trạm {syncedStationNum}</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                    <select value={newQType} onChange={(e) => setNewQType(e.target.value)} style={{ padding: 6 }}>
                      <option value="mcq">Trắc nghiệm (A, B, C, D)</option>
                      <option value="text">Tự luận / Nhiệm vụ PHT</option>
                      <option value="title">Tiêu đề / Hướng dẫn (chỉ hiển thị)</option>
                    </select>
                    <select value={newQFontSize} onChange={(e) => setNewQFontSize(Number(e.target.value))} style={{ padding: 6 }}>
                      {FONT_SIZE_PRESETS.map((p) => (
                        <option key={p.value} value={p.value}>{p.label}</option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    rows={3}
                    value={newQPrompt}
                    onChange={(e) => setNewQPrompt(e.target.value)}
                    placeholder="Dán nội dung câu hỏi mới..."
                    style={{ width: "100%", padding: 8, boxSizing: "border-box" }}
                  />
                  {newQType === "mcq" && (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
                      {newQOptions.map((opt, idx) => (
                        <input
                          key={idx}
                          value={opt}
                          onChange={(e) => {
                            const copy = [...newQOptions];
                            copy[idx] = e.target.value;
                            setNewQOptions(copy);
                          }}
                          style={{ padding: 6 }}
                        />
                      ))}
                      <label style={{ fontSize: 13, gridColumn: "1 / -1" }}>
                        Đáp án đúng:{" "}
                        <select value={newQAnswer} onChange={(e) => setNewQAnswer(e.target.value)} style={{ padding: 4 }}>
                          {["A", "B", "C", "D"].map((k) => (
                            <option key={k} value={k}>{k}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <button type="button" onClick={handleAddQuestion}>Thêm câu hỏi</button>
                    <button type="button" onClick={() => setShowAddQuestion(false)}>Hủy</button>
                  </div>
                </div>
              )}

              {showAddVideo && (
                <div style={{ marginTop: 12, padding: 12, background: "#f8fafc", border: "1px solid #d97706", borderRadius: 8 }}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Thêm video cho Trạm {syncedStationNum}</div>
                  <input
                    value={videoTitle}
                    onChange={(e) => setVideoTitle(e.target.value)}
                    placeholder="Tiêu đề video"
                    style={{ width: "100%", padding: 7, marginBottom: 8, boxSizing: "border-box" }}
                  />
                  <input
                    value={videoUrl}
                    onChange={(e) => setVideoUrl(e.target.value)}
                    placeholder="Dán link YouTube hoặc link .mp4..."
                    style={{ width: "100%", padding: 7, marginBottom: 8, boxSizing: "border-box" }}
                  />
                  <input type="file" accept="video/*" onChange={handleLocalVideoFile} />
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <button type="button" onClick={handleAddVideo}>Lưu video vào trạm</button>
                    <button type="button" onClick={() => setShowAddVideo(false)}>Hủy</button>
                  </div>
                </div>
              )}

              {showAddImage && (
                <div style={{ marginTop: 12, padding: 12, background: "#f8fafc", border: "1px solid #cbd5e1", borderRadius: 8 }}>
                  <div style={{ fontWeight: 600, marginBottom: 6 }}>
                    Tải ảnh cho câu hỏi {qIdx + 1} (Trạm {syncedStationNum})
                  </div>
                  <input type="file" accept="image/*" onChange={(e) => handleQuestionImageUpload(e, qIdx)} />
                  <button type="button" onClick={() => setShowAddImage(false)} style={{ marginTop: 8, marginLeft: 8 }}>
                    Đóng
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveQuestionImage(qIdx)}
                    style={{ marginTop: 8, marginLeft: 8, color: "#b91c1c", background: "#fff", border: "1px solid #fca5a5", borderRadius: 6 }}
                  >
                    Xóa ảnh
                  </button>
                </div>
              )}

              {mediaList.length > 0 && (
                <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
                  {mediaList.map((m) => (
                    <div key={m.id} style={{ background: "#f8fafc", border: "1px solid #cbd5e1", borderRadius: 8, padding: 10 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                        <strong>Video: {m.title}</strong>
                        <button type="button" onClick={() => removeMedia(m.id)} style={{ color: "#b91c1c" }}>Gỡ</button>
                      </div>
                      {m.kind === "youtube" && m.embedUrl ? (
                        <iframe
                          src={m.embedUrl}
                          title={m.title}
                          style={{ width: "100%", height: 280, border: 0, borderRadius: 6 }}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                        />
                      ) : (
                        <video src={m.url} controls style={{ width: "100%", maxHeight: 280, borderRadius: 6 }} />
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div style={{ marginTop: 14, padding: 12, background: "#f8fafc", border: "1px solid #cbd5e1", borderRadius: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
                  Đồng hồ độc lập Trạm {syncedStationNum}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                  {TIMER_PRESETS.map((p) => {
                    const active = selectedSeconds === p.seconds;
                    return (
                      <button
                        key={p.seconds}
                        type="button"
                        onClick={() => selectPresetForCurrentStation(p.seconds)}
                        style={{
                          padding: "6px 10px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          background: active ? "#0f766e" : "#ffffff",
                          color: active ? "#fff" : "#0f172a",
                          fontWeight: active ? 700 : 500,
                          cursor: "pointer",
                        }}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <button type="button" onClick={startStationTimer}>Bắt đầu đếm ngược</button>
                  <button type="button" onClick={stopStationTimer}>Dừng</button>
                  <button type="button" onClick={restartStationTimer}>Đặt lại mốc đã chọn</button>
                  <span
                    style={{
                      fontSize: 24,
                      fontWeight: 700,
                      color: displaySec <= 10 && currentTimerObj?.running ? "#dc2626" : "#0f766e",
                      marginLeft: 6,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {formatMMSS(displaySec)}
                  </span>
                </div>
              </div>
            </div>

            <div style={{ border: "1px solid #cbd5e1", borderRadius: 10, padding: 12, textAlign: "center", background: "#ffffff" }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Quét QR vào nhóm</div>
              {qrUrl && <img src={qrUrl} alt="QR vào phòng" style={{ width: 160, height: 160 }} />}
              <div style={{ fontSize: 11, wordBreak: "break-all", color: "#475569" }}>{joinUrl}</div>
            </div>
          </div>

          <div style={{ marginTop: 20, marginBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Kết quả nộp trắc nghiệm Trạm {syncedStationNum}</h3>
            <button
              type="button"
              onClick={awardPointsByRank}
              style={{ padding: "6px 12px", background: "#0f766e", color: "#ffffff", border: "none", borderRadius: 6, cursor: "pointer", fontWeight: 600 }}
            >
              Cộng điểm theo hạng (#1 +2đ, #2 +1đ)
            </button>
          </div>

          <div style={{ overflowX: "auto", background: "#ffffff", borderRadius: 10 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ background: "#f1f5f9", textAlign: "left" }}>
                  <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Hạng</th>
                  <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Nhóm</th>
                  <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Đáp án từng câu</th>
                  <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Đúng</th>
                  <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Thời gian làm</th>
                  <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Nộp lúc</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(teams)
                  .map(([key, t]) => ({ key, name: t.name, sub: t.submissions?.[stationKey] || null }))
                  .sort((a, b) => {
                    if (!a.sub && !b.sub) return 0;
                    if (!a.sub) return 1;
                    if (!b.sub) return -1;
                    return Number(a.sub.durationSec || 999999) - Number(b.sub.durationSec || 999999);
                  })
                  .map((row, idx) => {
                    const answersText = row.sub?.answers
                      ? Object.entries(row.sub.answers)
                          .map(([qKey, ans]) => `C${Number(qKey) + 1}:${ans || "-"}`)
                          .join(" · ")
                      : "Chưa nộp";
                    return (
                      <tr key={row.key}>
                        <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{row.sub ? `#${idx + 1}` : "-"}</td>
                        <td style={{ padding: 8, border: "1px solid #cbd5e1" }}><strong>{row.name}</strong></td>
                        <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{answersText}</td>
                        <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{row.sub ? `${row.sub.correctCount}/${row.sub.totalMcq}` : "-"}</td>
                        <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{row.sub ? formatDuration(row.sub.durationSec) : "-"}</td>
                        <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>
                          {row.sub?.submittedAt ? new Date(row.sub.submittedAt).toLocaleTimeString("vi-VN") : "-"}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>

          <div style={{ marginTop: 20, marginBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Bảng đồng bộ trực tiếp 4 nhóm</h3>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => clearTeamsActivity(false)}
                style={{ padding: "6px 12px", background: "#fef3c7", color: "#92400e", border: "1px solid #f59e0b", borderRadius: 6, cursor: "pointer", fontWeight: 600 }}
              >
                Xóa nội dung 4 nhóm (giữ điểm)
              </button>
              <button
                type="button"
                onClick={() => clearTeamsActivity(true)}
                style={{ padding: "6px 12px", background: "#fee2e2", color: "#991b1b", border: "1px solid #ef4444", borderRadius: 6, cursor: "pointer", fontWeight: 600 }}
              >
                Xóa nội dung + về 0đ
              </button>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 12 }}>
            {Object.entries(teams).map(([key, t]) => (
              <div key={key} style={{ border: "1px solid #cbd5e1", borderRadius: 10, padding: 12, background: "#ffffff" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>{t.name}</strong>
                  <span style={{ fontSize: 18, fontWeight: 700, color: "#0f766e" }}>{t.score} đ</span>
                </div>
                <div style={{ fontSize: 13, marginTop: 6 }}>
                              Đáp án T1: <strong>{t.answerS1 || "-"}</strong> · T3:{" "}
            <strong>{formatStation3Answers(t)}</strong>


                </div>
                <div style={{ fontSize: 13 }}>
                  PHT: <strong>{t.phtStatus}</strong> – {t.phtSummary || "Chưa có tóm tắt"}
                </div>
                <div style={{ fontSize: 13 }}>
                  Trạm 4: <strong>{t.s4Status || "Chưa nộp"}</strong> – {t.s4Summary || "Chưa có tóm tắt"}
                </div>
                <div style={{ fontSize: 13 }}>Vận dụng T4: {t.ideaS4 || "-"}</div>
                <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                  <button type="button" onClick={() => adjustScore(key, 1)}>+1</button>
                  <button type="button" onClick={() => adjustScore(key, 2)}>+2</button>
                  <button type="button" onClick={() => adjustScore(key, -1)}>-1</button>
                </div>
              </div>
            ))}
          </div>

          <h3 style={{ marginTop: 20 }}>Chấm điểm chéo chờ duyệt</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {pendingPeerReviews.map(([id, r]) => (
              <div
                key={id}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", border: "1px solid #e2e8f0", borderRadius: 8, padding: 10, background: "#ffffff" }}
              >
                <div>
                  <strong>{r.fromTeamName}</strong> đánh giá <strong>{r.toTeamName}</strong>:{" "}
                  <span>+{r.points} điểm</span> — <em>{r.reason}</em>
                </div>
                <button type="button" onClick={() => approveReview(id, r)}>Duyệt cộng điểm</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
    </TeacherAuthGate>

  );
}
