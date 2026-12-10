import { useState } from "react";
import Head from "next/head";
import Link from "next/link";
import BackLink from "../components/BackLink";
import {
  AnnouncementsCard,
  announcementsFor,
  useAnnouncements,
} from "../components/Announcements";
import { byOrder } from "../utils/announcements";
import useGetStarted from "../utils/useGetStarted";

// Every announcement on the sheet: the student's own first (as on the
// homepage), then the rest, by kind.
const KINDS = ["All", "Exam", "College", "Career"];

export default function AnnouncementsPage() {
  const list = useAnnouncements();
  const { answers } = useGetStarted();
  const [kind, setKind] = useState("All");

  const mine = answers?.stream ? announcementsFor(list, answers) : [];
  const mineIds = new Set(mine.map((n) => n.id));
  const rest = (list || [])
    .filter((n) => !mineIds.has(n.id))
    .filter(
      (n) => kind === "All" || n.feature.toLowerCase() === kind.toLowerCase()
    )
    .sort(byOrder());
  const kinds = KINDS.filter(
    (k) =>
      k === "All" ||
      (list || []).some((n) => n.feature.toLowerCase() === k.toLowerCase())
  );

  return (
    <>
      <Head>
        <title>Announcements - Futures</title>
        <meta
          name="description"
          content="Entrance exam dates, application deadlines and new courses, with links to the official notices."
        />
      </Head>
      <div className="min-h-screen bg-[#fdf8f6] px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-[900px]">
          <BackLink />
          <h1 className="mt-6 text-3xl font-black text-[#2f2320]">
            Announcements
          </h1>
          <p className="mt-2 text-[15px] text-[#7a635d]">
            Exam dates, deadlines and new courses. Always confirm on the
            official notice before you act.
          </p>

          {list === null ? (
            <p className="py-10 text-center text-sm text-[#6d5550]">Loading…</p>
          ) : (
            <div className="mt-6 flex flex-col gap-8">
              {mine.length ? (
                <AnnouncementsCard title="For you" items={mine} />
              ) : null}
              <section>
                {mine.length ? (
                  <h2 className="mb-3 text-lg font-black text-[#7a635d]">
                    Everything else
                  </h2>
                ) : null}
                {kinds.length > 2 ? (
                  <div className="mb-3 flex flex-wrap gap-2">
                    {kinds.map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setKind(k)}
                        className={`min-h-[36px] rounded-full border px-4 text-sm font-bold transition ${
                          kind === k
                            ? "border-[#B52326] bg-[#B52326] text-white"
                            : "border-[#e0cfc9] bg-white text-[#2f2320] hover:border-[#B52326]"
                        }`}
                      >
                        {k === "All" ? "All" : `${k}s`}
                      </button>
                    ))}
                  </div>
                ) : null}
                {rest.length ? (
                  <AnnouncementsCard title="Announcements" items={rest} />
                ) : (
                  <p className="rounded-2xl border border-[#eaded8] bg-white p-6 text-center text-sm text-[#6d5550]">
                    {mine.length
                      ? "Nothing else right now."
                      : "No announcements right now."}
                  </p>
                )}
              </section>
              {answers?.stream ? null : (
                <p className="text-center text-sm text-[#7a635d]">
                  <Link
                    href="/get-started"
                    className="font-bold text-[#B52326] underline"
                  >
                    Get started
                  </Link>{" "}
                  to see the announcements for your exams first.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
