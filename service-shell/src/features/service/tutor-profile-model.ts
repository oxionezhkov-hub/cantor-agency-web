export const TUTOR_PROFILE_FIELDS = [
  { key: "subject", label: "Предмет и цели занятий", aliases: ["предмет", "предметы"], limit: 500 },
  { key: "formats", label: "Форматы занятий", aliases: ["формат", "форматы"], limit: 1500 },
  { key: "cases", label: "Кейсы учеников", aliases: ["кейсы", "результаты учеников"], limit: 5000 },
  { key: "geography", label: "География занятий", aliases: ["география", "города"], limit: 1500 },
  {
    key: "terms",
    label: "Условия занятий",
    aliases: ["условия", "стоимость и условия"],
    limit: 3000,
  },
] as const;

export type TutorProfileField = (typeof TUTOR_PROFILE_FIELDS)[number]["key"];
export type TutorProfile = Readonly<Record<TutorProfileField, string>>;
export const TUTOR_IMPORT_MAX_BYTES = 64 * 1024;

export function hasUnsupportedProfileCharacters(value: string) {
  return /\p{Cc}/u.test(value.replace(/[\n\r\t]/gu, ""));
}

type SnapshotFacts = {
  subject: string;
  ads: ReadonlyArray<{ attributes?: Record<string, string> }>;
};

export function prefillTutorProfile(snapshot: SnapshotFacts | null): TutorProfile {
  const subject = snapshot?.subject?.trim() || "";
  const formats = new Set(
    snapshot?.ads.flatMap(({ attributes }) =>
      Object.entries(attributes || {})
        .filter(([name]) => /^(формат занятий|формат обучения)$/iu.test(name.trim()))
        .map(([, value]) => value.trim())
        .filter(Boolean),
    ),
  );
  const format = formats.size === 1 ? [...formats][0] : "";
  return {
    subject: subject.length <= 500 ? subject : "",
    formats: format.length <= 1500 ? format : "",
    cases: "",
    geography: "",
    terms: "",
  };
}

function tableRows(input: string, separator: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let state: "open" | "quoted" | "closed" = "open";
  function finishCell() {
    row.push(value);
    value = "";
    state = "open";
  }
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (state === "quoted") {
      if (char !== '"') value += char;
      else if (input[i + 1] === '"') {
        value += '"';
        i++;
      } else state = "closed";
    } else if (char === separator) {
      finishCell();
    } else if (char === "\n") {
      finishCell();
      rows.push(row);
      row = [];
    } else if (char === '"' && state === "open" && !value) {
      state = "quoted";
    } else if (state === "open" && char !== '"') {
      value += char;
    } else {
      throw new Error("Проверьте кавычки в таблице.");
    }
  }
  if (state === "quoted") throw new Error("Закройте кавычки в последней ячейке таблицы.");
  finishCell();
  rows.push(row);
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

function textRows(input: string) {
  const rows: string[][] = [];
  for (const line of input.split("\n")) {
    const match = /^([^:]{1,60}):(.*)$/u.exec(line);
    if (match && (getField(match[1]) || !rows.length)) {
      rows.push([match[1], match[2]]);
    } else if (rows.length) {
      rows[rows.length - 1][1] += "\n" + line;
    } else if (line.trim()) {
      throw new Error("Начните строку с названия поля и двоеточия, например «Предмет: …».");
    }
  }
  return rows;
}

function getField(label: string) {
  const normalized = label.trim().toLocaleLowerCase("ru-RU");
  return TUTOR_PROFILE_FIELDS.find((field) =>
    [field.key, field.label.toLocaleLowerCase("ru-RU"), ...field.aliases].includes(normalized),
  );
}

export function parseTutorProfileImport(filename: string, contents: string): Partial<TutorProfile> {
  const input = contents.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n");
  if (new TextEncoder().encode(input).byteLength > TUTOR_IMPORT_MAX_BYTES)
    throw new Error("Размер файла должен быть до 64 КБ.");
  if (hasUnsupportedProfileCharacters(input))
    throw new Error("Используйте обычный текст в кодировке UTF-8.");

  const extension = filename.split(".").pop()?.toLowerCase();
  let rows: string[][];
  if (extension === "txt") rows = textRows(input);
  else if (extension === "tsv") rows = tableRows(input, "\t");
  else if (extension === "csv") {
    const firstLine = input.trimStart().split("\n", 1)[0];
    const separator = firstLine.match(/^\s*(?:"[^"]+"|[^,;]+?)\s*([,;])/u)?.[1] ?? ",";
    rows = tableRows(input, separator);
  } else throw new Error("Выберите файл TXT, CSV или TSV.");

  if (
    extension !== "txt" &&
    rows[0]?.[0].trim().toLowerCase() === "поле" &&
    rows[0]?.[1]?.trim().toLowerCase() === "значение"
  )
    rows.shift();
  const result: Partial<Record<TutorProfileField, string>> = {};
  for (const row of rows) {
    if (row.length !== 2) throw new Error("В каждой строке нужны два столбца — поле и значение.");
    const field = getField(row[0]);
    if (!field) throw new Error("В файле есть неизвестное поле. Проверьте названия полей.");
    if (Object.hasOwn(result, field.key)) throw new Error(`Поле «${field.label}» повторяется.`);
    const value = row[1].trim();
    if (value.length > field.limit)
      throw new Error(`Поле «${field.label}» превышает ${field.limit} знаков.`);
    result[field.key] = value;
  }
  const nonEmpty = Object.fromEntries(Object.entries(result).filter(([, value]) => value));
  if (!Object.keys(nonEmpty).length) throw new Error("В файле нет заполненных полей.");
  return nonEmpty;
}
