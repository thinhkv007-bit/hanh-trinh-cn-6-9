import { useState } from "react";
import TeacherDashboard from "./components/TeacherDashboard";
import MemberDashboard from "./components/MemberDashboard";

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const initialRoom = (params.get("room") || "CN-101").toUpperCase();
  const initialRole = params.get("role") === "member" ? "member" : "teacher";

  const [roomCode, setRoomCode] = useState(initialRoom);
  const [role, setRole] = useState(initialRole);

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
        <button onClick={() => setRole("teacher")}>Cổng Giáo viên</button>
        <button onClick={() => setRole("member")}>Cổng Nhóm (HS)</button>
        <input
          value={roomCode}
          onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
          style={{ width: 95, padding: 4 }}
        />
      </div>

      {role === "teacher" ? (
        <TeacherDashboard roomCode={roomCode} setRoomCode={setRoomCode} />
      ) : (
        <MemberDashboard roomCode={roomCode} />
      )}
    </div>
  );
}
