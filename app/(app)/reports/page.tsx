import { db } from "@/lib/db";
import { requireUser, isManagerOrAdmin } from "@/lib/auth";
import { TASK_STATUSES, fmtHours } from "@/lib/ui";
import SearchSelect from "@/components/SearchSelect";
import Link from "next/link";
import { compareEstimates, overBudget, type Band } from "@/lib/estimates";

export const dynamic = "force-dynamic";

const DAY_OPTIONS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
];

export default async function ReportsPage(
  props: {
    searchParams: Promise<{ company?: string; department?: string; assignee?: string; days?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const teamWide = isManagerOrAdmin(user.role);

  const days = [7, 30, 90, 365].includes(Number(searchParams.days)) ? Number(searchParams.days) : 30;
  const since = new Date();
  since.setDate(since.getDate() - days);

  // Only managers/admins can slice by company, department or person; everyone
  // else sees just their own work.
  const companyId = teamWide && searchParams.company ? Number(searchParams.company) : null;
  const departmentId = teamWide && searchParams.department ? Number(searchParams.department) : null;
  const assigneeId = teamWide && searchParams.assignee ? Number(searchParams.assignee) : null;
  const filtersActive = !!(companyId || departmentId || assigneeId);

  const [allUsers, companies, departments, tasks, timeEntries, projects] = await Promise.all([
    db.user.findMany({
      where: { active: true },
      include: { company: true, department: true },
      orderBy: { name: "asc" },
    }),
    db.company.findMany({ orderBy: { code: "asc" } }),
    db.department.findMany({ include: { company: true }, orderBy: { name: "asc" } }),
    db.task.findMany({ where: { deletedAt: null }, include: { project: true } }),
    db.timeEntry.findMany({ where: { date: { gte: since } } }),
    db.project.findMany({
      include: { company: true, _count: { select: { tasks: true } } },
      orderBy: { name: "asc" },
    }),
  ]);

  // The set of people this report is scoped to.
  const scopedUsers = (teamWide ? allUsers : allUsers.filter((u) => u.id === user.id)).filter((u) => {
    if (companyId && u.companyId !== companyId) return false;
    if (departmentId && u.departmentId !== departmentId) return false;
    if (assigneeId && u.id !== assigneeId) return false;
    return true;
  });
  const scopedUserIds = new Set(scopedUsers.map((u) => u.id));

  // When a person/company/department filter is on (or for a non-manager), the
  // task & time figures cover only tasks assigned to the scoped people.
  const restrictTasks = !teamWide || filtersActive;
  const scopedTasks = restrictTasks
    ? tasks.filter((t) => t.assigneeId != null && scopedUserIds.has(t.assigneeId))
    : tasks;
  const scopedEntries = restrictTasks
    ? timeEntries.filter((e) => scopedUserIds.has(e.userId))
    : timeEntries;
  const scopedProjects = companyId ? projects.filter((p) => p.companyId === companyId) : projects;

  const statusCounts = TASK_STATUSES.map((s) => ({
    ...s,
    count: scopedTasks.filter((t) => t.status === s.value).length,
  }));
  const totalTasks = scopedTasks.length;
  const overdue = scopedTasks.filter(
    (t) => t.dueDate && t.status !== "DONE" && new Date(t.dueDate) < new Date()
  ).length;

  const perUser = scopedUsers.map((u) => {
    const uTasks = scopedTasks.filter((t) => t.assigneeId === u.id);
    const uHours = scopedEntries.filter((e) => e.userId === u.id).reduce((s, e) => s + e.hours, 0);
    return {
      user: u,
      open: uTasks.filter((t) => t.status !== "DONE").length,
      done: uTasks.filter((t) => t.status === "DONE").length,
      overdue: uTasks.filter(
        (t) => t.dueDate && t.status !== "DONE" && new Date(t.dueDate) < new Date()
      ).length,
      hours: uHours,
    };
  });

  const perProject = scopedProjects.map((p) => {
    const pTasks = scopedTasks.filter((t) => t.projectId === p.id);
    const done = pTasks.filter((t) => t.status === "DONE").length;
    return {
      project: p,
      total: pTasks.length,
      done,
      pct: pTasks.length ? Math.round((done / pTasks.length) * 100) : 0,
      hours: scopedEntries.filter((e) => e.projectId === p.id).reduce((s, e) => s + e.hours, 0),
    };
  });

  // --- Analytics -------------------------------------------------------------
  const doneScoped = scopedTasks.filter((t) => t.status === "DONE" && t.completedAt);
  const doneInWindow = doneScoped.filter((t) => new Date(t.completedAt!) >= since);
  const withDue = doneInWindow.filter((t) => t.dueDate);
  const onTimeCount = withDue.filter((t) => new Date(t.completedAt!) <= new Date(t.dueDate!)).length;
  const onTimePct = withDue.length ? Math.round((onTimeCount / withDue.length) * 100) : null;
  const avgCycleDays = doneInWindow.length
    ? doneInWindow.reduce((s, t) => s + (new Date(t.completedAt!).getTime() - new Date(t.createdAt).getTime()), 0) /
        doneInWindow.length /
        86400000
    : null;

  // Throughput — tasks completed per week over the last 8 weeks.
  const nowD = new Date();
  const curWeekStart = new Date(nowD);
  curWeekStart.setDate(nowD.getDate() - nowD.getDay());
  curWeekStart.setHours(0, 0, 0, 0);
  const throughput = Array.from({ length: 8 }, (_, i) => {
    const ws = new Date(curWeekStart.getTime() - (7 - i) * 7 * 86400000);
    const we = new Date(ws.getTime() + 7 * 86400000);
    const count = doneScoped.filter((t) => {
      const c = new Date(t.completedAt!);
      return c >= ws && c < we;
    }).length;
    return { ws, count, isThis: i === 7 };
  });
  const tpPeak = Math.max(...throughput.map((w) => w.count), 1);
  const completedThisWeek = throughput[7].count;

  // --- Estimates vs actual --------------------------------------------------
  // Completed-in-window tasks are compared with what was really logged on them
  // (all time, not just the window); open tasks flag anything already over.
  const openWithEstimate = scopedTasks.filter((t) => t.status !== "DONE" && (t.estimateHours ?? 0) > 0);
  const doneWithEstimate = doneInWindow.filter((t) => (t.estimateHours ?? 0) > 0);
  const estimateTaskIds = [...doneWithEstimate, ...openWithEstimate].map((t) => t.id);
  const loggedByTask = new Map(
    (estimateTaskIds.length
      ? await db.timeEntry.groupBy({ by: ["taskId"], where: { taskId: { in: estimateTaskIds } }, _sum: { hours: true } })
      : []
    ).map((g) => [g.taskId as number, g._sum.hours ?? 0])
  );
  const est = compareEstimates(doneWithEstimate, loggedByTask);
  const overNow = overBudget(openWithEstimate, loggedByTask);
  const userName = new Map(allUsers.map((u) => [u.id, u.name]));
  const BAND_STYLE: Record<Band, { label: string; cls: string; bar: string }> = {
    under: { label: "Faster than estimate", cls: "bg-brand-50 text-brand-700 dark:bg-brand-950/50 dark:text-brand-300", bar: "bg-brand-400" },
    on: { label: "On target", cls: "bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300", bar: "bg-green-500" },
    over: { label: "Took longer", cls: "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300", bar: "bg-amber-500" },
  };
  const estCompared = est.compared.length;

  const maxStatus = Math.max(...statusCounts.map((s) => s.count), 1);
  const STATUS_BAR: Record<string, string> = {
    TODO: "bg-slate-400",
    IN_PROGRESS: "bg-blue-500",
    REVIEW: "bg-amber-500",
    DONE: "bg-green-500",
  };

  // Time trend — hours logged per day over the last 14 days, within the scope.
  const trend = Array.from({ length: 14 }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - (13 - i));
    day.setHours(0, 0, 0, 0);
    const next = new Date(day.getTime() + 86400000);
    const hours = scopedEntries
      .filter((e) => new Date(e.date) >= day && new Date(e.date) < next)
      .reduce((s, e) => s + e.hours, 0);
    return { day, hours, isToday: i === 13 };
  });
  const trendPeak = Math.max(...trend.map((d) => d.hours), 1 / 6);

  const daysLabel = DAY_OPTIONS.find((d) => d.value === String(days))?.label ?? `Last ${days} days`;
  const exportDays = days;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Reports</h1>
          <p className="text-sm text-slate-500">
            Task and time overview{filtersActive ? " (filtered)" : teamWide ? " across the whole team" : " for your work"} · time: {daysLabel.toLowerCase()}.
          </p>
        </div>
        {teamWide && (
          <div className="flex gap-2">
            <a href="/api/export/tasks" className="btn-secondary !py-1.5 text-xs">
              ⇩ Export tasks (CSV)
            </a>
            <a href={`/api/export/timesheet?days=${exportDays}`} className="btn-secondary !py-1.5 text-xs">
              ⇩ Export timesheet (CSV)
            </a>
          </div>
        )}
      </div>

      {teamWide && (
        <form className="card flex flex-wrap items-end gap-3 p-4" method="GET">
          <div>
            <label className="label">Employee</label>
            <SearchSelect
              name="assignee"
              defaultValue={searchParams.assignee ?? ""}
              className="w-48"
              placeholder="Everyone"
              searchPlaceholder="Search people…"
              options={[{ value: "", label: "Everyone" }, ...allUsers.map((u) => ({ value: String(u.id), label: u.name }))]}
            />
          </div>
          <div>
            <label className="label">Company</label>
            <SearchSelect
              name="company"
              defaultValue={searchParams.company ?? ""}
              className="w-48"
              placeholder="All companies"
              options={[{ value: "", label: "All companies" }, ...companies.map((c) => ({ value: String(c.id), label: `${c.code} — ${c.name}` }))]}
            />
          </div>
          <div>
            <label className="label">Department</label>
            <SearchSelect
              name="department"
              defaultValue={searchParams.department ?? ""}
              className="w-48"
              placeholder="All departments"
              searchPlaceholder="Search departments…"
              options={[{ value: "", label: "All departments" }, ...departments.map((d) => ({ value: String(d.id), label: `${d.name} (${d.company.code})` }))]}
            />
          </div>
          <div>
            <label className="label">Time window</label>
            <SearchSelect
              name="days"
              defaultValue={String(days)}
              className="w-40"
              options={DAY_OPTIONS.map((d) => ({ value: d.value, label: d.label }))}
            />
          </div>
          <button type="submit" className="btn-primary">
            Apply
          </button>
          {(filtersActive || days !== 30) && (
            <a href="/reports" className="btn-secondary" title="Reset filters">
              Clear
            </a>
          )}
        </form>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <div className="card p-4">
          <div className="text-2xl font-bold">{totalTasks}</div>
          <div className="text-xs text-slate-500">Total tasks</div>
        </div>
        {statusCounts.map((s) => (
          <div key={s.value} className="card p-4">
            <div className="text-2xl font-bold">{s.count}</div>
            <div className="text-xs text-slate-500">{s.label}</div>
          </div>
        ))}
        <div className="card p-4">
          <div className="text-2xl font-bold text-red-600">{overdue}</div>
          <div className="text-xs text-slate-500">Overdue</div>
        </div>
      </div>

      {/* Insights */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="card grid grid-cols-3 gap-3 p-5 lg:col-span-1">
          <div>
            <div className="text-2xl font-bold text-green-600">{onTimePct === null ? "—" : `${onTimePct}%`}</div>
            <div className="mt-0.5 text-xs text-slate-500">On-time completion</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-brand-600">{avgCycleDays === null ? "—" : `${avgCycleDays.toFixed(1)}d`}</div>
            <div className="mt-0.5 text-xs text-slate-500">Avg cycle time</div>
          </div>
          <div>
            <div className="text-2xl font-bold">{completedThisWeek}</div>
            <div className="mt-0.5 text-xs text-slate-500">Done this week</div>
          </div>
          <p className="col-span-3 border-t border-slate-100 pt-3 text-[11px] text-slate-400">
            On-time = completed on/before due date · cycle time = created → completed · window: {daysLabel.toLowerCase()}.
          </p>
        </div>

        <div className="card p-5 lg:col-span-2">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="font-semibold">Throughput</h2>
            <span className="text-xs text-slate-400">Tasks completed per week · last 8 weeks</span>
          </div>
          <div className="flex h-32 items-end gap-2">
            {throughput.map((w, i) => {
              const pct = w.count > 0 ? Math.max(6, Math.round((w.count / tpPeak) * 100)) : 0;
              return (
                <div key={i} className="flex flex-1 flex-col items-center gap-1" title={`${w.count} completed`}>
                  <span className="text-[10px] font-medium text-slate-500">{w.count || ""}</span>
                  <div className="flex h-20 w-full items-end rounded bg-slate-100">
                    <div
                      className={`w-full rounded ${w.isThis ? "bg-green-500" : "bg-green-300"}`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span className={`text-[9px] ${w.isThis ? "font-semibold text-green-600" : "text-slate-400"}`}>
                    {w.ws.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="mb-4 font-semibold">Tasks by status</h2>
          <div className="space-y-3">
            {statusCounts.map((s) => (
              <div key={s.value} className="flex items-center gap-3">
                <span className="w-24 shrink-0 text-xs text-slate-500">{s.label}</span>
                <div className="h-4 flex-1 overflow-hidden rounded bg-slate-100">
                  <div
                    className={`h-full rounded ${STATUS_BAR[s.value] ?? "bg-slate-400"}`}
                    style={{ width: `${Math.round((s.count / maxStatus) * 100)}%` }}
                  />
                </div>
                <span className="w-8 shrink-0 text-right text-sm font-medium">{s.count}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card p-5">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="font-semibold">Time logged</h2>
            <span className="text-xs text-slate-400">Last 14 days{filtersActive ? " · filtered" : teamWide ? " · team" : ""}</span>
          </div>
          <div className="flex h-32 items-end gap-1.5">
            {trend.map((d, i) => {
              const pct = d.hours > 0 ? Math.max(6, Math.round((d.hours / trendPeak) * 100)) : 0;
              return (
                <div key={i} className="flex flex-1 flex-col items-center gap-1" title={fmtHours(d.hours)}>
                  <div className="flex h-24 w-full items-end rounded bg-slate-100">
                    <div
                      className={`w-full rounded ${d.isToday ? "bg-brand-500" : "bg-brand-300"}`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span className={`text-[9px] ${d.isToday ? "font-semibold text-brand-600" : "text-slate-400"}`}>
                    {d.day.getDate()}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Estimates vs actual */}
      <div className="card p-5">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">Estimates vs actual</h2>
          <span className="text-xs text-slate-400">
            Tasks completed in the window that had an estimate · {daysLabel.toLowerCase()}
          </span>
        </div>
        {estCompared === 0 ? (
          <p className="text-sm text-slate-500">
            No completed tasks with both an estimate and logged time in this window
            {est.untracked > 0 ? ` (${est.untracked} had an estimate but no time logged)` : ""}. Add estimates to tasks and use the
            timer to see how accurate plans are.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <div className="text-2xl font-bold">{estCompared}</div>
                <div className="text-xs text-slate-500">Tasks compared</div>
              </div>
              <div>
                <div className="text-2xl font-bold">{fmtHours(est.totalEstimate)}</div>
                <div className="text-xs text-slate-500">Estimated</div>
              </div>
              <div>
                <div className="text-2xl font-bold">{fmtHours(est.totalActual)}</div>
                <div className="text-xs text-slate-500">Actually logged</div>
              </div>
              <div>
                <div className={`text-2xl font-bold ${est.ratio && est.ratio > 1.25 ? "text-amber-600" : "text-green-600"}`}>
                  {est.ratio === null ? "—" : `${Math.round(est.ratio * 100)}%`}
                </div>
                <div className="text-xs text-slate-500">of estimate used</div>
              </div>
            </div>

            <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700" aria-hidden>
              {(["under", "on", "over"] as Band[]).map((b) =>
                est.counts[b] ? (
                  <div key={b} className={BAND_STYLE[b].bar} style={{ width: `${(est.counts[b] / estCompared) * 100}%` }} />
                ) : null
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
              {(["under", "on", "over"] as Band[]).map((b) => (
                <span key={b} className="flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${BAND_STYLE[b].bar}`} />
                  {BAND_STYLE[b].label}: <b className="text-slate-700 dark:text-slate-200">{est.counts[b]}</b>
                </span>
              ))}
              {est.untracked > 0 && <span>· {est.untracked} with no time logged</span>}
            </div>

            {teamWide && est.byPerson.length > 0 && (
              <div className="mt-5 overflow-x-auto">
                <table className="w-full min-w-[520px]">
                  <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50">
                    <tr>
                      <th className="th">Person</th>
                      <th className="th">Tasks</th>
                      <th className="th">Estimated</th>
                      <th className="th">Actual</th>
                      <th className="th">Accuracy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                    {est.byPerson.map((p) => (
                      <tr key={p.assigneeId}>
                        <td className="td font-medium">{userName.get(p.assigneeId) ?? "—"}</td>
                        <td className="td">{p.tasks}</td>
                        <td className="td">{fmtHours(p.estimate)}</td>
                        <td className="td">{fmtHours(p.actual)}</td>
                        <td className="td">
                          <span className={`badge ${BAND_STYLE[p.band].cls}`}>
                            {Math.round(p.ratio * 100)}% · {BAND_STYLE[p.band].label}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {overNow.length > 0 && (
          <div className="mt-6 border-t border-slate-100 pt-4 dark:border-slate-700">
            <h3 className="mb-3 text-sm font-semibold">⚠️ Open tasks already over their estimate</h3>
            <ul className="space-y-2.5">
              {overNow.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-3">
                  <Link href={`/tasks/${t.id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:text-brand-700">
                    {t.title}
                    {t.assigneeId ? <span className="ml-2 text-xs font-normal text-slate-400">{userName.get(t.assigneeId)}</span> : null}
                  </Link>
                  <div
                    className="flex h-1.5 w-32 overflow-hidden rounded-full bg-red-500"
                    title="Grey = estimate, red = time over the estimate"
                  >
                    <div className="h-full bg-slate-400" style={{ width: `${Math.round(100 / t.ratio)}%` }} />
                  </div>
                  <span className="w-40 text-right text-xs text-slate-500">
                    {fmtHours(t.actual)} of {fmtHours(t.estimate)} ·{" "}
                    <b className="text-red-600">+{Math.round((t.ratio - 1) * 100)}%</b>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="card overflow-x-auto">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="font-semibold">{teamWide ? "By employee" : "Your summary"}</h2>
        </div>
        <table className="w-full min-w-[640px]">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Employee</th>
              <th className="th">Company</th>
              <th className="th">Department</th>
              <th className="th">Open</th>
              <th className="th">Done</th>
              <th className="th">Overdue</th>
              <th className="th">Hours ({days}d)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {perUser.length === 0 && (
              <tr>
                <td colSpan={7} className="td py-8 text-center text-slate-400">
                  No people match these filters.
                </td>
              </tr>
            )}
            {perUser.map((r) => (
              <tr key={r.user.id} className="hover:bg-slate-50">
                <td className="td font-medium">{r.user.name}</td>
                <td className="td text-slate-600">{r.user.company.code}</td>
                <td className="td text-slate-600">{r.user.department?.name ?? "—"}</td>
                <td className="td">{r.open}</td>
                <td className="td text-green-700">{r.done}</td>
                <td className={`td ${r.overdue ? "font-semibold text-red-600" : ""}`}>{r.overdue}</td>
                <td className="td">{fmtHours(r.hours)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card overflow-x-auto">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="font-semibold">By project</h2>
        </div>
        <table className="w-full min-w-[640px]">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Project</th>
              <th className="th">Company</th>
              <th className="th">Tasks</th>
              <th className="th">Done</th>
              <th className="th">Progress</th>
              <th className="th">Hours ({days}d)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {perProject.length === 0 && (
              <tr>
                <td colSpan={6} className="td py-8 text-center text-slate-400">
                  No projects match these filters.
                </td>
              </tr>
            )}
            {perProject.map((r) => (
              <tr key={r.project.id} className="hover:bg-slate-50">
                <td className="td font-medium">{r.project.name}</td>
                <td className="td text-slate-600">{r.project.company.code}</td>
                <td className="td">{r.total}</td>
                <td className="td text-green-700">{r.done}</td>
                <td className="td">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: `${r.pct}%` }} />
                    </div>
                    <span className="text-xs text-slate-500">{r.pct}%</span>
                  </div>
                </td>
                <td className="td">{fmtHours(r.hours)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
