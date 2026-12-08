import { FileUp } from "lucide-react";
import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { getPreviewData } from "./preview-data.ts";
import {
  parseTutorProfileImport,
  TUTOR_IMPORT_MAX_BYTES,
  TUTOR_PROFILE_FIELDS,
  type TutorProfile,
} from "./tutor-profile-model.ts";
import {
  readNamedTutorProfile,
  readTutorProfile,
  useTutorProfileEditor,
} from "./tutor-profile-store.ts";
import { TutorMaterials } from "./tutor-materials.tsx";
import "./tutor-profile.css";

export function TutorProfilePage() {
  const { saved, save } = useTutorProfileEditor();
  const [values, setValues] = useState(saved);
  const [baseline, setBaseline] = useState(saved);
  const [pending, setPending] = useState<Partial<TutorProfile> | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const inputId = useId();
  const inputRequest = useRef(0);
  const fields = Object.fromEntries(
    TUTOR_PROFILE_FIELDS.flatMap(({ key }) =>
      values[key].trim() !== baseline[key] ? [[key, values[key].trim()]] : [],
    ),
  );
  const changed = Object.keys(fields).length > 0;
  useEffect(() => {
    if (!changed && !saving) {
      setValues(saved);
      setBaseline(saved);
    }
  }, [saved, saving, changed]);
  const snapshot = getPreviewData();
  const managed = readNamedTutorProfile();
  const editable = !snapshot || (managed ?? snapshot.tutorProfile)?.editable === true;

  async function reviewFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const request = ++inputRequest.current;
    setError("");
    setNotice("");
    setPending(null);
    try {
      if (file.size > TUTOR_IMPORT_MAX_BYTES) throw new Error("Размер файла должен быть до 64 КБ.");
      const bytes = await file.arrayBuffer();
      if (request !== inputRequest.current) return;
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new Error("Сохраните файл в кодировке UTF-8.");
      }
      setPending(parseTutorProfileImport(file.name, text));
    } catch (reason) {
      if (request === inputRequest.current) {
        setError(reason instanceof Error ? reason.message : "Не удалось прочитать файл.");
      }
    }
  }

  return (
    <>
      <section className="st-card tutor-profile">
        <h2 className="tutor-profile-title">{snapshot?.tutor || "Профиль преподавателя"}</h2>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (!editable || !changed || pending || saving) return;
            const normalized = { ...values };
            for (const { key } of TUTOR_PROFILE_FIELDS) normalized[key] = normalized[key].trim();
            setSaving(true);
            setError("");
            try {
              if (!(await save(normalized, fields))) {
                setError("Кабинет сменился. Откройте настройки снова.");
                return;
              }
              const actual = readTutorProfile();
              setValues(actual);
              setBaseline(actual);
              setNotice(snapshot ? "Профиль сохранён." : "Профиль сохранён для текущего сеанса.");
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : "Не удалось сохранить профиль.");
            } finally {
              setSaving(false);
            }
          }}
        >
          <div className="tutor-profile-fields">
            {TUTOR_PROFILE_FIELDS.map(({ key, label, limit }) => (
              <label key={key} className={key === "cases" ? "tutor-profile-wide" : undefined}>
                <span>{label}</span>
                <textarea
                  value={values[key]}
                  placeholder={snapshot?.workspaceId ? "Сведения не указаны" : undefined}
                  rows={key === "cases" ? 4 : 2}
                  maxLength={limit}
                  disabled={!editable || saving}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setValues((current) => ({ ...current, [key]: value }));
                    setNotice("");
                  }}
                />
                {managed?.sources?.[key] && (
                  <small>
                    {managed.sources[key] === "manual"
                      ? "Введено в кабинете"
                      : "Из ранее сохранённого профиля"}
                  </small>
                )}
              </label>
            ))}
          </div>

          {snapshot?.feed?.advertisedTutorFacts && editable && (
            <details className="tutor-profile-review">
              <summary>Варианты из связанной автозагрузки</summary>
              {(["subject", "formats"] as const).map((field) => {
                const suggestions =
                  snapshot.feed?.advertisedTutorFacts?.[
                    field === "subject" ? "subjects" : "formats"
                  ];
                if (!suggestions?.length) return null;
                const label = TUTOR_PROFILE_FIELDS.find(({ key }) => key === field)?.label;
                return (
                  <div key={field}>
                    <p>{label}</p>
                    <div className="tutor-profile-actions">
                      {suggestions.map(({ value }) => (
                        <button
                          type="button"
                          className="st-button"
                          key={value}
                          disabled={Boolean(values[field].trim()) || saving}
                          onClick={() => setValues((current) => ({ ...current, [field]: value }))}
                        >
                          {value}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </details>
          )}

          {editable && (
            <div className="tutor-profile-import">
              <div className="tutor-profile-import-intro">
                <label htmlFor={inputId} className="st-button tutor-profile-upload">
                  <FileUp size={16} aria-hidden="true" />
                  Загрузить файл
                </label>
                <input
                  id={inputId}
                  type="file"
                  accept=".txt,.csv,.tsv"
                  disabled={saving}
                  onChange={reviewFile}
                />
                <small>
                  UTF-8, до 64 КБ. В TXT используйте строки «Предмет: …», в CSV или TSV — столбцы
                  «Поле» и «Значение».
                </small>
              </div>
              {pending && (
                <section className="tutor-profile-review" aria-label="Проверка импорта">
                  <h3>Проверьте значения из файла</h3>
                  <dl>
                    {TUTOR_PROFILE_FIELDS.filter(({ key }) => pending[key]).map(
                      ({ key, label }) => (
                        <div key={key}>
                          <dt>
                            {label}
                            {values[key] && values[key] !== pending[key] ? " · замена" : ""}
                          </dt>
                          <dd>{pending[key]}</dd>
                        </div>
                      ),
                    )}
                  </dl>
                  <div className="tutor-profile-actions">
                    <button className="st-button" type="button" onClick={() => setPending(null)}>
                      Отмена
                    </button>
                    <button
                      className="st-button"
                      type="button"
                      onClick={() => {
                        setValues((current) => ({ ...current, ...pending }));
                        setPending(null);
                        setNotice("Поля заполнены из файла. Сохраните изменения.");
                      }}
                    >
                      Заполнить поля
                    </button>
                  </div>
                </section>
              )}
            </div>
          )}
          {!editable && <p role="status">Хранилище профиля сейчас недоступно.</p>}

          {error && (
            <p className="tutor-profile-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="tutor-profile-notice" role="status">
              {notice}
            </p>
          )}
          <div className="tutor-profile-actions tutor-profile-save">
            {!snapshot && <small>Изменения доступны в текущем сеансе.</small>}
            <button
              type="submit"
              className="st-primary"
              disabled={!editable || !changed || saving || Boolean(pending)}
            >
              {saving ? "Сохраняем…" : "Сохранить профиль"}
            </button>
          </div>
        </form>
      </section>
      <TutorMaterials />
    </>
  );
}
