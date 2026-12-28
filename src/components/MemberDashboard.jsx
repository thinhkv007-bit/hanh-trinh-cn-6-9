import { useEffect, useMemo, useState } from "react";
import { ref, onValue, update, push } from "firebase/database";
import { db } from "../firebase";
import { LESSONS } from "../data/lessons";

const TEAM_KEYS = [
  { key: "t1", name: "Nhóm 1" },
  { key: "t2", name: "Nhóm 2" },
  { key: "t3", name: "Nhóm 3" },
  { key: "t4", name: "Nhóm 4" },
];

// Cô đổi mật khẩu từng nhóm tại đây (hoặc đặt chung 1 mã nếu muốn)
const TEAM_PASSWORDS = {
  t1: "1111",
  t2: "2222",
  t3: "3333",
  t4: "4444",
};

function computeRemaining(timerObj) {
  if (!timerObj) return 0;
  const base = Number(timerObj.remaining || 0);
  if (!timerObj.running) return Math.max(0, base);
  const elapsed = Math.floor((Date.now() - Number(timerObj.updatedAt || Date.now())) / 1000);
  return Math.max(0, base - elapsed);
}

function formatMMSS(sec) {
  const safe = Math.max(0, Number(sec) || 0);
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

function formatDuration(sec) {
  const safe = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  if (m === 0) return `${s}s`;
  return `${m}p ${String(s).padStart(2, "0")}s`;
}

const compressPhtImage = (file, { maxWidth = 1600, maxHeight = 1120, quality = 0.78 } = {}) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Không đọc được ảnh sản phẩm."));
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

        let q = quality;
        let dataUrl = canvas.toDataURL("image/jpeg", q);
        while (dataUrl.length > 900_000 && q > 0.42) {
          q -= 0.08;
          dataUrl = canvas.toDataURL("image/jpeg", q);
        }
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

const rotateDataUrl90 = (dataUrl) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error("Không xoay được ảnh."));
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.height;
      canvas.height = img.width;
      const ctx = canvas.getContext("2d");
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      resolve(canvas.toDataURL("image/jpeg", 0.78));
    };
    img.src = dataUrl;
  });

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

export default function MemberDashboard({ roomCode }) {
  const authStorageKey = `hs_team_auth_${roomCode}`;

  const [room, setRoom] = useState(null);
  const [myTeamKey, setMyTeamKey] = useState("t1");
  const [loginTeamKey, setLoginTeamKey] = useState("t1");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [isTeamAuthenticated, setIsTeamAuthenticated] = useState(false);

  const [remainingSec, setRemainingSec] = useState(0);

  const [localQIdx, setLocalQIdx] = useState(0);
  const [draftAnswers, setDraftAnswers] = useState({});
  const [essayAnswers, setEssayAnswers] = useState({});
  const [startedAtMs, setStartedAtMs] = useState(null);
  const [submittedSnapshot, setSubmittedSnapshot] = useState(null);

  const [phtSummary, setPhtSummary] = useState("");
  const [phtImageData, setPhtImageData] = useState("");
  const [phtImageName, setPhtImageName] = useState("");
  const [phtClearedManually, setPhtClearedManually] = useState(false);
  const [s4ClearedManually, setS4ClearedManually] = useState(false);
  const [isUploadingPht, setIsUploadingPht] = useState(false);

  const [ideaS4, setIdeaS4] = useState("");
  const [targetTeamKey, setTargetTeamKey] = useState("t2");
  const [points, setPoints] = useState(1);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    try {
      const savedKey = sessionStorage.getItem(authStorageKey);
      if (savedKey && TEAM_KEYS.some((t) => t.key === savedKey)) {
        setMyTeamKey(savedKey);
        setLoginTeamKey(savedKey);
        setIsTeamAuthenticated(true);
      } else {
        setIsTeamAuthenticated(false);
      }
    } catch {
      setIsTeamAuthenticated(false);
    }
  }, [authStorageKey]);

  useEffect(() => {
    const unsub = onValue(ref(db, `rooms/${roomCode}`), (snap) => {
      if (snap.exists()) setRoom(snap.val());
    });
    return () => unsub();
  }, [roomCode]);

  const gradeKey = room?.grade || "cn6";
  const stationNum = Number(room?.station || 1);
  const stationKey = `s${stationNum}`;
    const stationNames = room?.stationNames || {};
  const getStationLabel = (num) => stationNames?.[num]?.trim() || `Trạm ${num}`;

  const isStation4 = stationNum === 4;
  const isStation3 = stationNum === 3;
const activeImageField = isStation4 ? "s4ImageUrl" : "phtImageUrl";
const activeNameField = isStation4 ? "s4ImageName" : "phtImageName";
const activeSummaryField = isStation4 ? "s4Summary" : "phtSummary";
const activeStatusField = isStation4 ? "s4Status" : "phtStatus";
const activeClearedManually = isStation4 ? s4ClearedManually : phtClearedManually;
const setActiveClearedManually = isStation4 ? setS4ClearedManually : setPhtClearedManually;

  const lesson = LESSONS[gradeKey];
  const myTeamName = TEAM_KEYS.find((t) => t.key === myTeamKey)?.name || "Nhóm 1";

  const activeTimer =
    room?.stationTimers?.[stationKey] ||
    (Number(room?.station || 1) === stationNum ? room?.timer : null);

  useEffect(() => {
    const syncTimer = () => setRemainingSec(computeRemaining(activeTimer));
    syncTimer();
    const id = setInterval(syncTimer, 500);
    return () => clearInterval(id);
  }, [activeTimer]);

  const defaults = buildStationDefaults(lesson, stationNum);
  const savedStation = room?.customLessons?.[gradeKey]?.[stationKey];
  const questions =
    Array.isArray(savedStation?.questions) && savedStation.questions.length > 0
      ? savedStation.questions
      : defaults.questions;
  const mediaList = Array.isArray(savedStation?.media) ? savedStation.media : [];
  const lessonBgUrl = savedStation?.bgImageUrl || "";
  const rawOverlay = Number(savedStation?.bgOverlay);
  const bgOverlay = Number.isFinite(rawOverlay) ? Math.min(0.85, Math.max(0, rawOverlay)) : 0.35;

  const mcqQuestions = useMemo(
    () =>
      questions
        .map((q, idx) => ({ ...q, _idx: idx }))
        .filter((q) => q.type === "mcq"),
    [questions]
  );
  const titleQuestions = useMemo(
  () =>
    questions
      .map((q, idx) => ({ ...q, _idx: idx }))
      .filter((q) => q.type === "title"),
  [questions]
);
const indexedQuestions = useMemo(
  () => questions.map((q, idx) => ({ ...q, _idx: idx })),
  [questions]
);

const essayQuestions = useMemo(
  () =>
    questions
      .map((q, idx) => ({ ...q, _idx: idx }))
      .filter((q) => {
        const t = String(q?.type || "").toLowerCase();
        if (t === "mcq" || t === "title") return false;
        if (["essay", "open", "text", "short", "tuluan"].includes(t)) return true;
        const hasOptions = Array.isArray(q?.options) && q.options.length > 0;
        const text = q?.prompt ?? q?.question ?? q?.text ?? "";
        return !hasOptions && Boolean(String(text).trim());
      }),
  [questions]
);




  const safeMcqPos = Math.min(Math.max(0, localQIdx), Math.max(0, mcqQuestions.length - 1));
  const currentMcq = mcqQuestions[safeMcqPos] || null;

  useEffect(() => {
    const sub = room?.teams?.[myTeamKey]?.submissions?.[stationKey];
    if (sub && sub.gradeKey === gradeKey) {
      setSubmittedSnapshot(sub);
      if (sub.answers && typeof sub.answers === "object") {
        setDraftAnswers(sub.answers);
              setEssayAnswers(sub.answers);
      }
    } else {
      setSubmittedSnapshot(null);
      setDraftAnswers({});
      setEssayAnswers({});
      setLocalQIdx(0);
      setStartedAtMs(null);
    }
  }, [
    roomCode,
    gradeKey,
    stationKey,
    myTeamKey,
    room?.teams?.[myTeamKey]?.submissions?.[stationKey]?.submittedAt,
  ]);

      useEffect(() => {
    const teamData = room?.teams?.[myTeamKey];
    if (activeClearedManually) return;
    const savedUrl = teamData?.[activeImageField];
    const savedName = teamData?.[activeNameField];
    if (savedUrl && !phtImageData) {
      setPhtImageData(savedUrl);
      setPhtImageName(savedName || (isStation4 ? "Ảnh sản phẩm Trạm 4" : "Ảnh sản phẩm đã gửi"));
    }
  }, [
    room?.teams?.[myTeamKey]?.phtImageUrl,
    room?.teams?.[myTeamKey]?.phtImageName,
    room?.teams?.[myTeamKey]?.s4ImageUrl,
    room?.teams?.[myTeamKey]?.s4ImageName,
    activeImageField,
    activeNameField,
    activeClearedManually,
    isStation4,
    myTeamKey,
    phtImageData,
  ]);



  useEffect(() => {
    if (targetTeamKey === myTeamKey) {
      const fallback = TEAM_KEYS.find((t) => t.key !== myTeamKey)?.key || "t2";
      setTargetTeamKey(fallback);
    }
  }, [myTeamKey, targetTeamKey]);

  useEffect(() => {
    if (isTeamAuthenticated && activeTimer?.running && !startedAtMs && !submittedSnapshot) {
      setStartedAtMs(Number(activeTimer.updatedAt) || Date.now());
    }
  }, [isTeamAuthenticated, activeTimer?.running, activeTimer?.updatedAt, startedAtMs, submittedSnapshot]);

  const handleTeamLogin = (e) => {
    e.preventDefault();
    const expectedPass = TEAM_PASSWORDS[loginTeamKey];
    if (!expectedPass || loginPassword.trim() !== expectedPass) {
      setLoginError("Sai mật khẩu nhóm. Vui lòng kiểm tra lại với giáo viên.");
      return;
    }

    try {
      sessionStorage.setItem(authStorageKey, loginTeamKey);
    } catch {
      // Bỏ qua nếu trình duyệt chặn sessionStorage
    }

    setMyTeamKey(loginTeamKey);
    setIsTeamAuthenticated(true);
    setLoginPassword("");
    setLoginError("");
    setNotice(`Đã đăng nhập ${TEAM_KEYS.find((t) => t.key === loginTeamKey)?.name || loginTeamKey}.`);
  };

  const handleLogout = () => {
    try {
      sessionStorage.removeItem(authStorageKey);
    } catch {
      // Bỏ qua nếu trình duyệt chặn sessionStorage
    }
    setIsTeamAuthenticated(false);
    setLoginPassword("");
    setLoginError("");
    setNotice("");
  };

  const pickOptionForCurrentMcq = (optionLetter) => {
    if (!currentMcq) return;
    const now = Date.now();
    if (!startedAtMs) setStartedAtMs(now);
    const qKey = String(currentMcq._idx);
    setDraftAnswers((prev) => ({ ...prev, [qKey]: optionLetter }));
    setNotice(`Đã chọn ${optionLetter} cho Câu ${safeMcqPos + 1} (chưa gửi — nhớ bấm Nộp bài).`);
  };

    const submitMcqQuiz = async () => {
    const gradableQuestions = indexedQuestions.filter(
      (q) => String(q?.type || "").toLowerCase() !== "title"
    );
    if (!gradableQuestions.length) return;

    const now = Date.now();
    const startRef = startedAtMs || Number(activeTimer?.updatedAt) || now;
    const durationSec = Math.max(1, Math.round((now - startRef) / 1000));

    let correctCount = 0;
    const answersMap = {};

    gradableQuestions.forEach((q) => {
      const t = String(q?.type || "").toLowerCase();
      const key = String(q._idx);
      if (t === "mcq") {
        const chosen = draftAnswers[key] || "";
        answersMap[key] = chosen;
        if (q.answer && chosen && chosen.toUpperCase() === String(q.answer).toUpperCase()) {
          correctCount += 1;
        }
      } else {
        const val = (essayAnswers[key] || "").trim();
        answersMap[key] = val;
      }
    });

    const answeredCount = gradableQuestions.filter((q) =>
      Boolean(String(answersMap[String(q._idx)] || "").trim())
    ).length;

    const detailText =
      stationNum === 3
        ? indexedQuestions
            .map((q, orderIdx) => {
              const t = String(q?.type || "").toLowerCase();
              if (t === "title") return "";
              const ans = String(answersMap[String(q._idx)] || "").trim();
              return ans ? `C${orderIdx + 1}:${ans}` : "";
            })
            .filter(Boolean)
            .join(" · ")
        : "";

    const payload = {
      gradeKey,
      station: stationNum,
      answers: answersMap,
      answeredCount,
      totalMcq: mcqQuestions.length,
      totalQuestions: gradableQuestions.length,
      correctCount,
      startedAt: startRef,
      submittedAt: now,
      durationSec,
      timerRemainingAtSubmit: remainingSec,
    };

    const legacyPatch =
      stationNum === 1 && mcqQuestions.length > 0
        ? { answerS1: answersMap[String(mcqQuestions[0]._idx)] || "" }
        : stationNum === 3 && mcqQuestions.length > 0
        ? { answerS3: answersMap[String(mcqQuestions[0]._idx)] || "" }
        : {};

    await update(ref(db, `rooms/${roomCode}/teams/${myTeamKey}`), {
      ...legacyPatch,
      [`submissions/${stationKey}`]: payload,
      ...(stationNum === 3 ? { detailS3: detailText || legacyPatch.answerS3 || "" } : {}),
    });

    setSubmittedSnapshot(payload);
    setNotice(
      `Đã gửi ${answeredCount}/${gradableQuestions.length} câu · Thời gian: ${formatDuration(durationSec)}.`
    );
  };


      const handlePhtFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingPht(true);
    try {
      const compressed = await compressPhtImage(file);
      setActiveClearedManually(false);
      setPhtImageData(compressed);
      setPhtImageName(file.name || "san-pham-pht.jpg");
      setNotice("Đã chọn ảnh sản phẩm PHT. Có thể xoay 90° rồi bấm Gửi trạng thái & sản phẩm PHT.");
    } catch (err) {
      setNotice(err?.message || "Không xử lý được ảnh PHT.");
    } finally {
      setIsUploadingPht(false);
      e.target.value = "";
    }
  };



  const handleRotatePht = async () => {
    if (!phtImageData) return;
    setIsUploadingPht(true);
    try {
      const rotated = await rotateDataUrl90(phtImageData);
      setPhtImageData(rotated);
      setNotice("Đã xoay ảnh PHT 90°.");
    } catch (err) {
      setNotice(err?.message || "Không xoay được ảnh.");
    } finally {
      setIsUploadingPht(false);
    }
  };

    const submitPht = async () => {
    const summaryText =
      phtSummary.trim() ||
      (phtImageData
        ? isStation4
          ? "Đã gửi ảnh sản phẩm Trạm 4"
          : "Đã gửi ảnh sản phẩm PHT"
        : "Đã hoàn thành phiếu giấy");
    const payload = isStation4
      ? {
          s4Status: "Đã nộp",
          s4Summary: summaryText,
          s4ImageUrl: phtImageData || "",
          s4ImageName: phtImageName || "",
          s4UpdatedAt: Date.now(),
        }
      : {
          phtStatus: "Đã nộp",
          phtSummary: summaryText,
          phtImageUrl: phtImageData || "",
          phtImageName: phtImageName || "",
          phtUpdatedAt: Date.now(),
        };
    try {
      await update(ref(db, `rooms/${roomCode}/teams/${myTeamKey}`), payload);
      setNotice(
        isStation4
          ? "Đã gửi sản phẩm Trạm 4 lên màn hình giáo viên."
          : "Đã gửi sản phẩm PHT lên màn hình giáo viên."
      );

    } catch {
      if (phtImageData) {
        const smaller = await compressPhtImage(
          await (await fetch(phtImageData)).blob(),
          { maxWidth: 1200, maxHeight: 840, quality: 0.6 }
        );
        await update(ref(db, `rooms/${roomCode}/teams/${myTeamKey}`), {
          phtStatus: "Đã nộp",
          phtSummary: summaryText,
          phtImageUrl: smaller,
          phtImageName: phtImageName || "",
          phtUpdatedAt: Date.now(),
        });
        setPhtImageData(smaller);
        setNotice("Đã tự nén nhẹ ảnh để gửi thành công lên màn hình giáo viên.");
      }
    }
  };

  const submitIdeaS4 = () => {
    update(ref(db, `rooms/${roomCode}/teams/${myTeamKey}`), { ideaS4: ideaS4.trim() });
    setNotice("Đã gửi ý tưởng vận dụng Trạm 4.");
  };

  const sendPeerReview = () => {
    if (stationNum !== 2) {
      setNotice("Chấm điểm chéo chỉ áp dụng ở Trạm 2.");
      return;
    }
    if (targetTeamKey === myTeamKey) {
      setNotice("Không thể tự chấm điểm cho nhóm mình.");
      return;
    }
    const toName = TEAM_KEYS.find((t) => t.key === targetTeamKey)?.name || targetTeamKey;
    push(ref(db, `rooms/${roomCode}/peerReviews`), {
      station: 2,
      fromTeamKey: myTeamKey,
      fromTeamName: myTeamName,
      toTeamKey: targetTeamKey,
      toTeamName: toName,
      points: Number(points),
      reason: reason.trim() || "Phản biện tích cực",
      status: "pending",
      createdAt: Date.now(),
    });
    setReason("");
    setNotice(`Đã gửi đánh giá chéo cho ${toName} chờ giáo viên duyệt.`);
  };

  const answeredTotal = mcqQuestions.filter((q) => Boolean(draftAnswers[String(q._idx)])).length;
  const STATION_THEMES = {
    1: { background: "linear-gradient(135deg, #0f766e, #0e7490)", cardBg: "rgba(255, 255, 255, 0.96)" },
    2: { background: "linear-gradient(135deg, #b45309, #d97706)", cardBg: "rgba(255, 255, 255, 0.96)" },
    3: { background: "linear-gradient(135deg, #0369a1, #1d4ed8)", cardBg: "rgba(255, 255, 255, 0.96)" },
    4: { background: "linear-gradient(135deg, #4f46e5, #6d28d9)", cardBg: "rgba(255, 255, 255, 0.96)" },
  };
  const stationTheme = STATION_THEMES[stationNum] || STATION_THEMES[1];

  const outerBackground = lessonBgUrl
    ? `linear-gradient(rgba(15, 23, 42, ${bgOverlay}), rgba(15, 23, 42, ${bgOverlay})), url("${lessonBgUrl}") center / cover fixed no-repeat`
    : stationTheme.background;

  if (!isTeamAuthenticated) {
    return (
      <div
        style={{
          minHeight: "100vh",
          padding: "24px 16px",
          fontFamily: "system-ui, sans-serif",
          background: outerBackground,
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
        }}
      >
        <form
          onSubmit={handleTeamLogin}
          style={{
            width: "100%",
            maxWidth: 420,
            margin: "0 auto",
            padding: 20,
            borderRadius: 16,
            background: stationTheme.cardBg,
            boxShadow: "0 14px 36px rgba(15, 23, 42, 0.22)",
            boxSizing: "border-box",
          }}
        >
          <h2 style={{ margin: 0 }}>Đăng nhập Nhóm – Phòng {roomCode}</h2>
          <p style={{ margin: "6px 0 14px", color: "#475569", fontSize: 14 }}>
            Chọn đúng nhóm của tổ và nhập mật khẩu do giáo viên cung cấp.
          </p>

          <label style={{ display: "block", fontSize: 13, marginBottom: 4, fontWeight: 600 }}>
            Chọn nhóm:
          </label>
          <select
            value={loginTeamKey}
            onChange={(e) => {
              setLoginTeamKey(e.target.value);
              setLoginError("");
            }}
            style={{ width: "100%", padding: 10, marginBottom: 12, boxSizing: "border-box" }}
          >
            {TEAM_KEYS.map((t) => (
              <option key={t.key} value={t.key}>
                {t.name}
              </option>
            ))}
          </select>

          <label style={{ display: "block", fontSize: 13, marginBottom: 4, fontWeight: 600 }}>
            Mật khẩu nhóm:
          </label>
          <input
            type="password"
            value={loginPassword}
            onChange={(e) => {
              setLoginPassword(e.target.value);
              setLoginError("");
            }}
            placeholder="Nhập mật khẩu nhóm..."
            required
            style={{ width: "100%", padding: 10, boxSizing: "border-box" }}
          />

          {loginError && (
            <p style={{ margin: "8px 0 0", color: "#dc2626", fontSize: 13, fontWeight: 600 }}>
              {loginError}
            </p>
          )}

          <button
            type="submit"
            style={{
              marginTop: 14,
              padding: "12px 14px",
              width: "100%",
              fontSize: 15,
              fontWeight: 700,
              background: "#0f766e",
              color: "#ffffff",
              border: "none",
              borderRadius: 8,
              cursor: "pointer",
            }}
          >
            Vào Cổng Nhóm
          </button>
        </form>
      </div>
    );
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        padding: "24px 16px",
        fontFamily: "system-ui, sans-serif",
        background: outerBackground,
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          maxWidth: 560,
          margin: "0 auto",
          padding: 18,
          borderRadius: 16,
          background: stationTheme.cardBg,
          boxShadow: "0 14px 36px rgba(15, 23, 42, 0.22)",
          boxSizing: "border-box",
        }}
      >
        <h2 style={{ margin: 0 }}>Cổng Nhóm – Phòng {roomCode}</h2>
                <p style={{ margin: "4px 0 12px", color: "#475569" }}>
          {room?.customLessonTitle?.trim() ||
            (lesson ? `${lesson.gradeLabel} – ${lesson.title}` : "Công nghệ")}{" "}
          · {getStationLabel(stationNum)} · {mcqQuestions.length} câu trắc nghiệm
        </p>


        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "10px 14px",
            borderRadius: 10,
            marginBottom: 14,
            background: activeTimer?.running ? "#ecfdf5" : "#f1f5f9",
            border: `1px solid ${activeTimer?.running ? "#10b981" : "#cbd5e1"}`,
          }}
        >
          <div>
            <div style={{ fontSize: 12, color: "#475569" }}>Thời gian làm bài {getStationLabel(stationNum)}</div>
            <div
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: activeTimer?.running ? "#047857" : "#334155",
              }}
            >
              {activeTimer?.running ? "Đang chạy (đồng bộ GV)" : "Đang tạm dừng / hết giờ"}
            </div>
          </div>
          <div
            style={{
              fontSize: 28,
              fontWeight: 800,
              fontVariantNumeric: "tabular-nums",
              color: remainingSec <= 10 && activeTimer?.running ? "#dc2626" : "#0f766e",
            }}
          >
            {formatMMSS(remainingSec)}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            padding: "10px 12px",
            borderRadius: 10,
            background: "#f1f5f9",
            border: "1px solid #cbd5e1",
            marginBottom: 14,
            fontSize: 14,
          }}
        >
          <div>
            Đang đăng nhập: <strong>{myTeamName}</strong>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            style={{
              padding: "6px 10px",
              fontSize: 13,
              fontWeight: 600,
              background: "#ffffff",
              color: "#b91c1c",
              border: "1px solid #fca5a5",
              borderRadius: 8,
              cursor: "pointer",
            }}
          >
            Đăng xuất
          </button>
        </div>

<div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
  {indexedQuestions.map((q, orderIdx) => {
    const t = String(q?.type || "").toLowerCase();
    const text = q?.prompt ?? q?.question ?? q?.text ?? "";
    const isMcq = t === "mcq";
    const isTitle = t === "title";
    const key = String(q._idx);

    return (
      <div
        key={q._idx}
        style={{
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          padding: 12,
          background: isTitle ? "#f1f5f9" : "#ffffff",
        }}
      >
        {/* Nhãn số thứ tự đồng bộ với cổng GV */}
        <div
          style={{
            fontSize: 12,
            fontWeight: 700,
            color: "#64748b",
            marginBottom: 6,
            textTransform: "uppercase",
          }}
        >
          {isTitle
            ? `Mục ${orderIdx + 1}/${indexedQuestions.length} · Tiêu đề`
            : isMcq
            ? `Câu ${orderIdx + 1}/${indexedQuestions.length} · Trắc nghiệm`
            : `Câu ${orderIdx + 1}/${indexedQuestions.length} · Tự luận`}
        </div>

        {/* Nội dung đề / tiêu đề */}
        <div
          style={{
            fontWeight: 700,
            whiteSpace: "pre-line",
            lineHeight: 1.5,
            marginBottom: isTitle && !q.imageUrl ? 0 : 8,
            textAlign: "left",
          }}
        >
          {text}
        </div>

        {/* Ảnh minh họa (nếu có) */}
        {q.imageUrl && (
          <div style={{ margin: "0 0 8px" }}>
            <img
              src={q.imageUrl}
              alt="Ảnh câu hỏi"
              style={{
                maxWidth: "100%",
                maxHeight: 260,
                objectFit: "contain",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                display: "block",
              }}
            />
          </div>
        )}

        {/* Phần chọn đáp án cho câu Trắc nghiệm */}
        {isMcq && (() => {
  const rawOpts = q?.options ?? q?.choices ?? q?.answers ?? null;
  if (!rawOpts) return null;

  const entries = Array.isArray(rawOpts)
    ? rawOpts.map((item, i) => [
        ["A", "B", "C", "D"][i] || String(i + 1),
        typeof item === "object" && item !== null
          ? item.text ?? item.label ?? item.value ?? ""
          : String(item),
      ])
    : Object.entries(rawOpts);

  if (!entries.length) return null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 4,
        margin: "4px 0 8px",
        textAlign: "left",
        fontSize: 14,
        lineHeight: 1.45,
        color: "#0f172a",
      }}
    >
      {entries.map(([label, val]) => (
        <div key={label}>
          <strong>{label}.</strong> {String(val).replace(/^[A-D]\.\s*/i, "")}

        </div>
      ))}
    </div>
  );
})()}

        {isMcq && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 8,
              marginTop: 6,
            }}
          >
            {["A", "B", "C", "D"].map((opt) => {
              const selected = draftAnswers[key] === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() =>
                    setDraftAnswers((prev) => ({
                      ...prev,
                      [key]: opt,
                    }))
                  }
                  style={{
                    padding: "10px 8px",
                    borderRadius: 8,
                    border: selected ? "2px solid #0f766e" : "1px solid #cbd5e1",
                    background: selected ? "#0f766e" : "#ffffff",
                    color: selected ? "#ffffff" : "#0f172a",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Chọn {opt}
                </button>
              );
            })}
          </div>
        )}

        {/* Ô nhập cho câu Tự luận */}
        {!isMcq && !isTitle && (
          <textarea
            rows={4}
            value={essayAnswers[key] || ""}
            onChange={(e) =>
              setEssayAnswers((prev) => ({
                ...prev,
                [key]: e.target.value,
              }))
            }
            placeholder="Nhập phần trình bày / giải thích của nhóm..."
            style={{
              width: "100%",
              padding: 10,
              borderRadius: 8,
              border: "1px solid #94a3b8",
              fontSize: 14,
              resize: "vertical",
              boxSizing: "border-box",
            }}
          />
        )}
      </div>
    );
  })}
</div>



            <button
              onClick={submitMcqQuiz}
              style={{
                marginTop: 12,
                padding: "12px 14px",
                width: "100%",
                fontSize: 15,
                fontWeight: 700,
                background: "#0369a1",
                color: "#ffffff",
                border: "none",
                borderRadius: 8,
                cursor: "pointer",
              }}
            >
              {submittedSnapshot ? "Gửi lại đáp án (cập nhật thời gian)" : "Nộp bài & Gửi đáp án"}
            </button>

            {submittedSnapshot && (
              <div
                style={{
                  marginTop: 10,
                  padding: 8,
                  borderRadius: 8,
                  background: "#ecfdf5",
                  color: "#065f46",
                  fontSize: 13,
                }}
              >
                Đã nộp{" "}
                <strong>
                {submittedSnapshot.answeredCount}/{submittedSnapshot.totalQuestions ?? submittedSnapshot.totalMcq}
                </strong>{" "}
                câu · Thời gian hoàn thành:{" "}
                <strong>{formatDuration(submittedSnapshot.durationSec)}</strong>
              </div>
            )}
          </div>
        ) : (
          <div
            style={{
              border: "1px solid #cbd5e1",
              borderRadius: 10,
              padding: 12,
              marginBottom: 14,
              background: "#f8fafc",
            }}
          >
            <div style={{ whiteSpace: "pre-line", lineHeight: 1.5 }}>
  <strong>Nhiệm vụ {getStationLabel(stationNum)}:</strong> {questions[0]?.prompt}
</div>
            {questions[0]?.imageUrl && (
              <div style={{ marginTop: 8 }}>
                <img
                  src={questions[0].imageUrl}
                  alt={`Ảnh nhiệm vụ Trạm ${stationNum}`}
                  style={{
                    maxWidth: "100%",
                    maxHeight: 260,
                    objectFit: "contain",
                    borderRadius: 8,
                    border: "1px solid #cbd5e1",
                    display: "block",
                  }}
                />
              </div>
            )}
          </div>

        {mediaList.length > 0 && (
          <div style={{ marginBottom: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            {mediaList.map((m) => (
              <div
                key={m.id}
                style={{ border: "1px solid #cbd5e1", borderRadius: 10, padding: 10, background: "#fff" }}
              >
                <div style={{ fontWeight: 600, marginBottom: 6 }}>Video: {m.title}</div>
                {m.kind === "youtube" && m.embedUrl ? (
                  <iframe
                    src={m.embedUrl}
                    title={m.title}
                    style={{ width: "100%", height: 220, border: 0, borderRadius: 6 }}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                ) : (
                  <video src={m.url} controls style={{ width: "100%", maxHeight: 220, borderRadius: 6 }} />
                )}
              </div>
            ))}
          </div>
        )}

       {(stationNum === 2 || stationNum === 4) && (

          <div
            style={{
              border: "1px solid #cbd5e1",
              borderRadius: 10,
              padding: 12,
              marginBottom: 14,
              background: "#ffffff",
            }}
          >
            <strong>Nộp sản phẩm Phiếu học tập A4 ngang ({getStationLabel(stationNum)}):</strong>

            <textarea
              rows={2}
              value={phtSummary}
              onChange={(e) => setPhtSummary(e.target.value)}
              placeholder="Tóm tắt ngắn gọn kết quả nhóm..."
              style={{ width: "100%", padding: 8, marginTop: 8, boxSizing: "border-box" }}
            />

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
              <label
                style={{
                  flex: 1,
                  minWidth: 150,
                  textAlign: "center",
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "#0f766e",
                  color: "#ffffff",
                  fontWeight: 600,
                  cursor: "pointer",
                  fontSize: 13,
                }}
              >
                Chụp ảnh trực tiếp
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhtFileChange}
                  style={{ display: "none" }}
                />
              </label>

              <label
                style={{
                  flex: 1,
                  minWidth: 150,
                  textAlign: "center",
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "#e2e8f0",
                  color: "#0f172a",
                  fontWeight: 600,
                  cursor: "pointer",
                  fontSize: 13,
                }}
              >
                Tải ảnh A4 từ máy
                <input
                  type="file"
                  accept="image/*"
                  onChange={handlePhtFileChange}
                  style={{ display: "none" }}
                />
              </label>
            </div>

            {isUploadingPht && (
              <div style={{ fontSize: 12, color: "#0369a1", marginTop: 6 }}>Đang xử lý ảnh...</div>
            )}

            {phtImageData && (
              <div style={{ marginTop: 10 }}>
                <img
                  src={phtImageData}
                  alt="Xem trước sản phẩm PHT"
                  style={{
                    width: "100%",
                    maxHeight: 260,
                    objectFit: "contain",
                    borderRadius: 8,
                    border: "1px solid #cbd5e1",
                  }}
                />
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    marginTop: 6,
                    flexWrap: "wrap",
                  }}
                >
                  <span style={{ fontSize: 12, color: "#475569" }}>{phtImageName}</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button type="button" onClick={handleRotatePht} style={{ fontSize: 12 }}>
                      Xoay 90°
                    </button>
                                            <button
              type="button"
              onClick={() => {
                setActiveClearedManually(true);
                setPhtImageData("");
                setPhtImageName("");
                setNotice(
                  "Đã xóa ảnh trên khung xem trước của nhóm (ảnh đã nộp trên máy GV vẫn giữ nguyên)."
                );
              }}
              style={{ color: "#b91c1c", fontSize: 12 }}
            >
              Xóa ảnh
            </button>


                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={submitPht}
              style={{
                marginTop: 10,
                padding: "10px 14px",
                width: "100%",
                fontWeight: 700,
                background: "#0369a1",
                color: "#ffffff",
                border: "none",
                borderRadius: 8,
                cursor: "pointer",
              }}
            >
              Gửi trạng thái & sản phẩm PHT
            </button>
          </div>
        )}

        {stationNum === 4 && (
          <div
            style={{
              border: "1px solid #cbd5e1",
              borderRadius: 10,
              padding: 12,
              marginBottom: 14,
            }}
          >
            <strong>Gửi đề xuất vận dụng (Trạm 4):</strong>
            <textarea
              rows={3}
              value={ideaS4}
              onChange={(e) => setIdeaS4(e.target.value)}
              placeholder="Nhập ý tưởng/biện pháp của nhóm..."
              style={{ width: "100%", padding: 8, marginTop: 8, boxSizing: "border-box" }}
            />
            <button onClick={submitIdeaS4} style={{ marginTop: 8, padding: "10px 14px", width: "100%" }}>
              Gửi ý tưởng
            </button>
          </div>
        )}

        {stationNum === 2 && (
          <div style={{ border: "1px solid #cbd5e1", borderRadius: 10, padding: 12 }}>
            <strong>Chấm điểm chéo nhóm bạn (chờ GV duyệt):</strong>
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <select
                value={targetTeamKey}
                onChange={(e) => setTargetTeamKey(e.target.value)}
                style={{ flex: 1, padding: 8 }}
              >
                {TEAM_KEYS.filter((t) => t.key !== myTeamKey).map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.name}
                  </option>
                ))}
              </select>
              <select value={points} onChange={(e) => setPoints(e.target.value)} style={{ padding: 8 }}>
                <option value={1}>+1 điểm</option>
                <option value={2}>+2 điểm</option>
              </select>
            </div>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="1 lý do ngắn (VD: Trình bày rõ, đúng SGK)"
              style={{ width: "100%", padding: 8, marginTop: 8, boxSizing: "border-box" }}
            />
            <button onClick={sendPeerReview} style={{ marginTop: 8, padding: "10px 14px", width: "100%" }}>
              Gửi đánh giá chéo
            </button>
          </div>
        )}

        {notice && <p style={{ marginTop: 12, color: "#0f766e", fontWeight: 600 }}>{notice}</p>}
      </div>
        );

}
