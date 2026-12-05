import { camelId } from "./swift.mjs";

export const kotlinStr = (s) => JSON.stringify(s).replace(/\$/g, "\\$");
export const kotlinName = (s) => camelId(s).replace(/[^A-Za-z0-9_]/g, "_");
export const kotlinConstName = (s) => kotlinName(s)
  .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
  .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
  .toUpperCase();
export const kotlinTypeName = (s) => {
  const name = kotlinName(s);
  return name.charAt(0).toUpperCase() + name.slice(1);
};
export const kotlinLong = (value) => value === undefined ? "null" : `${value}L`;
export const kotlinDouble = (value) => value === undefined ? "null" : `${Number(value)}${Number.isInteger(Number(value)) ? ".0" : ""}`;
export const kotlinNullableString = (value) => value === undefined ? "null" : kotlinStr(value);
export const kotlinNullableBoolean = (value) => value === undefined ? "null" : String(value);
