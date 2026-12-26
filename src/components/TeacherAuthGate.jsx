import { useEffect, useState } from "react";
import { ref, onValue, set } from "firebase/database";
import { db } from "../firebase";

const STORAGE_KEY = "gv_auth_session_v1";

async function hashPassword(password, salt) {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function createSalt() {
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function clearTeacherSession() {
  localStorage.removeItem(STORAGE_KEY);
}

export default function TeacherAuthGate({ children, onAuthReady }) {
  const [authRecord, setAuthRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);

  const [username, setUsername] = useState("giaovien");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const credRef = ref(db, "teacherAuth/credentials");
    const unsub = onValue(
      credRef,
      async (snap) => {
        if (snap.exists()) {
          const val = snap.val();
          setAuthRecord(val);
          const saved = localStorage.getItem(STORAGE_KEY);
          if (saved) {
            try {
              const parsed = JSON.parse(saved);
              const ok =
                parsed?.username === val.username &&
                parsed?.hash === val.passwordHash &&
                Number(parsed?.expiresAt || 0) > Date.now();
              setAuthenticated(ok);
            } catch {
              setAuthenticated(false);
            }
          }
          setLoading(false);
        } else {
          // Khởi tạo tài khoản mặc định lần đầu: giaovien / 123456
          const salt = createSalt();
          const passwordHash = await hashPassword("123456", salt);
          const initial = {
            username: "giaovien",
            salt,
            passwordHash,
            updatedAt: Date.now(),
          };
          await set(credRef, initial).catch(() => {});
          setAuthRecord(initial);
          setLoading(false);
        }
      },
      (err) => {
        setError(`Không đọc được tài khoản GV: ${err.message}`);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (typeof onAuthReady === "function") {
      onAuthReady({
        authenticated,
        username: authRecord?.username || "giaovien",
        logout: () => {
          clearTeacherSession();
          setAuthenticated(false);
          setPassword("");
        },
        changePassword: async (currentPass, newPass) => {
          if (!authRecord) return { ok: false, message: "Chưa tải được dữ liệu tài khoản." };
          if (!newPass || newPass.trim().length < 6) {
            return { ok: false, message: "Mật khẩu mới cần ít nhất 6 ký tự." };
          }
          const currentHash = await hashPassword(currentPass, authRecord.salt);
          if (currentHash !== authRecord.passwordHash) {
            return { ok: false, message: "Mật khẩu hiện tại không đúng." };
          }
          const nextSalt = createSalt();
          const nextHash = await hashPassword(newPass.trim(), nextSalt);
          const nextRecord = {
            username: authRecord.username,
            salt: nextSalt,
            passwordHash: nextHash,
            updatedAt: Date.now(),
          };
          await set(ref(db, "teacherAuth/credentials"), nextRecord);
          localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
              username: nextRecord.username,
              hash: nextRecord.passwordHash,
              expiresAt: Date.now() + 1000 * 60 * 60 * 12,
            })
          );
          return { ok: true, message: "Đã đổi mật khẩu giáo viên thành công." };
        },
      });
    }
  }, [authenticated, authRecord, onAuthReady]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError("");
    if (!authRecord) return;
    setSubmitting(true);
    try {
      const cleanUser = username.trim().toLowerCase();
      const inputHash = await hashPassword(password, authRecord.salt);
      if (cleanUser !== (authRecord.username || "").toLowerCase() || inputHash !== authRecord.passwordHash) {
        setError("Sai tên đăng nhập hoặc mật khẩu.");
        return;
      }
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          username: authRecord.username,
          hash: authRecord.passwordHash,
          expiresAt: Date.now() + 1000 * 60 * 60 * 12,
        })
      );
      setAuthenticated(true);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#f8fafc" }}>
        Đang kiểm tra phiên đăng nhập giáo viên...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background: "#f1f5f9",
          padding: 16,
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <form
          onSubmit={handleLogin}
          style={{
            width: "100%",
            maxWidth: 380,
            background: "#ffffff",
            padding: 24,
            borderRadius: 14,
            border: "1px solid #cbd5e1",
            boxShadow: "0 12px 30px rgba(15, 23, 42, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 20 }}>Đăng nhập Cổng Giáo viên</h2>
          <p style={{ margin: 0, fontSize: 13, color: "#475569" }}>
            Mặc định lần đầu: <strong>giaovien</strong> / <strong>123456</strong> (nên đổi ngay sau khi vào).
          </p>

          <label style={{ fontSize: 13, fontWeight: 600 }}>
            Tên đăng nhập
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              style={{ width: "100%", marginTop: 4, padding: "9px 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
            />
          </label>

          <label style={{ fontSize: 13, fontWeight: 600 }}>
            Mật khẩu
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              style={{ width: "100%", marginTop: 4, padding: "9px 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
            />
          </label>

          {error && (
            <div style={{ padding: "8px 10px", borderRadius: 8, background: "#fee2e2", color: "#991b1b", fontSize: 13 }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            style={{
              marginTop: 4,
              padding: "10px 14px",
              borderRadius: 8,
              border: "none",
              background: "#0f766e",
              color: "#ffffff",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {submitting ? "Đang kiểm tra..." : "Đăng nhập"}
          </button>
        </form>
      </div>
    );
  }

  return children;
}
