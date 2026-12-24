import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { ref, set, update, onValue } from "firebase/database";
import { db } from "../firebase";
import { LESSONS } from "../data/lessons";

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
        },
      ],
      media: [],
    };
  }
  if (stationNum === 2) {
    return {
      questions: [{ type: "text", prompt: lesson.station2, options: [], answer: "" }],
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
        },
      ],
      media: [],
    };
  }
  return {
    questions: [{ type: "text", prompt: lesson.station4, options: [], answer: "" }],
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

        // Nếu vẫn lớn (~> 450KB chuỗi base64) thì giảm dần chất lượng để RTDB luôn nhận mượt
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
export default function TeacherDashboard({ roomCode, setRoomCode }) {
  const containerRef = useRef(null);
  const alarmPlayedRef = useRef({ s1: false, s2: false, s3: false, s4: false });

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

  // Trạng thái sửa / thêm câu hỏi & video tại trạm hiện tại
  const [isEditing, setIsEditing] = useState(false);
  const [draftPrompt, setDraftPrompt] = useState("");
  const [draftOptions, setDraftOptions] = useState(["A. ", "B. ", "C. ", "D. "]);
  const [draftAnswer, setDraftAnswer] = useState("B");
  const [showAddQuestion, setShowAddQuestion] = useState(false);
  const [newQPrompt, setNewQPrompt] = useState("");
  const [newQType, setNewQType] = useState("mcq");
  const [newQOptions, setNewQOptions] = useState(["A. ", "B. ", "C. ", "D. "]);
  const [newQAnswer, setNewQAnswer] = useState("B");
  const [showAddVideo, setShowAddVideo] = useState(false);
  const [showAddImage, setShowAddImage] = useState(false);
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
        if (!val.stationTimers) {
          const fallback = createDefaultTimers();
          if (val.timer) {
            fallback[`s${Number(val.station || 1)}`] = val.timer;
          }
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

  const stationTimers = room?.stationTimers || createDefaultTimers();

 useEffect(() => {
  const updateAllDisplays = () => {
    const nextDisplay = { s1: 0, s2: 0, s3: 0, s4: 0 };
    ["s1", "s2", "s3", "s4"].forEach((key) => {
      const t = stationTimers[key];
      const rem = computeRemaining(t);
      nextDisplay[key] = rem;
      if (rem > 0) {
        alarmPlayedRef.current[key] = false;
      } else if (t?.running && !alarmPlayedRef.current[key]) {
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
  const stationNum = Number(room?.station || 1);
  const stationKey = `s${stationNum}`;
  const lesson = LESSONS[gradeKey];
  const teams = room?.teams || {};
  const peerReviews = room?.peerReviews || {};

  const currentTimerObj = stationTimers[stationKey] || { remaining: 180, running: false, updatedAt: Date.now() };
  const displaySec = displayByStation[stationKey] ?? 0;
  const selectedSeconds = selectedSecondsByStation[stationKey] ?? 180;

  const defaults = buildStationDefaults(lesson, stationNum);
  const savedStation = room?.customLessons?.[gradeKey]?.[stationKey];
  const questions =
    Array.isArray(savedStation?.questions) && savedStation.questions.length > 0
      ? savedStation.questions
      : defaults.questions;
  const mediaList = Array.isArray(savedStation?.media) ? savedStation.media : [];

  const qIdxRaw = Number(room?.stationQuestionIdx?.[stationKey] || 0);
  const qIdx = Math.min(Math.max(0, qIdxRaw), questions.length - 1);
  const currentQ = questions[qIdx] || defaults.questions[0];

  const safeUpdate = (path, data) => {
    setErrMsg("");
    return update(ref(db, path), data).catch((err) => setErrMsg(err.message));
  };

  const setGrade = (grade) => {
    setIsEditing(false);
    setShowAddQuestion(false);
    setShowAddVideo(false);
    safeUpdate(`rooms/${roomCode}`, { grade, pickedTeam: "" });
  };

  const setStation = (station) => {
    setIsEditing(false);
    setShowAddQuestion(false);
    setShowAddVideo(false);
    safeUpdate(`rooms/${roomCode}`, { station, pickedTeam: "" });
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
    const baseSec =
      displaySec > 0 ? displaySec : Math.max(1, Number(selectedSeconds) || 180);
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

  const stopStationTimer = () =>
    safeUpdate(`rooms/${roomCode}/stationTimers/${stationKey}`, {
      remaining: displaySec,
      running: false,
      updatedAt: Date.now(),
    });

  const openEditCurrent = () => {
    setDraftPrompt(currentQ.prompt || "");
    const opts = currentQ.options?.length === 4 ? [...currentQ.options] : ["A. ", "B. ", "C. ", "D. "];
    setDraftOptions(opts);
    setDraftAnswer(currentQ.answer || "B");
    setIsEditing(true);
    setShowAddQuestion(false);
  };

  const saveCurrentQuestion = async () => {
    const updatedQuestions = questions.map((q, i) =>
      i === qIdx
        ? {
            ...q,
            prompt: draftPrompt.trim() || q.prompt,
            options: q.type === "mcq" ? draftOptions.map((o) => o.trim()) : [],
            answer: q.type === "mcq" ? draftAnswer : "",
          }
        : q
    );
    await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
      questions: updatedQuestions,
      media: mediaList,
    });
    setIsEditing(false);
    setStatusMsg(`Đã lưu sửa câu hỏi Trạm ${stationNum}.`);
  };

  const handleAddQuestion = async () => {
    if (!newQPrompt.trim()) return;
    const item = {
      type: newQType,
      prompt: newQPrompt.trim(),
      options: newQType === "mcq" ? newQOptions.map((o) => o.trim()) : [],
      answer: newQType === "mcq" ? newQAnswer : "",
    };
    const updatedQuestions = [...questions, item];
    await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
      questions: updatedQuestions,
      media: mediaList,
    });
    await safeUpdate(`rooms/${roomCode}/stationQuestionIdx`, {
      [stationKey]: updatedQuestions.length - 1,
    });
    setNewQPrompt("");
    setShowAddQuestion(false);
    setStatusMsg(`Đã thêm câu hỏi mới vào Trạm ${stationNum}.`);
  };

  const handleDeleteQuestion = async () => {
    if (questions.length <= 1) {
      setStatusMsg("Mỗi trạm cần giữ ít nhất 1 câu hỏi; bạn có thể bấm Sửa câu hỏi.");
      return;
    }
    const updatedQuestions = questions.filter((_, i) => i !== qIdx);
    const nextIdx = Math.max(0, qIdx - 1);
    await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, {
      questions: updatedQuestions,
      media: mediaList,
    });
    await safeUpdate(`rooms/${roomCode}/stationQuestionIdx`, { [stationKey]: nextIdx });
    setStatusMsg("Đã xóa câu hỏi hiện tại.");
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

    await safeUpdate(
      `rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`,
      { questions: nextQuestions }
    );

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

    await safeUpdate(
      `rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`,
      { questions: nextQuestions, media: mediaList }
    );
    setStatusMsg(`Đã xóa ảnh của câu hỏi ${index + 1}.`);
  } catch (err) {
    setErrMsg(err?.message || "Không xóa được ảnh câu hỏi.");
  }
};
  const handleBgOverlayChange = async (nextOverlay) => {
    if (!roomCode) return;
    const clamped = Math.min(0.85, Math.max(0, Number(nextOverlay)));
    await safeUpdate(
      `rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`,
      { bgOverlay: clamped }
    );
  };

    const handleLessonBgUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const bgDataUrl = await compressImageToDataUrl(file);
      const currentOverlay = Number(savedStation?.bgOverlay);
      const bgOverlay = Number.isFinite(currentOverlay) ? currentOverlay : 0.35;
      await safeUpdate(
        `rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`,
        {
          questions,
          media: mediaList,
          bgImageUrl: bgDataUrl,
          bgOverlay,
        }
      );
      setStatusMsg(`Đã cập nhật hình nền cho Trạm ${stationNum}.`);
      e.target.value = "";
    } catch (err) {
      setErrMsg(err?.message || "Không tải được hình nền.");
    }
  };


  const handleRemoveLessonBg = async () => {
    try {
      await safeUpdate(
        `rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`,
        {
          questions,
          media: mediaList,
          bgImageUrl: null,
        }
      );
      setStatusMsg(`Đã gỡ hình nền của Trạm ${stationNum}.`);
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
    setStatusMsg(`Đã gắn video vào Trạm ${stationNum}.`);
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

  const resetStationDefault = async () => {
    await safeUpdate(`rooms/${roomCode}/customLessons/${gradeKey}/${stationKey}`, null);
    await safeUpdate(`rooms/${roomCode}/stationQuestionIdx`, { [stationKey]: 0 });
    setIsEditing(false);
    setStatusMsg(`Đã khôi phục nội dung SGK mặc định cho Trạm ${stationNum}.`);
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await containerRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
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
      .sort(
        (a, b) =>
          Number(a.sub.durationSec || 999999) - Number(b.sub.durationSec || 999999)
      );

    if (!ranked.length) {
      setStatusMsg("Chưa có nhóm nào nộp bài ở trạm này để cộng điểm theo hạng.");
      return;
    }

    const updates = {};
    if (ranked[0]) {
      updates[`rooms/${roomCode}/teams/${ranked[0].key}/score`] = ranked[0].score + 2;
    }
    if (ranked[1]) {
      updates[`rooms/${roomCode}/teams/${ranked[1].key}/score`] = ranked[1].score + 1;
    }

    update(ref(db), updates)
      .then(() => {
        const msg = ranked[1]
          ? `Đã cộng +2 cho ${ranked[0].name} (#1) và +1 cho ${ranked[1].name} (#2).`
          : `Đã cộng +2 cho ${ranked[0].name} (#1).`;
        setStatusMsg(msg);
      })
      .catch((err) => setErrMsg(err.message));
  };

  const clearTeamsActivity = (resetScores = false) => {
    const label = resetScores
      ? "Xóa toàn bộ nội dung hoạt động VÀ đưa điểm 4 nhóm về 0?"
      : "Xóa toàn bộ đáp án T1/T3, PHT T2, Vận dụng T4 và bài nộp trắc nghiệm của 4 nhóm? (Vẫn giữ nguyên điểm)";
    if (!window.confirm(label)) return;

    const updates = {};
    Object.keys(teams).forEach((key) => {
      updates[`rooms/${roomCode}/teams/${key}/answerS1`] = "";
      updates[`rooms/${roomCode}/teams/${key}/answerS3`] = "";
      updates[`rooms/${roomCode}/teams/${key}/phtStatus`] = "Chưa nộp";
      updates[`rooms/${roomCode}/teams/${key}/phtSummary`] = "";
      updates[`rooms/${roomCode}/teams/${key}/ideaS4`] = "";
      updates[`rooms/${roomCode}/teams/${key}/submissions`] = null;
      if (resetScores) {
        updates[`rooms/${roomCode}/teams/${key}/score`] = 0;
      }
    });

    update(ref(db), updates)
      .then(() => {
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
    setRoomCode(code);
  };

  const formatMMSS = (sec) =>
    `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

  return (
    <div
      ref={containerRef}
      style={{
        padding: 20,
        fontFamily: "system-ui, sans-serif",
        maxWidth: 1180,
        margin: "0 auto",
        textAlign: "left",
        background: "#ffffff",
        minHeight: "100vh",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 16,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <div>
          <h2 style={{ margin: 0 }}>Cổng Giáo viên – Hành trình săn kho báu CN 6–9</h2>
          <p style={{ margin: "4px 0 0", color: "#475569" }}>
            Mã phòng: <strong>{roomCode}</strong> · Bài: <strong>{lesson.title}</strong>
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <select value={gradeKey} onChange={(e) => setGrade(e.target.value)} style={{ padding: 8 }}>
            {Object.values(LESSONS).map((l) => (
              <option key={l.id} value={l.id}>
                {l.gradeLabel} – {l.title}
              </option>
            ))}
          </select>
          <button onClick={createNewRoom} style={{ padding: "8px 12px" }}>
            Tạo phòng mới
          </button>
          <button onClick={() => setSoundEnabled((s) => !s)} style={{ padding: "8px 12px" }}>
            {soundEnabled ? "Chuông: Bật" : "Chuông: Tắt"}
          </button>
          <button onClick={toggleFullscreen} style={{ padding: "8px 12px" }}>
            {isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"}
          </button>
        </div>
      </div>

      {errMsg && (
        <div
          style={{
            marginTop: 12,
            padding: "8px 12px",
            borderRadius: 8,
            background: "#fee2e2",
            color: "#991b1b",
          }}
        >
          Lỗi đồng bộ Firebase: {errMsg}
        </div>
      )}
      {statusMsg && (
        <div
          style={{
            marginTop: 10,
            padding: "6px 12px",
            borderRadius: 8,
            background: "#ecfdf5",
            color: "#065f46",
            fontSize: 13,
          }}
        >
          {statusMsg}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 200px", gap: 16, marginTop: 16 }}>
        <div
          style={{
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            padding: 16,
            background: "#f8fafc",
          }}
        >
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            {[1, 2, 3, 4].map((st) => {
              const key = `s${st}`;
              const tRunning = stationTimers[key]?.running;
              return (
                <button
                  key={st}
                  onClick={() => setStation(st)}
                  style={{
                    padding: "8px 14px",
                    background: stationNum === st ? "#0f766e" : "#e2e8f0",
                    color: stationNum === st ? "#fff" : "#0f172a",
                    border: "none",
                    borderRadius: 6,
                    cursor: "pointer",
                  }}
                >
                  Trạm {st} · {formatMMSS(displayByStation[key] ?? 0)}
                  {tRunning ? " ▶" : ""}
                </button>
              );
            })}
            <button onClick={pickRandomTeam} style={{ padding: "8px 14px", marginLeft: "auto" }}>
              Bốc thăm báo cáo
            </button>
          </div>

          {/* Thanh thao tác câu hỏi & học liệu ngay tại mỗi trạm */}
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
              padding: "8px 10px",
              background: "#ffffff",
              border: "1px solid #e2e8f0",
              borderRadius: 8,
              marginBottom: 12,
            }}
          >
            <button onClick={openEditCurrent} style={{ padding: "6px 10px", fontWeight: 600 }}>
              Sửa câu hỏi
            </button>
            <button
              onClick={() => {
                setShowAddQuestion((v) => !v);
                setIsEditing(false);
              }}
              style={{ padding: "6px 10px" }}
            >
              + Thêm câu hỏi
            </button>
            <button onClick={() => setShowAddVideo((v) => !v)} style={{ padding: "6px 10px" }}>
              + Thêm video
            </button>
            <button onClick={() => setShowAddImage((v) => !v)} style={{ padding: "6px 10px" }}>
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
              <input
                type="file"
                accept="image/*"
                onChange={handleLessonBgUpload}
                style={{ display: "none" }}
              />
            </label>
            <button
              type="button"
              onClick={handleRemoveLessonBg}
              style={{ padding: "6px 10px", color: "#b91c1c" }}
            >
              Xóa nền
            </button>

<label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#334155" }}>
  <span>Độ mờ nền:</span>
  <input
    type="range"
    min={0}
    max={0.85}
    step={0.05}
    value={Number(savedStation?.bgOverlay ?? 0.35)}
    onChange={(e) => handleBgOverlayChange(e.target.value)}
  />
  <strong>{Math.round((1 - Number(savedStation?.bgOverlay ?? 0.35)) * 100)}% rõ</strong>
</label>


            {questions.length > 1 && (
              <div style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
                <button onClick={() => switchQuestion(-1)} disabled={qIdx === 0}>
                  Câu trước
                </button>
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  Câu {qIdx + 1}/{questions.length}
                </span>
                <button onClick={() => switchQuestion(1)} disabled={qIdx >= questions.length - 1}>
                  Câu sau
                </button>
                <button onClick={handleDeleteQuestion} style={{ color: "#b91c1c" }}>
                  Xóa câu
                </button>
              </div>
            )}
          </div>

          {/* Nội dung câu hỏi hiện tại */}
          <div>
            <strong>Trạm {stationNum}:</strong> {currentQ.prompt}
                        {currentQ?.imageUrl && (
              <div style={{ margin: "10px 0" }}>
                <img
                  src={currentQ.imageUrl}
                  alt={`Ảnh câu hỏi ${qIdx + 1}`}
                  style={{
                    maxWidth: "100%",
                    maxHeight: 280,
                    objectFit: "contain",
                    borderRadius: 8,
                    border: "1px solid #cbd5e1",
                  }}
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
            {stationNum === 2 && (
              <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
                {[1, 2, 3, 4].map((s) => (
                  <button key={s} onClick={() => setStepS2(s)}>
                    Bước S2: {s}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Khung sửa câu hỏi */}
          {isEditing && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                background: "#ffffff",
                border: "1px solid #0f766e",
                borderRadius: 8,
              }}
            >
              <div style={{ fontWeight: 700, marginBottom: 6 }}>
                Sửa nội dung Trạm {stationNum} (có thể dán trực tiếp)
              </div>
              <textarea
                rows={3}
                value={draftPrompt}
                onChange={(e) => setDraftPrompt(e.target.value)}
                placeholder="Dán câu hỏi hoặc yêu cầu vào đây..."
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
                  <label style={{ fontSize: 13, gridColumn: "1 / -1" }}>
                    Đáp án đúng:{" "}
                    <select
                      value={draftAnswer}
                      onChange={(e) => setDraftAnswer(e.target.value)}
                      style={{ padding: 4 }}
                    >
                      {["A", "B", "C", "D"].map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <button onClick={saveCurrentQuestion}>Lưu vào phòng</button>
                <button onClick={() => setIsEditing(false)}>Hủy</button>
              </div>
            </div>
          )}

          {/* Khung thêm câu hỏi mới */}
          {showAddQuestion && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                background: "#ffffff",
                border: "1px solid #0284c7",
                borderRadius: 8,
              }}
            >
              <div style={{ fontWeight: 700, marginBottom: 6 }}>
                Thêm câu hỏi mới cho Trạm {stationNum}
              </div>
              <select
                value={newQType}
                onChange={(e) => setNewQType(e.target.value)}
                style={{ padding: 6, marginBottom: 8 }}
              >
                <option value="mcq">Trắc nghiệm (A, B, C, D)</option>
                <option value="text">Tự luận / Nhiệm vụ PHT</option>
              </select>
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
                    <select
                      value={newQAnswer}
                      onChange={(e) => setNewQAnswer(e.target.value)}
                      style={{ padding: 4 }}
                    >
                      {["A", "B", "C", "D"].map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <button onClick={handleAddQuestion}>Thêm câu hỏi</button>
                <button onClick={() => setShowAddQuestion(false)}>Hủy</button>
              </div>
            </div>
          )}

          {/* Khung thêm video */}
          {showAddVideo && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                background: "#ffffff",
                border: "1px solid #d97706",
                borderRadius: 8,
              }}
            >
              <div style={{ fontWeight: 700, marginBottom: 6 }}>
                Thêm video cho Trạm {stationNum} (YouTube / MP4 / file máy)
              </div>
              <input
                value={videoTitle}
                onChange={(e) => setVideoTitle(e.target.value)}
                placeholder="Tiêu đề video (VD: Quy trình lắp mạch đèn)"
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
                <button onClick={handleAddVideo}>Lưu video vào trạm</button>
                <button onClick={() => setShowAddVideo(false)}>Hủy</button>
              </div>
            </div>
          )}
      {showAddImage && (
        <div
          style={{
            marginTop: 12,
            padding: 12,
            background: "#f8fafc",
            border: "1px solid #cbd5e1",
            borderRadius: 8,
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 6 }}>
            Tải ảnh cho câu hỏi {qIdx + 1} (Trạm {stationNum})
          </div>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => handleQuestionImageUpload(e, qIdx)}
          />
          <button
            type="button"
            onClick={() => setShowAddImage(false)}
            style={{ marginTop: 8, marginLeft: 8 }}
          >
            Đóng
          </button>
          <button
            type="button"
            onClick={() => handleRemoveQuestionImage(qIdx)}
            style={{
              marginTop: 8,
              marginLeft: 8,
              color: "#b91c1c",
              background: "#fff",
              border: "1px solid #fca5a5",
              borderRadius: 6,
            }}
          >
            Xóa ảnh
          </button>

        </div>
      )}

          {/* Danh sách video đã gắn ở trạm */}
          {mediaList.length > 0 && (
            <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
              {mediaList.map((m) => (
                <div
                  key={m.id}
                  style={{
                    background: "#ffffff",
                    border: "1px solid #cbd5e1",
                    borderRadius: 8,
                    padding: 10,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                    <strong>Video: {m.title}</strong>
                    <button onClick={() => removeMedia(m.id)} style={{ color: "#b91c1c" }}>
                      Gỡ
                    </button>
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
                    <video
                      src={m.url}
                      controls
                      style={{ width: "100%", maxHeight: 280, borderRadius: 6 }}
                    />
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Bộ đồng hồ độc lập riêng cho từng trạm */}
          <div
            style={{
              marginTop: 14,
              padding: 12,
              background: "#ffffff",
              border: "1px solid #cbd5e1",
              borderRadius: 8,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
              Đồng hồ độc lập Trạm {stationNum} (không ảnh hưởng các trạm khác)
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
              {TIMER_PRESETS.map((p) => {
                const active = selectedSeconds === p.seconds;
                return (
                  <button
                    key={p.seconds}
                    onClick={() => selectPresetForCurrentStation(p.seconds)}
                    style={{
                      padding: "6px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: active ? "#0f766e" : "#f1f5f9",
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
              <button onClick={startStationTimer}>Bắt đầu đếm ngược</button>
              <button onClick={stopStationTimer}>Dừng</button>
              <button onClick={restartStationTimer}>Đặt lại mốc đã chọn</button>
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
              {room?.pickedTeam && (
                <span style={{ marginLeft: "auto", fontWeight: 700, color: "#b45309" }}>
                  Đang báo cáo: {room.pickedTeam}
                </span>
              )}
            </div>
          </div>
        </div>

        <div
          style={{
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            padding: 12,
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Quét QR vào nhóm</div>
          {qrUrl && <img src={qrUrl} alt="QR vào phòng" style={{ width: 160, height: 160 }} />}
          <div style={{ fontSize: 11, wordBreak: "break-all", color: "#475569" }}>{joinUrl}</div>
        </div>
      </div>

            <div
        style={{
          marginTop: 20,
          marginBottom: 10,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <h3 style={{ margin: 0 }}>
          Kết quả nộp trắc nghiệm Trạm {stationNum} (xếp theo tốc độ)
        </h3>
        <button
          onClick={awardPointsByRank}
          style={{
            padding: "6px 12px",
            background: "#0f766e",
            color: "#ffffff",
            border: "none",
            borderRadius: 6,
            cursor: "pointer",
            fontWeight: 600,
          }}
        >
          Cộng điểm theo hạng (#1 +2đ, #2 +1đ)
        </button>
      </div>
      <div
        style={{
          marginTop: 20,
          marginBottom: 10,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <h3 style={{ margin: 0 }}>Bảng đồng bộ trực tiếp 4 nhóm</h3>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            onClick={() => clearTeamsActivity(false)}
            style={{
              padding: "6px 12px",
              background: "#fef3c7",
              color: "#92400e",
              border: "1px solid #f59e0b",
              borderRadius: 6,
              cursor: "pointer",
              fontWeight: 600,
            }}
          >
            Xóa nội dung 4 nhóm (giữ điểm)
          </button>
          <button
            onClick={() => clearTeamsActivity(true)}
            style={{
              padding: "6px 12px",
              background: "#fee2e2",
              color: "#991b1b",
              border: "1px solid #ef4444",
              borderRadius: 6,
              cursor: "pointer",
              fontWeight: 600,
            }}
          >
            Xóa nội dung + về 0đ
          </button>
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))",
          gap: 12,
        }}
      >
        {Object.entries(teams).map(([key, t]) => (
          <div key={key} style={{ border: "1px solid #cbd5e1", borderRadius: 10, padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>{t.name}</strong>
              <span style={{ fontSize: 18, fontWeight: 700, color: "#0f766e" }}>{t.score} đ</span>
            </div>
            <div style={{ fontSize: 13, marginTop: 6 }}>
              Đáp án T1: <strong>{t.answerS1 || "-"}</strong> · T3:{" "}
              <strong>{t.answerS3 || "-"}</strong>
            </div>
            <div style={{ fontSize: 13 }}>
              PHT: <strong>{t.phtStatus}</strong> – {t.phtSummary || "Chưa có tóm tắt"}
            </div>
            <div style={{ fontSize: 13 }}>Vận dụng T4: {t.ideaS4 || "-"}</div>
            <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
              <button onClick={() => adjustScore(key, 1)}>+1</button>
              <button onClick={() => adjustScore(key, 2)}>+2</button>
              <button onClick={() => adjustScore(key, -1)}>-1</button>
            </div>
          </div>
        ))}
      </div>
            
      <div style={{ overflowX: "auto" }}>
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
              .map(([key, t]) => ({
                key,
                name: t.name,
                sub: t.submissions?.[stationKey] || null,
              }))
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
                    <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>
                      {row.sub ? `#${idx + 1}` : "-"}
                    </td>
                    <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>
                      <strong>{row.name}</strong>
                    </td>
                    <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{answersText}</td>
                    <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>
                      {row.sub ? `${row.sub.correctCount}/${row.sub.totalMcq}` : "-"}
                    </td>
                    <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>
                      {row.sub ? formatDuration(row.sub.durationSec) : "-"}
                    </td>
                    <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>
                      {row.sub?.submittedAt
                        ? new Date(row.sub.submittedAt).toLocaleTimeString("vi-VN")
                        : "-"}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>

      <h3 style={{ marginTop: 20 }}>Chấm điểm chéo chờ duyệt</h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {Object.entries(peerReviews)
          .filter(([, r]) => r.status === "pending")
          .map(([id, r]) => (
            <div
              key={id}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                border: "1px solid #e2e8f0",
                borderRadius: 8,
                padding: 10,
              }}
            >
              <div>
                <strong>{r.fromTeamName}</strong> đánh giá <strong>{r.toTeamName}</strong>:{" "}
                <span>+{r.points} điểm</span> — <em>{r.reason}</em>
              </div>
              <button onClick={() => approveReview(id, r)}>Duyệt cộng điểm</button>
            </div>
          ))}
      </div>
    </div>
  );
}
