import { stringify } from "lossless-json";

export function stringifyJson(value: unknown): string {
  const serialized = stringify(value, undefined, 2);
  if (serialized === undefined) throw new Error("A JSON output value is required.");
  return serialized;
}
