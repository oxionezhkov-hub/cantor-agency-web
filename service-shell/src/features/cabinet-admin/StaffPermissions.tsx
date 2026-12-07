import { useEffect, useRef, useState, type FormEvent } from "react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { Copy, Plus, Search, UserRound } from "lucide-react";
import { cabinetRequest } from "./client";

type Scope = "none" | "assigned" | "all";
type Staff = {
  id: string;
  name: string;
  trackerAssigneeId: string | null;
  admin: boolean;
  cabinetScope: Scope;
  revokedAt: number | null;
};
type Assignee = { id: string; name: string };
type StaffDirectory = { staff: Staff[]; assignees: Assignee[] };
type Issue = { link: Staff; token?: string };
type Editor = Pick<Staff, "name" | "trackerAssigneeId" | "admin" | "cabinetScope">;
const endpoint = "/api/admin/staff";
const scopes: Record<Scope, string> = {
  none: "Без доступа к кабинетам",
  assigned: "Назначенные кабинеты",
  all: "Все кабинеты",
};
const blank: Editor = { name: "", trackerAssigneeId: null, admin: false, cabinetScope: "none" };

export function StaffPermissions() {
  const [directory, setDirectory] = useState<StaffDirectory | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Staff | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Editor>(blank);
  const [query, setQuery] = useState("");
  const [issue, setIssue] = useState<Issue | null>(null);
  const [copyState, setCopyState] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [refresh, setRefresh] = useState(0);
  const editor = useRef<HTMLElement>(null);

  useEffect(() => {
    if (editing) editor.current?.focus();
  }, [editing, selected?.id]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void cabinetRequest<StaffDirectory>(endpoint, undefined, controller.signal)
      .then(setDirectory)
      .catch(() => {
        if (!controller.signal.aborted) setError("Не удалось загрузить список сотрудников.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refresh]);

  function choose(member: Staff | null) {
    setIssue(null);
    setSaved("");
    setCopyState("");
    setError("");
    setSelected(member);
    setEditing(true);
    setForm(
      member
        ? {
            name: member.name,
            trackerAssigneeId: member.trackerAssigneeId,
            admin: member.admin,
            cabinetScope: member.cabinetScope,
          }
        : blank,
    );
  }

  async function change(action: "create" | "update" | "reissue" | "revoke") {
    if (busy) return;
    setBusy(true);
    setError("");
    setIssue(null);
    setSaved("");
    setCopyState("");
    try {
      const updated = await cabinetRequest<Issue>(endpoint, {
        action,
        ...(selected && { staffId: selected.id }),
        ...((action === "create" || action === "update") && { ...form, name: form.name.trim() }),
      });
      if (updated.link) {
        setSelected(updated.link);
        setDirectory(
          (current) =>
            current && {
              ...current,
              staff: current.staff.some(({ id }) => id === updated.link.id)
                ? current.staff.map((member) =>
                    member.id === updated.link.id ? updated.link : member,
                  )
                : [...current.staff, updated.link],
            },
        );
      } else {
        setRefresh((value) => value + 1);
      }
      if (updated.token) setIssue(updated);
      setSaved(
        action === "revoke" ? "Доступ отозван." : action === "update" ? "Права сохранены." : "",
      );
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.name.trim() || (form.cabinetScope === "assigned" && !form.trackerAssigneeId)) return;
    void change(selected ? "update" : "create");
  }

  const search = query.trim().toLocaleLowerCase("ru");
  const staff = (directory?.staff ?? []).filter(({ name }) =>
    name.toLocaleLowerCase("ru").includes(search),
  );
  const options = directory?.assignees ?? [];
  const selectedAssigneeMissing =
    form.trackerAssigneeId && !options.some(({ id }) => id === form.trackerAssigneeId);

  let issuedUrl = "";
  if (issue?.token) {
    const link = new URL("/staff", location.origin);
    link.hash = new URLSearchParams({ access: issue.token }).toString();
    issuedUrl = link.href;
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(issuedUrl);
      setCopyState("Ссылка скопирована.");
    } catch {
      setCopyState("Выделите ссылку в поле и скопируйте вручную.");
    }
  }

  return (
    <section aria-labelledby="staff-heading">
      <div className="cabinet-title">
        <h1 id="staff-heading">Сотрудники</h1>
        <button
          type="button"
          className="cabinet-button primary"
          disabled={!directory || busy}
          onClick={() => choose(null)}
        >
          <Plus size={17} aria-hidden="true" /> Добавить сотрудника
        </button>
      </div>
      {error && (
        <p className="cabinet-error" role="alert">
          {error}
        </p>
      )}
      <div className="cabinet-admin-grid staff-layout">
        <section className="cabinet-card" aria-label="Именные доступы">
          <label className="staff-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label="Поиск сотрудника"
              placeholder="Поиск сотрудника"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {loading && <p role="status">Загружаем сотрудников…</p>}
          {!loading && !directory && (
            <button className="cabinet-button" onClick={() => setRefresh((value) => value + 1)}>
              Повторить
            </button>
          )}
          {!loading && directory && staff.length === 0 && (
            <p>{search ? "Сотрудники не найдены." : "Доступы пока не выданы."}</p>
          )}
          {staff.length > 0 && (
            <ul className="cabinet-accounts staff-list">
              {staff.map((member) => (
                <li key={member.id}>
                  <button
                    type="button"
                    aria-pressed={selected?.id === member.id}
                    disabled={busy}
                    onClick={() => choose(member)}
                  >
                    <UserRound size={17} aria-hidden="true" />
                    <span>
                      <strong>{member.name}</strong>
                      <small>
                        {member.revokedAt
                          ? "Доступ отозван"
                          : `${member.admin ? "Админка · " : ""}${scopes[member.cabinetScope]}`}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {editing && (
          <section
            ref={editor}
            tabIndex={-1}
            className="cabinet-card staff-editor"
            aria-labelledby="staff-editor-title"
          >
            <h2 id="staff-editor-title">{selected?.name ?? "Новый сотрудник"}</h2>
            <form className="cabinet-form" onSubmit={submit}>
              <label>
                Имя сотрудника
                <input
                  required
                  maxLength={120}
                  value={form.name}
                  disabled={busy || Boolean(selected?.revokedAt)}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
              </label>
              <label>
                Сотрудник в «Авито Задачах»
                <select
                  value={form.trackerAssigneeId ?? ""}
                  disabled={busy || Boolean(selected?.revokedAt)}
                  onChange={(event) => {
                    const id = event.target.value;
                    const person = options.find(({ id: assigneeId }) => assigneeId === id);
                    setForm({
                      ...form,
                      trackerAssigneeId: id || null,
                      name: form.name || person?.name || "",
                      cabinetScope:
                        !id && form.cabinetScope === "assigned" ? "none" : form.cabinetScope,
                    });
                  }}
                >
                  <option value="">Без привязки</option>
                  {selectedAssigneeMissing && (
                    <option value={form.trackerAssigneeId!}>Привязка недоступна</option>
                  )}
                  {options.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="staff-check">
                <input
                  type="checkbox"
                  checked={form.admin}
                  disabled={busy || Boolean(selected?.revokedAt)}
                  onChange={(event) => setForm({ ...form, admin: event.target.checked })}
                />
                Доступ в админку
              </label>
              <label>
                Доступ к кабинетам
                <select
                  value={form.cabinetScope}
                  disabled={busy || Boolean(selected?.revokedAt)}
                  onChange={(event) =>
                    setForm({ ...form, cabinetScope: event.target.value as Scope })
                  }
                >
                  {Object.entries(scopes).map(([value, name]) => (
                    <option
                      key={value}
                      value={value}
                      disabled={value === "assigned" && !form.trackerAssigneeId}
                    >
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="cabinet-row-actions staff-editor-actions">
                {!selected?.revokedAt && (
                  <button className="cabinet-button primary" disabled={busy || !form.name.trim()}>
                    {selected ? "Сохранить права" : "Выдать именную ссылку"}
                  </button>
                )}
                <button
                  type="button"
                  className="cabinet-button"
                  disabled={busy}
                  onClick={() => {
                    setEditing(false);
                    setIssue(null);
                    setSelected(null);
                    setSaved("");
                    setError("");
                  }}
                >
                  Закрыть
                </button>
              </div>
            </form>
            {selected && (
              <div className="staff-link-actions">
                <button
                  type="button"
                  className="cabinet-button"
                  disabled={busy}
                  onClick={() => void change("reissue")}
                >
                  {selected.revokedAt ? "Восстановить доступ" : "Перевыпустить ссылку"}
                </button>
                {!selected.revokedAt && (
                  <AlertDialog.Root>
                    <AlertDialog.Trigger asChild>
                      <button type="button" className="cabinet-button danger" disabled={busy}>
                        Отозвать доступ
                      </button>
                    </AlertDialog.Trigger>
                    <AlertDialog.Portal>
                      <AlertDialog.Overlay className="staff-confirm-overlay" />
                      <AlertDialog.Content className="cabinet-auth staff-confirm">
                        <AlertDialog.Title>Отозвать доступ?</AlertDialog.Title>
                        <AlertDialog.Description>
                          Именная ссылка и действующие сеансы сотрудника будут отключены.
                        </AlertDialog.Description>
                        <div className="staff-link-actions">
                          <AlertDialog.Cancel asChild>
                            <button type="button" className="cabinet-button">
                              Отмена
                            </button>
                          </AlertDialog.Cancel>
                          <AlertDialog.Action asChild>
                            <button
                              type="button"
                              className="cabinet-button danger"
                              onClick={() => void change("revoke")}
                            >
                              Отозвать доступ
                            </button>
                          </AlertDialog.Action>
                        </div>
                      </AlertDialog.Content>
                    </AlertDialog.Portal>
                  </AlertDialog.Root>
                )}
              </div>
            )}
            {saved && <p role="status">{saved}</p>}
            {issuedUrl && (
              <div className="staff-issued">
                <label>
                  Именная ссылка
                  <input value={issuedUrl} readOnly onFocus={(event) => event.target.select()} />
                </label>
                <button type="button" className="cabinet-button" onClick={() => void copy()}>
                  <Copy size={16} aria-hidden="true" /> Скопировать
                </button>
                {copyState && <p role="status">{copyState}</p>}
              </div>
            )}
          </section>
        )}
      </div>
    </section>
  );
}
