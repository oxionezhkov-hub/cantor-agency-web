import { cabinetFetch, cabinetUrl } from "../cabinet-admin/transport.ts";
import { useState, type FormEvent } from "react";

type Portrait = { uploadedAt: string };
async function encodePortrait(file: File) {
  if (file.size > 10 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
    throw Error("Выберите JPG, PNG или WebP размером до 10 МБ.");
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const side = Math.min(image.width, image.height);
    canvas.width = canvas.height = Math.min(side, 768);
    const context = canvas.getContext("2d");
    if (!context) throw Error("Не удалось подготовить изображение.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(Error("Не удалось подготовить изображение."))),
        "image/jpeg",
        0.85,
      ),
    );
  } finally {
    image.close();
  }
}

export function CabinetPortrait({
  endpoint,
  portrait,
}: {
  endpoint: string;
  portrait: Portrait | null;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [saved, setSaved] = useState<Portrait | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = saved || portrait;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      const body = await encodePortrait(file);
      const response = await cabinetFetch(endpoint + "/portrait", {
        method: "PUT",
        headers: { "content-type": "image/jpeg" },
        body,
      });
      if (!response.ok) throw Error("Не удалось сохранить портрет.");
      const result = await response.json();
      setSaved(result.portrait);
      setFile(null);
      form.reset();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить портрет.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="cabinet-portrait">
      <summary>Портрет преподавателя</summary>
      {current && (
        <div className="cabinet-portrait-current">
          <img
            alt="Подтверждённый портрет преподавателя"
            crossOrigin="use-credentials" src={cabinetUrl(endpoint + "/portrait?v=" + encodeURIComponent(current.uploadedAt))}
          />
          <span role={saved ? "status" : undefined}>Портрет установлен</span>
        </div>
      )}
      <form className="cabinet-form" onSubmit={(event) => void submit(event)}>
        <label>
          Фото преподавателя
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy}
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </label>
        <div>
          <button type="submit" className="cabinet-button" disabled={!file || busy}>
            {busy ? "Сохраняем…" : current ? "Заменить аватар" : "Установить как аватар"}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  );
}
