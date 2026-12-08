import { useEffect, useState, type FormEvent } from "react";
import { cabinetRequest } from "./client";

type StaffAssignments = {
  staff: {
    id: string;
    name: string;
    cabinetScope: "assigned" | "all" | "none";
    revokedAt?: number | null;
  }[];
  assignedStaffIds: string[];
};

export function SandboxStaff({ endpoint }: { endpoint: string }) {
  const [inventory, setInventory] = useState<StaffAssignments | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setInventory(null);
    setError("");
    void cabinetRequest<StaffAssignments>(endpoint, undefined, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        const eligible = new Set(
          data.staff
            .filter((person) => !person.revokedAt && person.cabinetScope === "assigned")
            .map(({ id }) => id),
        );
        const active = data.assignedStaffIds.filter((id) => eligible.has(id));
        setInventory(data);
        setSelected(active);
        setSaved(active);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Не удалось загрузить список сотрудников.");
      });
    return () => controller.abort();
  }, [endpoint, attempt]);

  const eligible =
    inventory?.staff.filter((person) => !person.revokedAt && person.cabinetScope === "assigned") ??
    [];
  const dirty = selected.length !== saved.length || selected.some((id) => !saved.includes(id));

  async function saveAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await cabinetRequest(endpoint, { staffIds: selected });
      setSaved(selected);
      setNotice("Доступ сотрудников сохранён.");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sandbox-staff" aria-label="Доступ сотрудников">
      <h3>Доступ сотрудников</h3>
      <p>Сотрудники с доступом ко всем кабинетам уже видят тестовый кабинет.</p>
      {!inventory &&
        (error ? (
          <button
            type="button"
            className="cabinet-button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Повторить загрузку
          </button>
        ) : (
          <p role="status">Загружаем сотрудников…</p>
        ))}
      {inventory && !eligible.length && (
        <p>Сотрудников с доступом к назначенным кабинетам пока нет.</p>
      )}
      {eligible.length > 0 && (
        <form className="cabinet-form" onSubmit={(event) => void saveAccess(event)}>
          <fieldset>
            <legend>Кому открыть этот кабинет</legend>
            {eligible.map(({ id, name }) => (
              <label className="staff-check" key={id}>
                <input
                  type="checkbox"
                  checked={selected.includes(id)}
                  disabled={busy}
                  onChange={(event) => {
                    setNotice("");
                    setSelected(
                      event.target.checked
                        ? [...selected, id]
                        : selected.filter((item) => item !== id),
                    );
                  }}
                />
                {name}
              </label>
            ))}
          </fieldset>
          <div>
            <button type="submit" className="cabinet-button primary" disabled={!dirty || busy}>
              Сохранить доступ
            </button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="cabinet-error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
