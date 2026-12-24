import { SECTIONS } from "../service/sections";

// Only literal interface labels may survive into the attachment.
const PUBLIC_LABELS = new Set<string>([
  ...SECTIONS.map(({ label }) => label),
  "Кабинет Авито",
  "Профиль",
  "Ответы ученикам",
  "Часовой пояс",
  "Электронная почта",
  "Telegram",
  "Имя",
  "Подключён",
  "Сохранить профиль",
  "Вся аналитика",
  "Статистика пока недоступна",
  "Расход на продвижение",
  "Просмотры",
  "Контакты",
  "Стоимость контакта",
  "С чего начать сегодня",
  "Объявления",
  "Диалоги",
  "Открыть",
  "Блокировки и отклонения",
  "Ошибки автозагрузки",
  "Новые обращения в работе",
  "ждут вашего ответа",
  "Новые",
  "Без ответа",
  "Напомнить",
  "Активные",
  "Архив",
  "Отмена",
  "Сохранить",
  "Обновить",
]);
const PRIVATE_CONTENT =
  "input, textarea, select, [contenteditable], img, svg, canvas, picture, video, audio, iframe, object, embed, meter, progress, [role='img'], [role='progressbar'], [data-comment-private]";

function redact(
  document: Document,
  crop: { left: number; top: number; width: number; height: number },
) {
  const style = document.createElement("style");
  style.textContent = `
    * { background-image: none !important; text-shadow: none !important; }
    *::before, *::after, *::marker { content: none !important; }
    :is(${PRIVATE_CONTENT}), :is(${PRIVATE_CONTENT}) * { visibility: hidden !important; }
  `;
  document.head.append(style);

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const masks = document.createDocumentFragment();
  const maskedParents = new Set<Element>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.textContent?.trim();
    const parent = node.parentElement;
    if (!value || !parent || parent.closest(`${PRIVATE_CONTENT}, style, script, .sr-only`))
      continue;
    if (parent.childNodes.length === 1 && PUBLIC_LABELS.has(value)) continue;
    maskedParents.add(parent);
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (
        rect.width < 1 ||
        rect.height < 1 ||
        rect.right <= crop.left ||
        rect.bottom <= crop.top ||
        rect.left >= crop.left + crop.width ||
        rect.top >= crop.top + crop.height
      )
        continue;
      const bar = document.createElement("span");
      Object.assign(bar.style, {
        position: "fixed",
        left: `${rect.left}px`,
        top: `${rect.top + rect.height * 0.23}px`,
        width: `${rect.width}px`,
        height: `${rect.height * 0.54}px`,
        borderRadius: "3px",
        backgroundColor: "#d5d9d7",
        zIndex: "2147483647",
      });
      masks.append(bar);
    }
  }

  for (const parent of maskedParents) {
    if (!(parent as HTMLElement).style) continue;
    (parent as HTMLElement).style.setProperty("color", "transparent", "important");
    (parent as HTMLElement).style.setProperty(
      "-webkit-text-fill-color",
      "transparent",
      "important",
    );
    (parent as HTMLElement).style.setProperty("-webkit-text-stroke-width", "0", "important");
    (parent as HTMLElement).style.setProperty("text-decoration", "none", "important");
  }
  document.body.append(masks);
}

export async function captureSelection(
  element: Element,
  x: number,
  y: number,
): Promise<Blob | null> {
  try {
    const rect = element.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    if (!viewportWidth || !viewportHeight || !rect.width || !rect.height) return null;
    const width = Math.min(720, viewportWidth, Math.max(320, Math.ceil(rect.width) + 72));
    const height = Math.min(420, viewportHeight, Math.max(190, Math.ceil(rect.height) + 72));
    const left = Math.round(Math.max(0, Math.min(x - width / 2, viewportWidth - width)));
    const top = Math.round(Math.max(0, Math.min(y - height / 2, viewportHeight - height)));
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const { default: render } = await import("html2canvas");
    // If the route or the scroll position changed during the import, keep the note by itself.
    if (!element.isConnected || window.scrollX !== scrollX || window.scrollY !== scrollY)
      return null;
    let redacted = false;
    const canvas = await render(document.body, {
      width,
      height,
      x: left + scrollX,
      y: top + scrollY,
      scrollX,
      scrollY,
      scale: 1,
      backgroundColor: "#f4f3f0",
      onclone(clone) {
        redact(clone, { left, top, width, height });
        redacted = true;
      },
      ignoreElements: (el) => el.hasAttribute("data-comment-ui"),
      allowTaint: false,
      useCORS: false,
      logging: false,
      imageTimeout: 500,
    });
    if (!redacted) return null;
    const context = canvas.getContext("2d");
    if (context) {
      context.resetTransform();
      context.strokeStyle = "#285949";
      context.lineWidth = 2;
      context.strokeRect(rect.left - left, rect.top - top, rect.width, rect.height);
    }
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(
        (blob) => resolve(blob && blob.size <= 400 * 1024 ? blob : null),
        "image/jpeg",
        0.74,
      );
    });
  } catch {
    return null;
  }
}
