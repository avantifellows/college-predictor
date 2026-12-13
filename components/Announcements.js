import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ExternalLink, Megaphone } from "lucide-react";
import { EXAM_KEYS, examsOf } from "../utils/onboarding";
import {
  byOrder,
  forStudent,
  isNew,
  shortDate,
  todayIST,
} from "../utils/announcements";

// Exam dates, deadlines and new courses from the team's announcements
// sheet (utils/announcements.js). The homepage shows a student the few that
// concern them, under their plan; /announcements lists every one.

let loaded = null; // one fetch per page load, shared by every box
export function useAnnouncements() {
  const [list, setList] = useState(null);
  useEffect(() => {
    let live = true;
    loaded =
      loaded ||
      fetch("/api/announcements")
        .then((r) => (r.ok ? r.json() : { announcements: [] }))
        .then((d) => d.announcements || [])
        .catch(() => {
          loaded = null;
          return [];
        });
    loaded.then((l) => live && setList(l));
    return () => {
      live = false;
    };
  }, []);
  return list;
}

/** The announcements that concern this student (Get started answers). */
export const announcementsFor = (list, answers) =>
  forStudent(list || [], {
    stream: answers?.stream,
    state: answers?.state,
    exams: examsOf(answers),
    asked: EXAM_KEYS,
  });

export function AnnouncementRow({ n, today, showDate }) {
  const fresh = isNew(n, today);
  return (
    <li className="flex flex-col gap-2 border-t border-[#f1e6e2] px-4 py-3.5 first:border-t-0 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
      {showDate ? (
        <span className="shrink-0 font-mono text-xs font-bold text-[#7a635d] sm:w-14">
          {shortDate(n.posted)}
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-bold leading-snug text-[#2f2320]">
          {n.topic}
          {fresh ? (
            <span className="rounded-[5px] bg-[#B52326] px-1.5 py-0.5 text-[10px] font-black tracking-[0.08em] text-white">
              NEW
            </span>
          ) : null}
        </p>
        <p className="mt-0.5 text-sm leading-snug text-[#5c4a45]">
          {n.body ? (
            <span className="font-bold text-[#7a635d]">{n.body}: </span>
          ) : null}
          {n.text}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 text-sm font-extrabold">
        {n.exam ? (
          <Link
            href={`/exams/${n.exam.id}`}
            className="inline-flex items-center gap-1 text-[#B52326] hover:underline"
          >
            Exam details <ArrowRight size={14} />
          </Link>
        ) : null}
        {n.college ? (
          <Link
            href={n.college.href}
            className="inline-flex items-center gap-1 text-[#B52326] hover:underline"
          >
            College details <ArrowRight size={14} />
          </Link>
        ) : null}
        {n.link ? (
          <a
            href={n.link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[#B52326] hover:underline"
          >
            Official notice <ExternalLink size={13} />
          </a>
        ) : null}
      </div>
    </li>
  );
}

export function AnnouncementsCard({ title, items, footer }) {
  const today = todayIST();
  const showDate = items.some((n) => n.posted);
  return (
    <div className="overflow-hidden rounded-[18px] border border-[#eaded8] bg-white shadow-[0_10px_28px_rgba(47,35,32,.06)]">
      {title ? (
        <div className="flex items-center gap-2.5 bg-[#2f2320] px-4 py-3.5 text-white sm:px-5">
          <Megaphone size={20} strokeWidth={2} aria-hidden />
          <h2 className="text-[19px] font-black tracking-[.01em] text-white">
            {title}
          </h2>
        </div>
      ) : null}
      <ul>
        {items.map((n) => (
          <AnnouncementRow key={n.id} n={n} today={today} showDate={showDate} />
        ))}
      </ul>
      {footer}
    </div>
  );
}

const HOME_MAX = 4;

/** For a visitor without a plan: what's open to students anywhere. */
export const generalAnnouncements = (list) =>
  (list || [])
    .filter((n) => (n.exam ? n.exam.open : n.feature.toLowerCase() !== "exam"))
    .sort(byOrder());

/** The homepage box: a student's own most important few (`personal`, they
 * have a plan), else the ones open to everyone; nothing when there are none. */
export default function AnnouncementsBox({ answers, personal }) {
  const list = useAnnouncements();
  const mine = personal
    ? announcementsFor(list, answers)
    : generalAnnouncements(list);
  if (!mine.length) return null;
  return (
    <section>
      <AnnouncementsCard
        title="Announcements"
        items={mine.slice(0, HOME_MAX)}
        footer={
          <Link
            href="/announcements"
            className="flex items-center justify-end gap-1 border-t border-[#f1e6e2] px-5 py-3 text-sm font-extrabold text-[#B52326] hover:underline"
          >
            See all announcements <ArrowRight size={15} />
          </Link>
        }
      />
    </section>
  );
}
