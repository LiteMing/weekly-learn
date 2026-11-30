import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Compass,
  LogOut,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import type { User } from "../shared/types";
import { ladderTitles, type Equipment } from "../shared/shop";
import { useLearningPath } from "./LearningPath";
import { AnswerSyncStatus } from "./AnswerSync";
import Wallet from "./Wallet";
export function Brand({ teacher = false }: { teacher?: boolean }) {
  return (
    <Link className="brand" to={teacher ? "/teacher" : "/"}>
      <span className="brand-mark">
        <Compass size={22} />
      </span>
      <span>
        每周自检
        <span className="brand-en">
          {teacher ? "信息后台" : "周计划与自检"}
        </span>
      </span>
    </Link>
  );
}
export function Header({
  user,
  logout,
  teacher = false,
  learningBackTo = "/",
  enterDemo,
  switching = false,
  onEquip,
}: {
  user: User | null;
  logout: () => void;
  teacher?: boolean;
  learningBackTo?: string;
  enterDemo?: () => void;
  switching?: boolean;
  onEquip: (equipment: Equipment) => void;
}) {
  const { pathname, search } = useLocation();
  const titleId =
    user?.role === "student" &&
    !teacher &&
    user.equipped?.title &&
    user.equipped.title in ladderTitles
      ? user.equipped.title
      : null;
  return (
    <header className="site-header">
      <div className="header-inner">
        <Brand teacher={teacher} />
        <div
          className={`header-user ${user?.id === "111111" ? "has-whiteboard-entry" : ""}`}
        >
          {user ? (
            <>
              {user.role === "student" && !teacher && <AnswerSyncStatus />}
              {user.wallet && !teacher && (
                <Wallet
                  key={user.id}
                  account={user.id!}
                  initial={user.wallet}
                  onEquip={onEquip}
                />
              )}
              {titleId && (
                <span
                  className={`ladder-title-badge header-title-badge is-${titleId}`}
                  title={`当前佩戴头衔：${ladderTitles[titleId].name}`}
                >
                  {ladderTitles[titleId].name}
                </span>
              )}
              <span className="avatar">
                {user.role === "teacher" ? (
                  <BookOpen size={18} />
                ) : user.is_demo ? (
                  "演示账号"
                ) : (
                  user.id
                )}
              </span>
              {user.role === "student" &&
                user.id === "111111" &&
                user.is_demo && (
                  <Link
                    className="header-context-link whiteboard-entry"
                    to="/whiteboard"
                  >
                    <Users size={16} /> 多人刷题
                  </Link>
                )}
              {user.role === "student" ? (
                <Link
                  className="user-alias header-context-link"
                  to={teacher ? learningBackTo : "/teacher"}
                >
                  {teacher
                    ? user.id === "111111"
                      ? "返回演示"
                      : "返回学习"
                    : "信息后台"}
                </Link>
              ) : (
                <button
                  className="text-button header-context-link"
                  disabled={switching}
                  onClick={enterDemo}
                >
                  返回演示
                </button>
              )}
              <button
                className="icon-button"
                aria-label="退出登录"
                onClick={logout}
              >
                <LogOut size={18} />
              </button>
            </>
          ) : null}
        </div>
      </div>
      {user && pathname === "/teacher/details" && (
        <nav className="app-nav" aria-label="主导航">
          <Link to={{ pathname: "/teacher", search }}>
            <ArrowLeft size={16} /> 返回学情概览
          </Link>
        </nav>
      )}
    </header>
  );
}
export function Footer({ teacher = false }: { teacher?: boolean }) {
  if (!teacher) return null;
  return (
    <footer className="site-footer">
      <span>
        <BookOpen size={14} /> 信息后台 · 学习情况
      </span>
    </footer>
  );
}
export function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div className="error-box" role="alert">
      {children}
    </div>
  );
}
export function LearningBack() {
  const { data } = useLearningPath();
  const reviewOpen = data?.review_unlocked;
  return (
    <Link to={reviewOpen ? "/progress" : "/"} className="secondary-back">
      <ArrowLeft size={16} /> {reviewOpen ? "返回学习回顾" : "返回本周学习"}
    </Link>
  );
}
export function Loading() {
  return (
    <main className="loading-state" aria-live="polite">
      <span className="loading-dot" />
      正在准备学习内容…
    </main>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <BookOpen size={28} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
export function ArrowLink({
  to,
  children,
}: {
  to: string;
  children: ReactNode;
}) {
  return (
    <Link to={to} className="text-link">
      {children}
      <ArrowRight size={16} />
    </Link>
  );
}
export function Campus({ small = false }: { small?: boolean }) {
  return (
    <svg
      className={`campus ${small ? "campus-small" : ""}`}
      viewBox="0 0 440 260"
      fill="none"
      role="img"
      aria-label="有树木、操场和教学楼的校园插画"
    >
      <circle cx="348" cy="53" r="22" fill="#F2C677" />
      <path
        d="M30 220C90 187 157 222 217 206C284 186 353 190 423 219V247H30V220Z"
        fill="#53816A"
      />
      <path d="M71 104L161 72L251 105V215H71V104Z" fill="#D8E5CD" />
      <path
        d="M61 106L161 65L261 106"
        stroke="#F1D7AA"
        strokeWidth="9"
        strokeLinejoin="round"
      />
      <path d="M253 122H355V216H253V122Z" fill="#A8C6A8" />
      <path d="M248 121H361" stroke="#E7CCA3" strokeWidth="8" />
      <path
        d="M90 123H112V147H90V123ZM130 123H152V147H130V123ZM172 123H194V147H172V123ZM212 123H234V147H212V123ZM90 166H112V190H90V166ZM212 166H234V190H212V166Z"
        fill="#35634F"
      />
      <path
        d="M280 143H302V164H280V143ZM321 143H343V164H321V143ZM280 181H302V203H280V181ZM321 181H343V203H321V181Z"
        fill="#4F7860"
      />
      <path d="M140 214V176C140 149 183 149 183 176V214" fill="#35634F" />
      <path d="M161 158V216" stroke="#D8E5CD" strokeWidth="3" />
      <circle cx="161" cy="102" r="14" fill="#F7F0DA" />
      <path
        d="M161 93V102L167 106"
        stroke="#35634F"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M148 219L120 252H210L179 219" fill="#D8C49F" />
      <path d="M48 181V226M387 175V225" stroke="#D4B187" strokeWidth="8" />
      <circle cx="47" cy="158" r="32" fill="#719668" />
      <circle cx="31" cy="173" r="24" fill="#719668" />
      <circle cx="389" cy="147" r="33" fill="#8AAA77" />
      <circle cx="407" cy="166" r="25" fill="#8AAA77" />
      <path
        d="M272 52C280 45 284 45 292 52M310 75C317 69 321 69 328 75"
        stroke="#A5C3A7"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M18 231H423"
        stroke="#9DB58C"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
