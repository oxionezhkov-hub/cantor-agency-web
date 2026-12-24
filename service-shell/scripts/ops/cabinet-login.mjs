const letters = Object.fromEntries(
  [..."абвгдеёжзийклмнопрстуфхцчшщъыьэюя"].map((letter, i) => [
    letter,
    [
      "a",
      "b",
      "v",
      "g",
      "d",
      "e",
      "yo",
      "zh",
      "z",
      "i",
      "y",
      "k",
      "l",
      "m",
      "n",
      "o",
      "p",
      "r",
      "s",
      "t",
      "u",
      "f",
      "kh",
      "ts",
      "ch",
      "sh",
      "shch",
      "",
      "y",
      "",
      "e",
      "yu",
      "ya",
    ][i],
  ]),
);

function part(value) {
  if (typeof value !== "string" || !/^[a-zа-яё]+(?:[ -][a-zа-яё]+)*$/iu.test(value.trim()))
    return "";
  return value
    .trim()
    .toLowerCase()
    .replace(/[а-яё]/gu, (letter) => letters[letter])
    .replaceAll(" ", "-");
}

export function cabinetLogin(surname, name) {
  const last = part(surname);
  const first = part(name);
  if (!last || !first || last.length + first.length > 63) return null;
  return last + "-" + first;
}
