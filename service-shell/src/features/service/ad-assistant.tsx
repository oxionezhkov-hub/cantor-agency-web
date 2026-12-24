import { cabinetUrl, cabinetFetch } from "../cabinet-admin/transport.ts";
import { campaignSuggestionUrl, getPreviewData } from "./preview-data";
import { useEffect, useState } from "react";
import { ArrowLeft, FileText, ImagePlus, Layers, MessagesSquare, Sparkles } from "lucide-react";
import { AdBriefChat } from "./ad-brief-chat";
import { adPrice, splitAdCities } from "./ad-brief-model";
import { useTutorProfile } from "./tutor-profile-store";
import { useTutorPhotoCandidates } from "./tutor-materials-data";
import { AdsHelp, AdsSelect } from "./ads-controls";
import { adVariants, checkAdVariants, recommendAdSettings } from "./ad-assistant-model";
import { createAdCover, type CoverStyle } from "./ad-cover";
import type { CampaignDraft } from "./ad-campaign";
import "./ad-campaign.css";

type Source = CampaignDraft & { id: string; views?: number; contacts?: number; status?: string };
type Draft = Omit<CampaignDraft, "city" | "price"> & { cities: string; price: string };
const words = (value: string) => value.toLocaleLowerCase("ru").match(/[\p{L}\d]{3,}/gu) ?? [];

async function generate(input: object) {
  if (getPreviewData()?.sandbox)
    throw Error("Для тестового объявления можно заполнить бриф или собрать обложку по шаблону.");

  const response = await cabinetFetch(campaignSuggestionUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(45000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new Error(data?.message || "Генерация недоступна. Попробуйте ещё раз.");
  return data;
}

export function AdAssistant({
  sources,
  onAdd,
  onBatch,
}: {
  sources: Source[];
  onAdd: (drafts: CampaignDraft[]) => boolean;
  onBatch: () => void;
}) {
  const [mode, setMode] = useState<"guided" | "request" | "template">("guided");
  const [sourceId, setSourceId] = useState("");
  const [requests, setRequests] = useState({ request: "", template: "" });
  const request = mode === "guided" ? "" : requests[mode];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [references, setReferences] = useState<Source[]>([]);
  const [approved, setApproved] = useState(false);
  const [image, setImage] = useState("");
  const [photo, setPhoto] = useState("");
  const [portrait, setPortrait] = useState<File | null>(null);
  const [background, setBackground] = useState("");
  const [localCover, setLocalCover] = useState(false);
  const [coverTitle, setCoverTitle] = useState("");
  const [coverSubtitle, setCoverSubtitle] = useState("");
  const [coverStyle, setCoverStyle] = useState<CoverStyle>("cream");
  const [composing, setComposing] = useState(false);
  const [previewCity, setPreviewCity] = useState("");
  const [reviewed, setReviewed] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(0);
  const profile = useTutorProfile();
  const materialPhotos = useTutorPhotoCandidates().filter(({ url }) => !url.startsWith("blob:"));
  const templates = sources.filter((item) => item.text.trim());
  const selected = templates.find((item) => item.id === sourceId);
  const cities = splitAdCities(draft?.cities ?? "");
  const price = adPrice(draft?.price ?? "");
  const historical = sources.filter((item) => item.status !== "draft");
  const recommendations = recommendAdSettings(historical);
  const texts = adVariants(draft?.text ?? "", cities.length ? cities : [""]);
  const checks = checkAdVariants(draft?.title.trim() ?? "", texts, price, cities, historical);
  const previewIndex = Math.max(0, cities.indexOf(previewCity));
  const preview = texts[previewIndex] ?? "";
  const previewTitle = draft?.title.trim().replaceAll("{город}", cities[previewIndex] ?? "");
  const availablePhotos = [
    ...new Set([...(draft?.photos ?? []), ...references.flatMap((item) => item.photos)]),
  ].slice(0, 8);
  const valid = !!(
    draft?.title.trim() &&
    draft?.text.trim() &&
    draft.price.trim() &&
    Number.isFinite(price) &&
    price > 0 &&
    cities.length > 0 &&
    cities.length <= 100
  );

  function reviewDraft(next: Draft, examples: Source[] = []) {
    setDraft(next);
    setReferences(examples);
    setApproved(false);
    setImage("");
    setPhoto("");
    setPortrait(null);
    setBackground("");
    setLocalCover(false);
    setReviewed("");
    setPreviewCity("");
    setError("");
  }

  async function prepare() {
    setBusy("draft");
    setError("");
    const terms = new Set(words(request));
    const candidates = historical
      .filter((item) => item.text.trim())
      .map((item) => ({
        item,
        score: [...new Set(words(item.title + " " + item.text))].filter((word) => terms.has(word))
          .length,
      }))
      .sort((a, b) => b.score - a.score || (b.item.contacts || 0) - (a.item.contacts || 0));
    const examples =
      selected && mode === "template"
        ? [selected]
        : candidates
            .filter((x) => x.score > 0)
            .filter((x, index, all) => all.findIndex((y) => y.item.text === x.item.text) === index)
            .slice(0, 3)
            .map((x) => x.item);
    try {
      const baseline = mode === "template" ? selected : undefined;
      const result =
        baseline && !request.trim()
          ? {
              draft: {
                title: baseline.title,
                text: baseline.text,
                cities: [baseline.city],
                price: baseline.price,
              },
            }
          : await generate({
              action: "draft",
              request,
              examples: examples.map(({ title, text, city, price }) => ({
                title: title.slice(0, 250),
                text: baseline ? text : text.slice(0, 4000),
                city,
                price: Number.isFinite(price) ? price : null,
              })),
              template: mode === "template",
            });
      reviewDraft(
        {
          title: result.draft.title,
          text: result.draft.text,
          cities: (result.draft.cities.length ? result.draft.cities : [baseline?.city || ""]).join(
            ", ",
          ),
          price: String(
            Number.isFinite(result.draft.price)
              ? result.draft.price
              : Number.isFinite(baseline?.price)
                ? baseline?.price
                : "",
          ),
          photos: baseline?.photos ?? [],
        },
        examples,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось подготовить черновик.");
    } finally {
      setBusy("");
    }
  }
  useEffect(() => {
    if (!portrait || (!background && !localCover) || !coverTitle.trim()) {
      setComposing(false);
      return;
    }
    let active = true;
    const url = URL.createObjectURL(portrait);
    setComposing(true);
    createAdCover(url, background || null, coverTitle, coverSubtitle, coverStyle)
      .then((next) => {
        if (active) setImage(next);
      })
      .catch(() => {
        if (active) {
          setImage("");
          setError("Не удалось обработать портрет. Попробуйте другое фото.");
        }
      })
      .finally(() => {
        if (active) setComposing(false);
      });
    return () => {
      active = false;
      URL.revokeObjectURL(url);
    };
  }, [portrait, background, localCover, coverTitle, coverSubtitle, coverStyle]);

  async function createImage() {
    if (!draft || !portrait || !coverTitle.trim()) return;
    setBusy("image");
    setError("");
    try {
      const result = await generate({
        action: "image",
        title: coverTitle,
        text: "",
        style: coverStyle,
      });
      if (typeof result.image !== "string" || !result.image)
        throw new Error("Фон недоступен. Можно собрать обложку в выбранном шаблоне.");
      setLocalCover(false);
      setImage("");
      setPhoto("");
      setBackground(result.image);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось создать фон.");
    } finally {
      setBusy("");
    }
  }
  function save(photos: string[]) {
    if (!draft || !approved || !valid || checks.errors.length) return;
    if (
      onAdd(
        cities.map((city, index) => ({
          city,
          price,
          photos,
          title: draft.title.trim().replaceAll("{город}", city),
          text: texts[index],
        })),
      )
    )
      setSaved(cities.length);
  }

  return (
    <div className="ac ac-assistant">
      {saved > 0 ? (
        <section className="ac-panel">
          <h2>Черновики добавлены</h2>
          <p>В разделе «Объявления» можно открыть и отредактировать черновики ({saved}).</p>
          <button
            className="aw-btn aw-primary"
            onClick={() => {
              setSaved(0);
              setDraft(null);
              setError("");
            }}
          >
            Создать ещё
          </button>
        </section>
      ) : null}
      {!saved && (
        <section hidden={!!draft}>
          <div className="ac-switch ac-modes" role="group" aria-label="Способ создания объявления">
            <button
              className="aw-btn"
              aria-pressed={mode === "guided"}
              disabled={!!busy}
              onClick={() => {
                setMode("guided");
                setError("");
              }}
            >
              <MessagesSquare size={16} /> По брифу
            </button>
            <button
              className="aw-btn"
              aria-pressed={mode === "request"}
              disabled={!!busy}
              onClick={() => {
                setMode("request");
                setError("");
              }}
            >
              <Sparkles size={16} /> Запрос к ИИ
            </button>
            <button
              className="aw-btn"
              aria-pressed={mode === "template"}
              disabled={!!busy}
              onClick={() => {
                setMode("template");
                setError("");
              }}
            >
              <FileText size={16} /> Из объявления
            </button>
            <button
              type="button"
              className="aw-btn ac-batch-link"
              onClick={onBatch}
              disabled={!!busy}
            >
              <Layers size={16} /> Вручную и партиями
            </button>
          </div>
          <div hidden={mode !== "guided"}>
            <AdBriefChat profile={profile} onPrepare={reviewDraft} />
          </div>
          {mode !== "guided" && (
            <div className="ac-columns">
              <section className="ac-panel">
                {mode === "template" && (
                  <label>
                    Шаблон из объявлений
                    <AdsSelect
                      label="Шаблон из объявлений"
                      value={sourceId}
                      options={[
                        { value: "", label: "Выберите объявление" },
                        ...templates.map((item) => ({
                          value: item.id,
                          label: [item.city, item.title].filter(Boolean).join(" · "),
                        })),
                      ]}
                      onChange={setSourceId}
                    />
                  </label>
                )}
                <label>
                  {mode === "request" ? "Какое объявление нужно?" : "Что изменить в шаблоне?"}
                  <textarea
                    maxLength={1600}
                    rows={4}
                    value={request}
                    onChange={(e) => setRequests({ ...requests, [mode]: e.target.value })}
                    placeholder={
                      mode === "request"
                        ? "Например: онлайн-занятия для школьников, 1 500 ₽, Казань и Самара"
                        : "Например: сделать акцент на подготовке к ОГЭ. Можно оставить пустым."
                    }
                  />
                </label>
                <button
                  className="aw-btn aw-primary"
                  disabled={!!busy || (mode === "template" ? !selected : !request.trim())}
                  onClick={prepare}
                >
                  <Sparkles size={16} />
                  {busy === "draft" ? "Готовим черновик…" : "Подготовить объявление"}
                </button>
              </section>
              <aside className="ac-panel ac-context">
                {mode === "template" ? (
                  <>
                    <h3>{selected ? selected.title : "Основа объявления"}</h3>
                    {selected ? (
                      <>
                        <strong>
                          {[
                            selected.city,
                            selected.price > 0 && selected.price.toLocaleString("ru-RU") + " ₽",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </strong>
                        <p className="ac-copy">{selected.text}</p>
                        {selected.photos.length > 0 && (
                          <div className="ac-photos">
                            {selected.photos.map((url, i) => (
                              <img
                                crossOrigin="use-credentials"
                                key={i}
                                alt={`Фото ${i + 1}`}
                                src={cabinetUrl(url)}
                              />
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <p>
                        {templates.length
                          ? `Доступно объявлений с описанием: ${templates.length}. Выберите одно, чтобы перенести текст, цену и фотографии.`
                          : "В кабинете пока нет объявлений с описанием. Заполните бриф или создайте объявление вручную."}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <h3>Данные для запроса</h3>
                    <p>Укажите предмет, задачу ученика, формат, города и цену занятия.</p>
                    <div className="ac-ai-row">
                      {(
                        [
                          ["Предмет", profile.subject],
                          ["Формат", profile.formats],
                          ["География", profile.geography],
                          ["Условия", profile.terms],
                          ["Кейсы", profile.cases],
                        ] as const
                      ).map(([label, value]) => {
                        if (!value) return null;
                        const fact = label + ": " + value;
                        const next = [request.trim(), fact].filter(Boolean).join("\n");
                        return (
                          <button
                            key={label}
                            type="button"
                            className="aw-btn ac-fact-button"
                            disabled={!!busy || request.includes(fact) || next.length > 1600}
                            onClick={() => setRequests({ ...requests, request: next })}
                          >
                            {request.includes(fact) ? "Добавлено" : "Добавить"} · {fact}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </aside>
            </div>
          )}
        </section>
      )}
      {!saved && draft && !approved && (
        <div className="ac-columns ac-editor">
          <section className="ac-panel">
            <button
              className="aw-text-button"
              onClick={() => {
                setDraft(null);
                setError("");
              }}
            >
              <ArrowLeft size={15} />
              {mode === "guided" ? "К брифу" : "К задаче"}
            </button>
            <h2>Проверьте объявление</h2>

            <label>
              Заголовок
              <input
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <label>
              Текст
              <textarea
                rows={6}
                value={draft.text}
                onChange={(e) => setDraft({ ...draft, text: e.target.value })}
              />
            </label>
            <div className="ac-settings">
              <label>
                Города
                <input
                  placeholder="Например, Казань, Самара"
                  value={draft.cities}
                  onChange={(e) => setDraft({ ...draft, cities: e.target.value })}
                />
              </label>
              <label>
                Цена занятия, ₽
                <input
                  placeholder="Укажите цену"
                  inputMode="decimal"
                  value={draft.price}
                  onChange={(e) => setDraft({ ...draft, price: e.target.value })}
                />
              </label>
            </div>
            {!valid && (
              <p>
                Проверьте заголовок, текст, цену и список городов. Можно добавить до 100 городов
                через запятую.
              </p>
            )}
            {(recommendations.cities.length > 0 || recommendations.price !== null) && (
              <div className="ac-advice">
                <strong>По данным кабинета</strong>
                {recommendations.cities.length ? (
                  <div className="ac-ai-row">
                    {recommendations.cities.map((item) => (
                      <button
                        key={item.city}
                        className="aw-btn"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            cities: [...new Set([...cities, item.city])].join(", "),
                          })
                        }
                      >
                        {item.city} · {item.contacts} конт.
                      </button>
                    ))}
                  </div>
                ) : null}
                {recommendations.price !== null && (
                  <p>
                    <button
                      className="aw-btn"
                      onClick={() => setDraft({ ...draft, price: String(recommendations.price) })}
                    >
                      Подставить {recommendations.price.toLocaleString("ru-RU")} ₽
                    </button>{" "}
                    Медиана по {recommendations.samples} ценам кабинета. Диапазон{" "}
                    {recommendations.low.toLocaleString("ru-RU")}–
                    {recommendations.high?.toLocaleString("ru-RU")} ₽.
                  </p>
                )}
              </div>
            )}
            {(checks.errors.length > 0 || checks.warnings.length > 0) && (
              <div className="ac-advice">
                <strong>Проверьте перед согласованием</strong>
                <ul className="aw-preflight">
                  {[...checks.errors, ...checks.warnings].map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                {checks.warnings.length > 0 && (
                  <label className="ac-confirm">
                    <input
                      type="checkbox"
                      checked={reviewed === checks.warnings.join("\n")}
                      onChange={(e) =>
                        setReviewed(e.target.checked ? checks.warnings.join("\n") : "")
                      }
                    />
                    Я проверил замечания
                  </label>
                )}
              </div>
            )}
            <button
              className="aw-btn aw-primary"
              disabled={
                !valid ||
                !!checks.errors.length ||
                (!!checks.warnings.length && reviewed !== checks.warnings.join("\n"))
              }
              onClick={() => {
                setApproved(true);
                setImage("");
                setError("");
                setPhoto(availablePhotos[0] || "");
                setBackground("");
                setLocalCover(false);
                setCoverTitle((previewTitle || draft.title).slice(0, 50));
                setCoverSubtitle(
                  /онлайн|дистанцион/i.test(draft.title + " " + draft.text) ? "Занятия онлайн" : "",
                );
              }}
            >
              Согласовать и перейти к картинкам
            </button>
          </section>
          <aside className="ac-panel ac-context">
            <div className="ac-preview-head">
              <strong>Предпросмотр</strong>
              {cities.length > 1 && (
                <AdsSelect
                  label="Город предпросмотра"
                  value={cities[previewIndex]}
                  options={cities.map((value) => ({ value, label: value }))}
                  onChange={setPreviewCity}
                />
              )}
            </div>
            <h2>{previewTitle}</h2>
            <strong>
              {[
                cities[previewIndex],
                Number.isFinite(price) && price > 0 && price.toLocaleString("ru-RU") + " ₽",
              ]
                .filter(Boolean)
                .join(" · ")}
            </strong>
            <p className="ac-copy">{preview}</p>
            {cities.length > 1 && (
              <div className="ac-preview-head">
                <span>
                  Разных описаний: {checks.unique} из {texts.length}
                </span>
                <AdsHelp label="Как менять текст для разных городов">
                  Используйте {"{город}"} для названия города и{" "}
                  {"{Напишите в чат|Расскажите о задаче в чате}"} для чередования фраз.
                </AdsHelp>
              </div>
            )}
            {references.length > 0 && (
              <div className="ac-context-source">
                <strong>Использованные объявления</strong>
                <ul className="ac-examples">
                  {references.map((item) => (
                    <li key={item.id}>{[item.city, item.title].filter(Boolean).join(" · ")}</li>
                  ))}
                </ul>
              </div>
            )}
          </aside>
        </div>
      )}
      {!saved && draft && approved && (
        <div className="ac-columns ac-editor">
          <section className="ac-panel">
            <button
              className="aw-text-button"
              disabled={!!busy}
              onClick={() => {
                setApproved(false);
                setError("");
              }}
            >
              <ArrowLeft size={15} />К объявлению
            </button>
            <h2>Картинки для объявления</h2>
            {availablePhotos.length > 0 && (
              <div className="ac-advice">
                <strong>Из других объявлений</strong>
                <div className="ac-cover-options">
                  {availablePhotos.map((url, index) => (
                    <button
                      key={url}
                      type="button"
                      className="aw-btn"
                      aria-label={`Готовое изображение ${index + 1}`}
                      aria-pressed={photo === url}
                      disabled={!!busy}
                      onClick={() => {
                        setImage("");
                        setBackground("");
                        setLocalCover(false);
                        setPhoto(url);
                      }}
                    >
                      <img crossOrigin="use-credentials" src={cabinetUrl(url)} alt="" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {mode === "guided" && materialPhotos.length > 0 && (
              <div className="ac-advice">
                <strong>Фото из материалов репетитора</strong>
                <div className="ac-cover-options">
                  {materialPhotos.map(({ id, url, label }) => (
                    <button
                      key={id}
                      type="button"
                      className="aw-btn"
                      aria-label={label}
                      aria-pressed={photo === url}
                      disabled={!!busy}
                      onClick={() => {
                        setImage("");
                        setBackground("");
                        setLocalCover(false);
                        setPhoto(url);
                      }}
                    >
                      <img crossOrigin="use-credentials" src={cabinetUrl(url)} alt="" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="ac-advice">
              <strong>Создать новую обложку</strong>

              <label>
                Портрет преподавателя
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={!!busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 12_000_000) {
                      setError("Выберите фото до 12 МБ.");
                      return;
                    }
                    setImage("");
                    setPortrait(file);
                    setError("");
                  }}
                />
              </label>
              <div className="ac-switch" aria-label="Шаблон обложки">
                {(["cream", "green"] as const).map((style) => (
                  <button
                    key={style}
                    className="aw-btn"
                    disabled={!!busy}
                    aria-pressed={coverStyle === style}
                    onClick={() => {
                      if (coverStyle === style) return;
                      setCoverStyle(style);
                      setBackground("");
                      setImage("");
                    }}
                  >
                    <span
                      className={`ac-cover-swatch ac-cover-swatch--${style}`}
                      aria-hidden="true"
                    />
                    {style === "cream" ? "Кремовая" : "Тёмно-зелёная"}
                  </button>
                ))}
              </div>
              <label>
                Заголовок на обложке
                <input
                  value={coverTitle}
                  maxLength={50}
                  onChange={(e) => {
                    setImage("");
                    setCoverTitle(e.target.value);
                  }}
                />
              </label>
              <label>
                Короткая строка
                <input
                  value={coverSubtitle}
                  maxLength={60}
                  onChange={(e) => {
                    setImage("");
                    setCoverSubtitle(e.target.value);
                  }}
                />
              </label>
              <div className="ac-ai-row">
                <button
                  className="aw-btn"
                  disabled={
                    !!busy ||
                    composing ||
                    !portrait ||
                    !coverTitle.trim() ||
                    (localCover && !!image)
                  }
                  onClick={() => {
                    setError("");
                    setPhoto("");
                    setImage("");
                    setBackground("");
                    setLocalCover(true);
                  }}
                >
                  Собрать по шаблону
                </button>
                <button
                  className="aw-btn"
                  disabled={!!busy || composing || !portrait || !coverTitle.trim()}
                  onClick={() => void createImage()}
                >
                  {background ? "Сгенерировать другой фон" : "Сгенерировать фон"}
                </button>
              </div>
            </div>
          </section>
          <aside className="ac-panel ac-context">
            {(image || photo) && (
              <img
                className="ac-generated-image"
                crossOrigin="use-credentials"
                src={image || cabinetUrl(photo)}
                alt={image ? "Новая обложка объявления" : "Обложка из объявления"}
              />
            )}
            <h2>{previewTitle}</h2>
            <strong>
              {price.toLocaleString("ru-RU")} ₽ · {cities.join(", ")}
            </strong>
            <div className="ac-ai-row ac-submit">
              {(busy || composing) && (
                <p role="status">
                  <ImagePlus size={16} /> Собираем обложку…
                </p>
              )}
              {(image || photo) && (
                <button
                  className="aw-btn aw-primary"
                  disabled={!!busy || composing}
                  onClick={() =>
                    save([
                      image || photo,
                      ...draft.photos.filter((url) => url !== (image || photo)),
                    ])
                  }
                >
                  Согласовать картинку и добавить
                </button>
              )}
              <button className="aw-btn" disabled={!!busy} onClick={() => save(draft.photos)}>
                {draft.photos.length ? "Оставить исходные фото" : "Добавить без картинки"}
              </button>
            </div>
          </aside>
        </div>
      )}
      {error && (
        <p className="aw-notice" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
