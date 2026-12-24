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

  // Điều hướng trắc nghiệm độc lập cho từng nhóm
  const [localQIdx, setLocalQIdx] = useState(0);
  const [draftAnswers, setDraftAnswers] = useState({}); // { [qIndex]: "A" }
  const [startedAtMs, setStartedAtMs] = useState(null);
  const [submittedSnapshot, setSubmittedSnapshot] = useState(null);

  const [phtSummary, setPhtSummary] = useState("");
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

  const safeMcqPos = Math.min(Math.max(0, localQIdx), Math.max(0, mcqQuestions.length - 1));
  const currentMcq = mcqQuestions[safeMcqPos] || null;

  // Khi đổi phòng / trạm / nhóm: đồng bộ lại trạng thái bài nộp nếu nhóm đã nộp cho trạm này
  useEffect(() => {
    const sub = room?.teams?.[myTeamKey]?.submissions?.[stationKey];
    if (sub && sub.gradeKey === gradeKey) {
      setSubmittedSnapshot(sub);
      if (sub.answers && typeof sub.answers === "object") {
        setDraftAnswers(sub.answers);
      }
    } else {
      setSubmittedSnapshot(null);
      setDraftAnswers({});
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

  // Khi nhóm đăng nhập xong, nếu targetTeamKey đang trùng nhóm mình thì đổi sang nhóm khác
  useEffect(() => {
    if (targetTeamKey === myTeamKey) {
      const fallback = TEAM_KEYS.find((t) => t.key !== myTeamKey)?.key || "t2";
      setTargetTeamKey(fallback);
    }
  }, [myTeamKey, targetTeamKey]);

  // Ghi nhận thời điểm bắt đầu làm bài khi đồng hồ chạy hoặc HS chọn đáp án đầu tiên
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
    if (!mcqQuestions.length) return;
    const now = Date.now();
    const startRef = startedAtMs || Number(activeTimer?.updatedAt) || now;
    const durationSec = Math.max(1, Math.round((now - startRef) / 1000));

    let correctCount = 0;
    const answersMap = {};
    mcqQuestions.forEach((q) => {
      const chosen = draftAnswers[String(q._idx)] || "";
      answersMap[String(q._idx)] = chosen;
      if (q.answer && chosen && chosen.toUpperCase() === String(q.answer).toUpperCase()) {
        correctCount += 1;
      }
    });

    const answeredCount = mcqQuestions.filter((q) => Boolean(draftAnswers[String(q._idx)])).length;

    const payload = {
      gradeKey,
      station: stationNum,
      answers: answersMap,
      answeredCount,
      totalMcq: mcqQuestions.length,
      correctCount,
      startedAt: startRef,
      submittedAt: now,
      durationSec,
      timerRemainingAtSubmit: remainingSec,
    };

    const legacyPatch =
      stationNum === 1
        ? { answerS1: answersMap[String(mcqQuestions[0]._idx)] || "" }
        : stationNum === 3
        ? { answerS3: answersMap[String(mcqQuestions[0]._idx)] || "" }
        : {};

    await update(ref(db, `rooms/${roomCode}/teams/${myTeamKey}`), {
      ...legacyPatch,
      [`submissions/${stationKey}`]: payload,
    });

    setSubmittedSnapshot(payload);
    setNotice(
      `Đã gửi ${answeredCount}/${mcqQuestions.length} câu · Thời gian: ${formatDuration(durationSec)}.`
    );
  };

  const submitPht = () => {
    update(ref(db, `rooms/${roomCode}/teams/${myTeamKey}`), {
      phtStatus: "Đã nộp",
      phtSummary: phtSummary.trim() || "Đã hoàn thành phiếu giấy",
    });
    setNotice("Đã gửi trạng thái PHT cho giáo viên.");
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
    1: {
      background: "linear-gradient(135deg, #0f766e, #0e7490)",
      cardBg: "rgba(255, 255, 255, 0.96)",
    },
    2: {
      background: "linear-gradient(135deg, #b45309, #d97706)",
      cardBg: "rgba(255, 255, 255, 0.96)",
    },
    3: {
      background: "linear-gradient(135deg, #0369a1, #1d4ed8)",
      cardBg: "rgba(255, 255, 255, 0.96)",
    },
    4: {
      background: "linear-gradient(135deg, #4f46e5, #6d28d9)",
      cardBg: "rgba(255, 255, 255, 0.96)",
    },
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
          {lesson?.gradeLabel || "Công nghệ"} · Trạm {stationNum} · {mcqQuestions.length} câu trắc nghiệm
        </p>

        {/* Đồng hồ đồng bộ trực tiếp theo trạm của giáo viên */}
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
            <div style={{ fontSize: 12, color: "#475569" }}>Thời gian làm bài Trạm {stationNum}</div>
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

        {/* Nhóm đã khóa theo phiên đăng nhập + nút Đăng xuất */}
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

        {/* Khối trắc nghiệm: tự chuyển Câu trước / Câu sau + Nộp bài tính thời gian */}
        {mcqQuestions.length > 0 && currentMcq ? (
          <div
            style={{
              border: "1px solid #cbd5e1",
              borderRadius: 10,
              padding: 12,
              marginBottom: 14,
              background: "#f8fafc",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                marginBottom: 8,
              }}
            >
              <button
                onClick={() => setLocalQIdx((i) => Math.max(0, i - 1))}
                disabled={safeMcqPos === 0}
                style={{ padding: "6px 10px" }}
              >
                ← Câu trước
              </button>
              <strong style={{ fontSize: 13 }}>
                Câu {safeMcqPos + 1}/{mcqQuestions.length} (Đã chọn {answeredTotal}/
                {mcqQuestions.length})
              </strong>
              <button
                onClick={() => setLocalQIdx((i) => Math.min(mcqQuestions.length - 1, i + 1))}
                disabled={safeMcqPos >= mcqQuestions.length - 1}
                style={{ padding: "6px 10px" }}
              >
                Câu sau →
              </button>
            </div>

            <div style={{ marginBottom: 8 }}>
              <strong>Đề bài:</strong> {currentMcq.prompt}
            </div>
            {currentMcq?.imageUrl && (
              <div style={{ margin: "8px 0 10px" }}>
                <img
                  src={currentMcq.imageUrl}
                  alt={`Ảnh câu hỏi ${safeMcqPos + 1}`}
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

            {Array.isArray(currentMcq.options) && currentMcq.options.length > 0 && (
              <ul style={{ paddingLeft: 20, margin: "0 0 10px" }}>
                {currentMcq.options.map((o, i) => (
                  <li key={i}>{o}</li>
                ))}
              </ul>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {["A", "B", "C", "D"].map((opt) => {
                const selected = draftAnswers[String(currentMcq._idx)] === opt;
                return (
                  <button
                    key={opt}
                    onClick={() => pickOptionForCurrentMcq(opt)}
                    style={{
                      padding: 13,
                      fontSize: 16,
                      fontWeight: 700,
                      background: selected ? "#0f766e" : "#ffffff",
                      color: selected ? "#ffffff" : "#0f172a",
                      border: "1px solid #0f766e",
                      borderRadius: 8,
                      cursor: "pointer",
                    }}
                  >
                    Chọn {opt}
                  </button>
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
                  {submittedSnapshot.answeredCount}/{submittedSnapshot.totalMcq}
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
            <strong>Nhiệm vụ Trạm {stationNum}:</strong> {questions[0]?.prompt}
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
        )}

        {/* Video học liệu đã gắn ở trạm */}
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

        {stationNum === 2 && (
          <div
            style={{
              border: "1px solid #cbd5e1",
              borderRadius: 10,
              padding: 12,
              marginBottom: 14,
            }}
          >
            <strong>Nộp tóm tắt Phiếu học tập (Trạm 2):</strong>
            <textarea
              rows={3}
              value={phtSummary}
              onChange={(e) => setPhtSummary(e.target.value)}
              placeholder="Tóm tắt ngắn gọn kết quả nhóm..."
              style={{ width: "100%", padding: 8, marginTop: 8, boxSizing: "border-box" }}
            />
            <button onClick={submitPht} style={{ marginTop: 8, padding: "10px 14px", width: "100%" }}>
              Gửi trạng thái PHT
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
    </div>
  );
}
