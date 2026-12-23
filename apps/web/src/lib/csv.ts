const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function escapeCsv(value: unknown): string {
  let str = String(value ?? "");
  if (FORMULA_PREFIX.test(str)) str = `'${str}`;
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers.map(escapeCsv).join(","), ...rows.map((row) => row.map(escapeCsv).join(","))].join("\n");
}
