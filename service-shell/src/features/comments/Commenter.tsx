import { cabinetUrl } from "../cabinet-admin/transport.ts";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { MapPinPlus, MessageCircle, Mic, Send, Square, Trash2, X } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { SECTIONS, type SectionId } from "../service/sections";
import {
  COMMENTS,
  STATUSES,
  anchorElement,
  fetchComments,
  findTarget,
  pointFor,
  request,
  targetFor,
  CommentError,
  type Comment,
  type Diagnostic,
  type Target,
} from "./client";
import { captureSelection } from "./capture-selection";
import "./comments.css";

type Location = { section: SectionId; focus?: string; view?: "crm" | "ai" };
type Mode = { available: boolean; enabled: boolean; screenshotsAllowed: boolean };
type Draft = {
  id: string;
  section: SectionId;
  target: Target;
  screenshot: Promise<Blob | null>;
  diagnostics: Diagnostic[];
};
type CommenterState = {
  mode: Mode;
  setMode: (mode: Mode) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  listButton: RefObject<HTMLButtonElement | null>;
};
const Context = createContext<CommenterState | null>(null);
const disabled: Mode = { available: false, enabled: false, screenshotsAllowed: false };

function failure(error: unknown) {
  if (!(error instanceof CommentError))
    return "Не удалось связаться с сервером. Попробуйте ещё раз.";
  if (error.status === 401) return "Доступ истёк. Войдите в кабинет заново.";
  if (error.message === "mode_disabled") return "Включите режим комментатора в настройках.";
  if (error.status === 413) return "Вложение слишком большое.";
  return "Не удалось завершить действие. Попробуйте ещё раз.";
}

export function CommenterProvider({
  children,
  location,
}: {
  children: ReactNode;
  location: Location;
}) {
  const [mode, setMode] = useState<Mode>(disabled);
  const [open, setOpen] = useState(false);
  const listButton = useRef<HTMLButtonElement>(null);
  const state = { mode, setMode, open, setOpen, listButton };
  useEffect(() => {
    const controller = new AbortController();
    void request<Mode>(`${COMMENTS}/mode`, { signal: controller.signal })
      .then(setMode)
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return (
    <Context.Provider value={state}>
      {children}
      {mode.available && <Commenter location={location} state={state} />}
    </Context.Provider>
  );
}

export function CommenterSettings() {
  const context = useContext(Context);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!context?.mode.available) return null;
  const { mode, setMode, open, setOpen, listButton } = context;
  async function change() {
    setBusy(true);
    setError("");
    try {
      const data = await request<{ enabled: boolean }>(`${COMMENTS}/mode`, {
        method: mode.enabled ? "DELETE" : "POST",
      });
      setMode({ ...mode, enabled: data.enabled });
    } catch (error) {
      setError(failure(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="st-card commenter-settings" data-comment-ui="">
      <h3>Режим комментатора</h3>
      <div className="commenter-settings-actions">
        <button
          type="button"
          className="st-button"
          ref={listButton}
          aria-expanded={open}
          aria-controls={open ? "cabinet-comment-list" : undefined}
          onClick={() => setOpen(!open)}
        >
          Список комментариев
        </button>
        <button
          type="button"
          className={mode.enabled ? "st-button" : "st-primary"}
          disabled={busy}
          onClick={() => void change()}
        >
          {mode.enabled ? "Выключить" : "Включить"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function sameLocation(comment: Comment, location: Location) {
  return (
    comment.section === location.section &&
    (comment.target.focus ?? "") === (location.focus ?? "") &&
    (comment.target.view ?? "") === (location.view ?? "")
  );
}
function Commenter({ location, state }: { location: Location; state: CommenterState }) {
  const navigate = useNavigate();
  const {
    mode: { enabled, screenshotsAllowed },
    open,
    setOpen,
    listButton,
  } = state;
  const [selecting, setSelecting] = useState(false);
  const [hover, setHover] = useState<DOMRect | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<Comment | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [pendingJump, setPendingJump] = useState<Comment | null>(null);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number } | null>>({});
  const diagnostics = useRef<Diagnostic[]>([]);
  const start = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (enabled) return;
    setSelecting(false);
    setHover(null);
    setDraft(null);
    setSelected(null);
    setPendingJump(null);
  }, [enabled]);

  useEffect(() => {
    if (!open) return;
    setSelecting(false);
    setHover(null);
    setDraft(null);
    setSelected(null);
  }, [open]);

  const shouldLoad = enabled || open;
  useEffect(() => {
    if (!shouldLoad) return;
    setLoading(true);
    setError("");
    const controller = new AbortController();
    void fetchComments(COMMENTS, new URLSearchParams(), controller.signal)
      .then(({ comments, next }) => {
        setComments(comments);
        setNext(next);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(failure(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [shouldLoad]);

  async function more() {
    if (!next || loading) return;
    setLoading(true);
    setError("");
    try {
      const page = await fetchComments(COMMENTS, new URLSearchParams({ before: next }));
      setComments((items) => {
        const seen = new Set(items.map((item) => item.id));
        return [...items, ...page.comments.filter((item) => !seen.has(item.id))];
      });
      setNext(page.next);
    } catch (error) {
      setError(failure(error));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    diagnostics.current = [];
    if (!enabled) return;
    const record = (kind: Diagnostic["kind"]) => {
      diagnostics.current = [...diagnostics.current.slice(-7), { kind, at: Date.now() }];
    };
    const onError = (event: Event) =>
      record(event instanceof ErrorEvent ? "runtime_error" : "resource_error");
    const onRejection = () => record("request_failed");
    window.addEventListener("error", onError, true);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError, true);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [enabled, location.section, location.focus, location.view]);

  useEffect(() => {
    if (!enabled || !selecting) return;
    function pick(element: Element, x: number, y: number) {
      const target = { ...targetFor(element, x, y), focus: location.focus, view: location.view };
      const at = Date.now();
      setDraft({
        id: crypto.randomUUID(),
        section: location.section,
        target,
        screenshot: screenshotsAllowed ? captureSelection(element, x, y) : Promise.resolve(null),
        diagnostics: diagnostics.current.filter((item) => item.at >= at - 120_000),
      });
      setSelecting(false);
      setHover(null);
    }
    function hovered(event: Event) {
      const element =
        event.target instanceof Element && !event.target.closest("[data-comment-ui]")
          ? anchorElement(event.target)
          : null;
      setHover(element?.getBoundingClientRect() ?? null);
    }
    function click(event: MouseEvent) {
      if (!(event.target instanceof Element) || event.target.closest("[data-comment-ui]")) return;
      const element = anchorElement(event.target);
      if (!element) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      pick(element, event.clientX, event.clientY);
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelecting(false);
        setHover(null);
        start.current?.focus();
        return;
      }
      if (
        !(event.target instanceof Element) ||
        event.target.closest("[data-comment-ui]") ||
        (event.key !== "Enter" && event.key !== " ")
      )
        return;
      const element = anchorElement(event.target);
      if (!element) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const rect = element.getBoundingClientRect();
      pick(element, rect.left + rect.width / 2, rect.top + rect.height / 2);
    }
    window.addEventListener("pointermove", hovered, true);
    window.addEventListener("focusin", hovered, true);
    window.addEventListener("click", click, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointermove", hovered, true);
      window.removeEventListener("focusin", hovered, true);
      window.removeEventListener("click", click, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [enabled, selecting, screenshotsAllowed, location.section, location.focus, location.view]);

  useLayoutEffect(() => {
    if (!enabled && !selected) return;
    let frame = 0;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const anchors = comments.filter((comment) => sameLocation(comment, location));
        const saved = anchors.map((comment) => [comment.id, pointFor(comment.target)] as const);
        setPositions(
          Object.fromEntries(draft ? [...saved, [draft.id, pointFor(draft.target)]] : saved),
        );
      });
    };
    refresh();
    window.addEventListener("scroll", refresh, true);
    window.addEventListener("resize", refresh);
    const observer = new MutationObserver(refresh);
    const root = document.querySelector(".service-layout");
    if (root) observer.observe(root, { childList: true, subtree: true, attributes: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", refresh, true);
      window.removeEventListener("resize", refresh);
      observer.disconnect();
    };
  }, [comments, draft, enabled, location, selected]);

  useEffect(() => {
    if (!pendingJump || !sameLocation(pendingJump, location)) return;
    const root = document.querySelector(".service-layout");
    let timer = 0;
    const resolve = () => {
      const target = findTarget(pendingJump.target);
      if (!target) return;
      target.scrollIntoView({ block: "center", inline: "nearest" });
      setSelected(pendingJump);
      setPendingJump(null);
    };
    const watch = new MutationObserver(resolve);
    if (root) watch.observe(root, { childList: true, subtree: true });
    resolve();
    timer = window.setTimeout(() => {
      setSelected(pendingJump);
      setPendingJump(null);
    }, 1800);
    return () => {
      clearTimeout(timer);
      watch.disconnect();
    };
  }, [pendingJump, location]);

  function jump(comment: Comment) {
    setOpen(false);
    setSelected(null);
    setPendingJump(comment);
    if (!sameLocation(comment, location)) {
      void navigate({
        to: "/",
        search: {
          section: comment.section,
          focus: comment.target.focus,
          view: comment.target.view,
        },
      });
    }
  }

  async function save(draft: Draft, text: string, audio: Blob | null) {
    const form = new FormData();
    form.set(
      "comment",
      JSON.stringify({
        id: draft.id,
        section: draft.section,
        target: draft.target,
        diagnostics: draft.diagnostics,
        text,
      }),
    );
    if (audio) form.set("audio", audio, "comment");
    let timeout = 0;
    const image = await Promise.race([
      draft.screenshot,
      new Promise<null>((resolve) => {
        timeout = window.setTimeout(() => resolve(null), 1600);
      }),
    ]).finally(() => clearTimeout(timeout));
    if (image) form.set("redactedScreenshot", image, "selection.jpg");
    const { comment } = await request<{ comment: Comment }>(COMMENTS, {
      method: "POST",
      body: form,
    });
    setComments((items) => [comment, ...items.filter((item) => item.id !== comment.id)]);
    setDraft(null);
    start.current?.focus();
  }

  function placement(id: string, height = 288) {
    const point = positions[id];
    if (!point) return undefined;
    return {
      left: Math.max(12, Math.min(point.x + 14, window.innerWidth - 346)),
      top: Math.max(12, Math.min(point.y + 14, window.innerHeight - height)),
    };
  }
  const showDraft =
    draft?.section === location.section &&
    draft.target.focus === location.focus &&
    draft.target.view === location.view;
  const showSelected = selected && sameLocation(selected, location);

  return createPortal(
    <div data-comment-ui="" className="commenter-layer">
      {enabled && hover && selecting && (
        <div
          className="commenter-highlight"
          style={{ top: hover.top, left: hover.left, width: hover.width, height: hover.height }}
        />
      )}
      {enabled &&
        comments
          .filter((comment) => sameLocation(comment, location))
          .map((comment, index) => {
            const point = positions[comment.id];
            if (
              !point ||
              point.x < 0 ||
              point.y < 0 ||
              point.x > window.innerWidth ||
              point.y > window.innerHeight
            )
              return null;
            return (
              <button
                key={comment.id}
                className="commenter-pin"
                disabled={selecting}
                style={{ top: point.y, left: point.x }}
                aria-label={`Комментарий ${index + 1}`}
                onClick={() => {
                  setSelected(comment);
                  setDraft(null);
                  setOpen(false);
                }}
              >
                <MessageCircle size={15} aria-hidden="true" />
              </button>
            );
          })
          .reverse()}
      {enabled && selecting && (
        <div className="commenter-prompt" role="status">
          <MapPinPlus size={18} aria-hidden="true" /> Выберите место на странице
          <button
            type="button"
            onClick={() => {
              setSelecting(false);
              setHover(null);
              start.current?.focus();
            }}
          >
            Отмена
          </button>
        </div>
      )}
      {enabled && (
        <button
          ref={start}
          className="commenter-launch"
          type="button"
          aria-label="Новый комментарий"
          aria-pressed={selecting}
          onClick={() => {
            setOpen(false);
            setDraft(null);
            setSelected(null);
            setHover(null);
            setSelecting(!selecting);
          }}
        >
          <MessageCircle size={22} aria-hidden="true" />
        </button>
      )}
      {open && (
        <section
          id="cabinet-comment-list"
          className="commenter-panel commenter-menu"
          aria-label="Комментарии кабинета"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            setOpen(false);
            listButton.current?.focus();
          }}
        >
          <header>
            <h2>Список комментариев</h2>
            <button
              type="button"
              className="commenter-icon"
              aria-label="Закрыть"
              onClick={() => {
                setOpen(false);
                listButton.current?.focus();
              }}
            >
              <X size={18} />
            </button>
          </header>
          <div className="commenter-list">
            {comments.map((comment) => (
              <button key={comment.id} type="button" onClick={() => jump(comment)}>
                <strong>{comment.text || "Голосовой комментарий"}</strong>
                <small>
                  {SECTIONS.find(({ id }) => id === comment.section)?.label} ·{" "}
                  {STATUSES[comment.status]}
                </small>
              </button>
            ))}
            {loading && <p role="status">Загрузка…</p>}
            {!loading && !error && !comments.length && <p>Комментариев пока нет.</p>}
            {error && <p role="alert">{error}</p>}
            {next && (
              <button type="button" disabled={loading} onClick={() => void more()}>
                Показать ещё
              </button>
            )}
          </div>
        </section>
      )}
      {enabled && draft && showDraft && (
        <Composer
          key={draft.id}
          style={placement(draft.id, 178)}
          close={() => {
            setDraft(null);
            start.current?.focus();
          }}
          save={(text, audio) => save(draft, text, audio)}
        />
      )}
      {showSelected && (
        <section
          className="commenter-panel commenter-anchor"
          style={placement(selected.id)}
          aria-label="Сохранённый комментарий"
        >
          <header>
            <h2>{selected.author}</h2>
            <button
              type="button"
              className="commenter-icon"
              aria-label="Закрыть комментарий"
              onClick={() => setSelected(null)}
            >
              <X size={18} />
            </button>
          </header>
          <small>{STATUSES[selected.status]}</small>
          {selected.text && <p className="commenter-text">{selected.text}</p>}
          {selected.hasAudio && (
            <audio controls preload="none" crossOrigin="use-credentials" src={cabinetUrl(`${COMMENTS}/${selected.id}/audio`)} />
          )}
          {selected.transcript && <p className="commenter-text">{selected.transcript}</p>}
        </section>
      )}
    </div>,
    document.body,
  );
}

function Composer({
  close,
  save,
  style,
}: {
  close: () => void;
  save: (text: string, audio: Blob | null) => Promise<void>;
  style?: { left: number; top: number };
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [recording, setRecording] = useState(false);
  const [permission, setPermission] = useState(false);
  const [busy, setBusy] = useState(false);
  const [audio, setAudio] = useState<Blob | null>(null);
  const [preview, setPreview] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef(0);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    box.current?.focus();
    return () => {
      live.current = false;
      clearTimeout(timer.current);
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);
  useEffect(() => {
    if (!audio) return;
    const url = URL.createObjectURL(audio);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [audio]);

  async function record() {
    setPermission(true);
    setError("");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) throw new Error();
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!live.current) return media.getTracks().forEach((track) => track.stop());
      stream.current = media;
      const mimeType = ["audio/webm", "audio/mp4", "audio/ogg"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      const active = new MediaRecorder(media, { mimeType, audioBitsPerSecond: 48000 });
      recorder.current = active;
      const chunks: Blob[] = [];
      active.addEventListener("dataavailable", (event) => {
        if (event.data.size) chunks.push(event.data);
      });
      active.addEventListener("stop", () => {
        clearTimeout(timer.current);
        media.getTracks().forEach((track) => track.stop());
        if (!live.current) return;
        const clip = new Blob(chunks, { type: active.mimeType });
        setRecording(false);
        if (clip.size && clip.size <= 1024 * 1024) setAudio(clip);
        else setError("Не удалось сохранить запись. Попробуйте снова.");
      });
      active.start();
      setRecording(true);
      timer.current = window.setTimeout(stop, 60_000);
    } catch {
      stream.current?.getTracks().forEach((track) => track.stop());
      if (live.current) setError("Микрофон недоступен. Проверьте разрешение браузера.");
    } finally {
      if (live.current) setPermission(false);
    }
  }
  function stop() {
    if (recorder.current?.state === "recording") recorder.current.stop();
  }
  async function submit() {
    if (busy || permission || recording || (!text.trim() && !audio)) return;
    setBusy(true);
    setError("");
    try {
      await save(text.trim(), audio);
    } catch (error) {
      setError(failure(error));
      setBusy(false);
    }
  }

  return (
    <section
      className="commenter-panel commenter-anchor commenter-composer"
      style={style}
      aria-label="Новый комментарий"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      }}
    >
      <header>
        <h2>Новый комментарий</h2>
        <button
          type="button"
          className="commenter-icon"
          disabled={busy}
          aria-label="Закрыть"
          onClick={close}
        >
          <X size={18} />
        </button>
      </header>
      <form
        className="commenter-compose-row"
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {!recording && !audio && (
          <textarea
            ref={box}
            value={text}
            maxLength={4000}
            rows={1}
            placeholder="Оставьте комментарий"
            aria-label="Текст комментария"
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void submit();
              }
            }}
          />
        )}
        {recording && <p role="status">Идёт запись</p>}
        {audio && preview && <audio controls src={preview} />}
        <div className="commenter-actions">
          {recording ? (
            <button
              type="button"
              className="commenter-primary"
              aria-label="Остановить запись"
              onClick={stop}
            >
              <Square size={16} aria-hidden="true" />
            </button>
          ) : (
            <>
              {audio && (
                <button
                  type="button"
                  className="commenter-icon"
                  aria-label="Удалить запись"
                  disabled={busy}
                  onClick={() => {
                    setAudio(null);
                    setPreview("");
                  }}
                >
                  <Trash2 size={18} />
                </button>
              )}
              {text.trim() || audio ? (
                <button
                  type="submit"
                  className="commenter-primary"
                  aria-label={busy ? "Отправляем…" : "Отправить"}
                  disabled={busy}
                >
                  <Send size={17} aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  className="commenter-icon"
                  aria-label="Записать голосовой комментарий"
                  disabled={permission}
                  onClick={() => void record()}
                >
                  <Mic size={21} />
                </button>
              )}
            </>
          )}
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
