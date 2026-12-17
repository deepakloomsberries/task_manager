import { visibleDocsWhere } from "@/lib/docAccess";
import Link from "next/link";
import { taskHref } from "@/lib/backLink";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { TASK_STATUSES, lookup, fmtDate } from "@/lib/ui";
import { parseChecklist } from "@/lib/checklist";

export const dynamic = "force-dynamic";

export default async function SearchPage(
  props: {
    searchParams: Promise<{ q?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const q = (searchParams.q ?? "").trim();

  if (!q) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-bold">Search</h1>
        <p className="mt-2 text-sm text-slate-500">
          Type in the search box above to find tasks, projects, documents, notes and people.
        </p>
      </div>
    );
  }

  // Allow searching tasks by their ID, e.g. "TM-14", "#14" or "14".
  const idMatch = q.match(/^(?:tm-?|#)?(\d+)$/i);

  const [tasks, projects, documents, notes, people] = await Promise.all([
    db.task.findMany({
      where: {
        deletedAt: null,
        OR: [
          { title: { contains: q, mode: "insensitive" as const } },
          { description: { contains: q, mode: "insensitive" as const } },
          ...(idMatch ? [{ id: Number(idMatch[1]) }] : []),
        ],
      },
      include: { assignee: true, project: true },
      take: 20,
      orderBy: { updatedAt: "desc" },
    }),
    db.project.findMany({
      where: { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { description: { contains: q, mode: "insensitive" as const } }] },
      include: { company: true },
      take: 10,
    }),
    db.attachment.findMany({
      // Only files this person can see in Documents (not other people's chats or notes).
      where: { AND: [visibleDocsWhere(user), { originalName: { contains: q, mode: "insensitive" as const } }] },
      include: { uploadedBy: true, clientContact: { select: { name: true } } },
      take: 10,
      orderBy: { createdAt: "desc" },
    }),
    db.note.findMany({
      where: {
        userId: user.id,
        deletedAt: null,
        OR: [{ title: { contains: q, mode: "insensitive" as const } }, { body: { contains: q, mode: "insensitive" as const } }],
      },
      take: 10,
    }),
    db.user.findMany({
      where: { active: true, OR: [{ name: { contains: q, mode: "insensitive" as const } }, { email: { contains: q, mode: "insensitive" as const } }] },
      include: { company: true, department: true },
      take: 10,
    }),
  ]);

  const total = tasks.length + projects.length + documents.length + notes.length + people.length;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Search results</h1>
        <p className="text-sm text-slate-500">
          {total} result{total === 1 ? "" : "s"} for &ldquo;{q}&rdquo;
        </p>
      </div>

      {tasks.length > 0 && (
        <div className="card">
          <h2 className="border-b border-slate-200 px-5 py-3 text-sm font-semibold">Tasks</h2>
          <div className="divide-y divide-slate-100">
            {tasks.map((t) => {
              const status = lookup(TASK_STATUSES, t.status);
              return (
                <Link key={t.id} href={taskHref(t.id, `/search?q=${encodeURIComponent(q)}`)} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">
                      <span className="mr-1.5 font-mono text-[10px] text-slate-400">TM-{t.id}</span>
                      {t.title}
                    </div>
                    <div className="text-xs text-slate-500">
                      {t.project?.name ?? "No project"} · {t.assignee?.name ?? "Unassigned"} · due {fmtDate(t.dueDate)}
                    </div>
                  </div>
                  <span className={`badge ${status.badge}`}>{status.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {projects.length > 0 && (
        <div className="card">
          <h2 className="border-b border-slate-200 px-5 py-3 text-sm font-semibold">Projects</h2>
          <div className="divide-y divide-slate-100">
            {projects.map((p) => (
              <Link key={p.id} href={`/projects/${p.id}`} className="block px-5 py-3 hover:bg-slate-50">
                <div className="text-sm font-medium">{p.name}</div>
                <div className="text-xs text-slate-500">{p.company.name}</div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {documents.length > 0 && (
        <div className="card">
          <h2 className="border-b border-slate-200 px-5 py-3 text-sm font-semibold">Documents</h2>
          <div className="divide-y divide-slate-100">
            {documents.map((d) => (
              <a key={d.id} href={`/api/files/${d.id}`} target="_blank" className="block px-5 py-3 hover:bg-slate-50">
                <div className="text-sm font-medium text-brand-700">{d.originalName}</div>
                <div className="text-xs text-slate-500">Uploaded by {d.uploadedBy?.name ?? `${d.clientContact?.name ?? "Client"} (client)`}</div>
              </a>
            ))}
          </div>
        </div>
      )}

      {notes.length > 0 && (
        <div className="card">
          <h2 className="border-b border-slate-200 px-5 py-3 text-sm font-semibold">Your notes</h2>
          <div className="divide-y divide-slate-100">
            {notes.map((n) => (
              <Link key={n.id} href="/notes" className="block px-5 py-3 hover:bg-slate-50">
                <div className="text-sm font-medium">{n.title}</div>
                <div className="truncate text-xs text-slate-500">
                  {n.type === "checklist"
                    ? parseChecklist(n.body)
                        .map((it) => `${it.done ? "✓" : "☐"} ${it.text}`)
                        .join("  ·  ")
                    : n.body}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {people.length > 0 && (
        <div className="card">
          <h2 className="border-b border-slate-200 px-5 py-3 text-sm font-semibold">People</h2>
          <div className="divide-y divide-slate-100">
            {people.map((u) => (
              <Link
                key={u.id}
                href={`/tasks?assignee=${u.id}`}
                className="block px-5 py-3 hover:bg-slate-50"
              >
                <div className="text-sm font-medium">{u.name}</div>
                <div className="text-xs text-slate-500">
                  {u.email} · {u.company.code}
                  {u.department ? ` · ${u.department.name}` : ""}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {total === 0 && (
        <div className="card py-16 text-center text-sm text-slate-400">
          Nothing found. Try a different search term.
        </div>
      )}
    </div>
  );
}
