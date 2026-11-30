import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import type { User } from "../shared/types";
import type { Equipment } from "../shared/shop";
import { api, message } from "./api";
import { ErrorBox, Footer, Header, Loading } from "./components";
import Login from "./Login";
import Student from "./Student";
import Exercise from "./Exercise";
import Writing from "./Writing";
import Teacher from "./Teacher";
import Ladder from "./Ladder";
import LearningCalendar from "./LearningCalendar";
import Review from "./Review";
import MemoryCards from "./MemoryCards";
import { whiteboardSlot } from "./whiteboard-context";
import { AnswerSyncProvider, AnswerSyncStatus } from "./AnswerSync";
import {
  LearningGate,
  LearningNavigation,
  LearningPathProvider,
} from "./LearningPath";

const Columns = lazy(() => import("./Columns"));
const ColumnLesson = lazy(() => import("./ColumnLesson"));
const ColumnPrint = lazy(() => import("./ColumnPrint"));
const TeacherDashboard = lazy(() => import("./TeacherDashboard"));
const Whiteboard = lazy(() => import("./Whiteboard"));
const SimilarPractice = lazy(() => import("./SimilarPractice"));
const loadColumnPage = (content: ReactNode) => (
  <Suspense fallback={<Loading />}>{content}</Suspense>
);

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const teacherPage =
    pathname === "/teacher" || pathname.startsWith("/teacher/");
  const boardPage = pathname === "/whiteboard";
  const embedded = whiteboardSlot !== null;
  const visibleUser = user;
  const equipped =
    !teacherPage && !boardPage && !embedded ? user?.equipped : undefined;
  const equipCosmetics = (id: string | null, next: Equipment) => {
    setUser((current) =>
      current?.id === id && current ? { ...current, equipped: next } : current,
    );
  };
  let learningBackTo = "/";
  try {
    const saved = sessionStorage.getItem(`wl-learning-return:${user?.id}`);
    if (
      saved?.startsWith("/") &&
      !saved.startsWith("//") &&
      !saved.startsWith("/teacher")
    )
      learningBackTo = saved;
  } catch {
    /* Navigation still works when session storage is unavailable. */
  }
  useEffect(() => {
    if (user?.role !== "student" || teacherPage) return;
    try {
      sessionStorage.setItem(
        `wl-learning-return:${user.id}`,
        pathname + search,
      );
    } catch {
      /* Use the learning home as a fallback. */
    }
  }, [user?.id, user?.role, teacherPage, pathname, search]);
  useEffect(() => {
    if (embedded)
      parent.postMessage(
        {
          type: "whiteboard:navigate",
          slot: whiteboardSlot,
          path: pathname + search,
        },
        location.origin,
      );
  }, [embedded, pathname, search]);
  const refresh = async () => {
    try {
      setUser(await api<User>("/auth/me"));
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void refresh();
    const expired = () => setUser(null);
    window.addEventListener("session-expired", expired);
    return () => window.removeEventListener("session-expired", expired);
  }, []);
  const logout = async () => {
    await api("/auth/logout", { method: "POST" });
    setUser(null);
    navigate("/");
  };
  const enterDemo = async () => {
    if (switching) return;
    setSwitching(true);
    setSwitchError("");
    try {
      await api("/auth/demo", { method: "POST" });
      await refresh();
      navigate("/");
    } catch (e) {
      setSwitchError(message(e));
    } finally {
      setSwitching(false);
    }
  };
  return (
    <AnswerSyncProvider account={user?.role === "student" ? user.id : null}>
      <LearningPathProvider
        studentId={
          user?.role === "student" && !teacherPage && !boardPage && !embedded
            ? user.id
            : null
        }
      >
        <div
          className={`app-root ${boardPage ? "whiteboard-shell" : teacherPage ? "teacher-shell" : "learner-shell"} ${visibleUser?.role === "student" && !teacherPage && !boardPage && !embedded ? "has-student-navigation" : ""}`}
          data-theme={equipped?.theme ?? undefined}
          data-answer-effect={equipped?.effect ?? undefined}
        >
          {!boardPage && !embedded && (
            <Header
              user={visibleUser}
              teacher={teacherPage}
              learningBackTo={learningBackTo}
              enterDemo={() => void enterDemo()}
              switching={switching}
              logout={() => void logout()}
              onEquip={(next) => equipCosmetics(visibleUser?.id ?? null, next)}
            />
          )}
          {embedded && user?.role === "student" && (
            <div className="answer-sync-embedded">
              <AnswerSyncStatus />
            </div>
          )}
          {switchError && <ErrorBox>{switchError}</ErrorBox>}
          {loading ? (
            <Loading />
          ) : pathname === "/teacher/login" ? (
            <Navigate to={user ? "/teacher" : "/"} replace />
          ) : !user ? (
            <Login onLogin={refresh} />
          ) : (
            <Routes>
              <Route
                path="/whiteboard"
                element={
                  user.role === "student" &&
                  user.id === "111111" &&
                  user.is_demo &&
                  !embedded ? (
                    loadColumnPage(<Whiteboard />)
                  ) : (
                    <Navigate to="/" replace />
                  )
                }
              />
              <Route
                path="/columns"
                element={
                  user.role === "student" ? (
                    loadColumnPage(<Columns />)
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/columns/:columnId"
                element={
                  user.role === "student" ? (
                    loadColumnPage(<Columns />)
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/columns/:columnId/lessons/:lessonId"
                element={
                  user.role === "student" ? (
                    loadColumnPage(<ColumnLesson accountId={user.id || ""} />)
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/columns/:columnId/lessons/:lessonId/print"
                element={
                  user.role === "student" ? (
                    loadColumnPage(<ColumnPrint />)
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/teacher/columns"
                element={loadColumnPage(<TeacherDashboard view="study" />)}
              />
              <Route
                path="/ladder"
                element={
                  user.role === "student" ? (
                    embedded ? (
                      <Ladder accountId={user.id || ""} />
                    ) : (
                      <LearningGate step="ladder">
                        <Ladder accountId={user.id || ""} />
                      </LearningGate>
                    )
                  ) : (
                    <Navigate to="/teacher/ladder" replace />
                  )
                }
              />
              <Route
                path="/teacher/ladder"
                element={loadColumnPage(<TeacherDashboard view="ladder" />)}
              />
              <Route
                path="/"
                element={
                  user.role === "teacher" ? (
                    <Navigate to="/teacher" replace />
                  ) : (
                    <Exercise weeklyEntry />
                  )
                }
              />
              <Route
                path="/memory"
                element={
                  user.role === "student" ? (
                    <MemoryCards />
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/calendar"
                element={
                  user.role === "student" ? (
                    <LearningCalendar />
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/review"
                element={
                  user.role === "student" ? (
                    embedded ? (
                      <Review />
                    ) : (
                      <LearningGate step="review">
                        <Review />
                      </LearningGate>
                    )
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/progress"
                element={
                  user.role === "student" ? (
                    embedded ? (
                      <Student />
                    ) : (
                      <LearningGate step="review">
                        <Student />
                      </LearningGate>
                    )
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/learn/:stage"
                element={
                  user.role === "student" ? (
                    <Exercise />
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/practice/similar"
                element={
                  user.role === "student" ? (
                    loadColumnPage(<SimilarPractice />)
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/writing"
                element={
                  user.role === "student" ? (
                    <Writing />
                  ) : (
                    <Navigate to="/teacher" replace />
                  )
                }
              />
              <Route
                path="/teacher"
                element={loadColumnPage(
                  <TeacherDashboard
                    view="overview"
                    canReadArchivedReport={user.role === "teacher"}
                  />,
                )}
              />
              <Route path="/teacher/details" element={<Teacher />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          )}
          {!embedded && <Footer teacher={teacherPage} />}
          {visibleUser?.role === "student" &&
            !teacherPage &&
            !boardPage &&
            !embedded && <LearningNavigation />}
        </div>
      </LearningPathProvider>
    </AnswerSyncProvider>
  );
}
