import { useEffect, useState } from "react";
import TeacherDashboard from "./components/TeacherDashboard";
import MemberDashboard from "./components/MemberDashboard";

const TEACHER_PIN = "1234"; // Đổi mã PIN riêng của cô tại đây
const UNLOCK_KEY = "gv_pin_unlocked_v1";

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const initialRoom = (params.get("room") || "CN-101").toUpperCase();
  const isStudentLink = params.get("role") === "member";
  const initiallyUnlocked = sessionStorage.getItem(UNLOCK_KEY) === "1";

  const [roomCode, setRoomCode] = useState(initialRoom);
  const [teacherUnlocked, setTeacherUnlocked] = useState(initiallyUnlocked);
  const [role, setRole] = useState(
    isStudentLink ? "member" : initiallyUnlocked ? "teacher" : "member"
  );

  useEffect(() => {
    if (role === "teacher" && !teacherUnlocked) {
      setRole("member");
    }
  }, [role, teacherUnlocked]);

  function handleOpenTeacher() {
    if (isStudentLink) return;

    if (teacherUnlocked) {
      setRole("teacher");
      return;
    }

    const input = window.prompt("Nhập mã PIN Cổng Giáo viên:");
    if (input === null) return;

    if (input.trim() === TEACHER_PIN) {
      sessionStorage.setItem(UNLOCK_KEY, "1");
      setTeacherUnlocked(true);
      setRole("teacher");
    } else {
      window.alert("Sai mã PIN.");
    }
  }

  function handleLockTeacher() {
    sessionStorage.removeItem(UNLOCK_KEY);
    setTeacherUnlocked(false);
    setRole("member");
  }

  return (
    <div>
      <div
        style={{
          background: "#0f172a",
          color: "#fff",
          padding: "8px 16px",
          display: "flex",
          gap: 10,
          alignItems: "center",
        }}
      >
        {isStudentLink ? (
          <span>Phòng: {roomCode} — Cổng Nhóm (HS)</span>
        ) : (
          <>
            <button type="button" onClick={handleOpenTeacher}>
              Cổng Giáo viên
            </button>
            <button type="button" onClick={() => setRole("member")}>
              Cổng Nhóm (HS)
            </button>
            <input
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              style={{ width: 95, padding: 4 }}
            />
            {teacherUnlocked && (
              <button type="button" onClick={handleLockTeacher}>
                Khóa GV
              </button>
            )}
          </>
        )}
      </div>

      {role === "teacher" && teacherUnlocked ? (
        <TeacherDashboard roomCode={roomCode} setRoomCode={setRoomCode} />
      ) : (
        <MemberDashboard roomCode={roomCode} />
      )}
    </div>
  );
}
