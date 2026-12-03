import { useState } from "react";
import { FileText, Image, MessageSquareQuote, Plus, Trash2 } from "lucide-react";
import {
  acceptedCredentials,
  acceptedImages,
  materialKinds,
  refreshTutorMaterials,
  removeTutorMaterial,
  uploadTutorMaterial,
  useTutorMaterials,
  type MaterialKind,
  type TutorMaterial,
} from "./tutor-materials-data";
import "./tutor-materials.css";

const sections = {
  photo: { title: "Фото преподавателя", icon: Image, empty: "Добавленных фотографий пока нет." },
  credential: {
    title: "Дипломы и сертификаты",
    icon: FileText,
    empty: "Дипломов и сертификатов пока нет.",
  },
  review: {
    title: "Скриншоты отзывов",
    icon: MessageSquareQuote,
    empty: "Скриншотов отзывов пока нет.",
  },
};

export function TutorMaterials() {
  const { materials, isProtected, error: loadError, loading } = useTutorMaterials();
  const [busy, setBusy] = useState(false);
  const [selectedDelete, setSelectedDelete] = useState("");
  const [actionError, setActionError] = useState("");

  async function upload(kind: MaterialKind, files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setActionError("");
    try {
      for (const file of Array.from(files)) await uploadTutorMaterial(kind, file, isProtected);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Не удалось добавить файл.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(material: TutorMaterial) {
    setBusy(true);
    setActionError("");
    try {
      await removeTutorMaterial(material, isProtected);
      setSelectedDelete("");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Не удалось удалить файл.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="tutor-materials" aria-labelledby="tutor-materials-title">
      <h2 id="tutor-materials-title">Материалы</h2>
      <p className="tm-note">
        {isProtected
          ? "Файлы доступны в этом кабинете."
          : "Тестовые файлы доступны до перезагрузки страницы."}{" "}
        JPG, PNG, WebP и PDF для документов. До 8 МБ на файл.
      </p>
      {actionError && (
        <p className="tm-error" role="alert">
          {actionError}
        </p>
      )}
      {loadError && (
        <p className="tm-error" role="alert">
          {loadError}{" "}
          <button
            type="button"
            className="tm-action"
            disabled={busy}
            onClick={() => void refreshTutorMaterials()}
          >
            Повторить
          </button>
        </p>
      )}
      {loading && (
        <p className="tm-note" role="status">
          Загрузка материалов…
        </p>
      )}
      {materialKinds.map((kind) => {
        const { title, icon: Icon, empty } = sections[kind];
        const files = materials.filter((material) => material.kind === kind);
        return (
          <section className="tm-section" aria-labelledby={`tm-${kind}`} key={kind}>
            <div className="tm-header">
              <h3 id={`tm-${kind}`}>
                <Icon size={17} aria-hidden="true" />
                {title}
              </h3>
              <label className="tm-upload" data-disabled={busy || loading || Boolean(loadError)}>
                <Plus size={16} aria-hidden="true" /> Добавить
                <input
                  type="file"
                  accept={kind === "credential" ? acceptedCredentials : acceptedImages}
                  multiple
                  aria-label={`Добавить — ${title.toLocaleLowerCase("ru")}`}
                  disabled={busy || loading || Boolean(loadError)}
                  onChange={(event) => {
                    const files = event.currentTarget.files;
                    void upload(kind, files);
                    event.currentTarget.value = "";
                  }}
                />
              </label>
            </div>
            {files.length ? (
              <ul className="tm-files">
                {files.map((material) => (
                  <li key={material.id} className="tm-file">
                    <a
                      href={material.url}
                      target="_blank"
                      rel="noreferrer"
                      className="tm-file-link"
                      download={material.type === "application/pdf" ? material.name : undefined}
                    >
                      {material.type === "application/pdf" ? (
                        <div className="tm-file-icon">
                          <FileText aria-hidden="true" />
                        </div>
                      ) : (
                        <img className="tm-preview" src={material.url} alt="" loading="lazy" />
                      )}
                      <span title={material.name}>{material.name}</span>
                    </a>
                    {!material.protectedPortrait &&
                      (selectedDelete === material.id ? (
                        <div className="tm-confirm">
                          <button
                            type="button"
                            className="tm-action tm-delete"
                            disabled={busy}
                            onClick={() => void remove(material)}
                            aria-label={`Подтвердить удаление: ${material.name}`}
                          >
                            Удалить
                          </button>
                          <button
                            type="button"
                            className="tm-action"
                            disabled={busy}
                            onClick={() => setSelectedDelete("")}
                          >
                            Отмена
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="tm-action tm-delete-icon"
                          disabled={busy}
                          aria-label={`Удалить ${material.name}`}
                          onClick={() => setSelectedDelete(material.id)}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      ))}
                  </li>
                ))}
              </ul>
            ) : (
              !loading && !loadError && <p className="tm-note">{empty}</p>
            )}
          </section>
        );
      })}
    </section>
  );
}
