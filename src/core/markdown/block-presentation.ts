/**
 * Typed, deliberately small CSS subset for Phase 22.2b.
 *
 * These values are evidence from Confluence Storage, not general CSS.  The
 * parser rejects anything that would require CSS cascading or browser-level
 * interpretation.
 */
export type BlockPresentationName = "margin-left" | "text-align";

export type InlinePresentationName = "background-color" | "color" | "data-font-size" | "font-size";

export interface TypedBlockPresentation {
  readonly name: BlockPresentationName;
  readonly value: string;
}

export interface TypedInlinePresentation {
  readonly name: InlinePresentationName;
  readonly value: string;
}

export interface StyleDeclaration {
  readonly name: string;
  readonly value: string;
}

export type StyleParseResult =
  | { readonly ok: true; readonly declarations: readonly StyleDeclaration[] }
  | { readonly ok: false; readonly reason: string };

export function parseBlockPresentation(name: string, value: string): { readonly ok: true; readonly value: TypedBlockPresentation } | { readonly ok: false; readonly reason: string } {
  if (name === "text-align") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "left" || normalized === "center" || normalized === "right" || normalized === "justify") {
      return { ok: true, value: { name, value: normalized } };
    }
    return { ok: false, reason: "text-align must be one of left, center, right, or justify" };
  }
  if (name === "margin-left") {
    const match = /^([0-9]+(?:\.[0-9]+)?)px$/u.exec(value.trim().toLowerCase());
    if (match?.[1] === undefined) return { ok: false, reason: "margin-left must be a non-negative px value" };
    const numeric = Number(match[1]);
    if (!Number.isFinite(numeric) || numeric > 10000) return { ok: false, reason: "margin-left is outside the supported range" };
    return { ok: true, value: { name, value: `${canonicalDecimal(match[1])}px` } };
  }
  return { ok: false, reason: "the presentation attribute is not block-rescuable in Phase 22.2b-1" };
}

/**
 * Parse values that can be restored only at a digest-bound, exact inline
 * range. This deliberately does not implement general CSS.
 */
export function parseInlinePresentation(name: string, value: string): { readonly ok: true; readonly value: TypedInlinePresentation } | { readonly ok: false; readonly reason: string } {
  if (name === "color" || name === "background-color") {
    const parsed = parseColor(value);
    return parsed.ok ? { ok: true, value: { name, value: parsed.value } } : parsed;
  }
  if (name === "font-size") {
    const match = /^([0-9]+(?:\.[0-9]+)?)px$/u.exec(value.trim().toLowerCase());
    if (match?.[1] === undefined) return { ok: false, reason: "font-size must be a non-negative px value" };
    const numeric = Number(match[1]);
    if (!Number.isFinite(numeric) || numeric === 0 || numeric > 1000) return { ok: false, reason: "font-size is outside the supported range" };
    return { ok: true, value: { name, value: `${canonicalDecimal(match[1])}px` } };
  }
  if (name === "data-font-size") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "small" || normalized === "medium" || normalized === "large" || normalized === "x-large" || normalized === "xx-large") {
      return { ok: true, value: { name, value: normalized } };
    }
    return { ok: false, reason: "data-font-size must be one of small, medium, large, x-large, or xx-large" };
  }
  return { ok: false, reason: "the presentation attribute is not inline-rescuable in Phase 22.2b-2" };
}

/** Parse a conservative declaration list; CSS functions, comments, and duplicate properties are rejected. */
export function parseConservativeStyle(value: string): StyleParseResult {
  const declarations: StyleDeclaration[] = [];
  const names = new Set<string>();
  for (const raw of value.split(";")) {
    const declaration = raw.trim();
    if (declaration.length === 0) continue;
    const separator = declaration.indexOf(":");
    if (separator < 1 || separator !== declaration.lastIndexOf(":")) return { ok: false, reason: "style declarations must contain one property and one value" };
    const name = declaration.slice(0, separator).trim().toLowerCase();
    const propertyValue = declaration.slice(separator + 1).trim();
    if (!/^[a-z][a-z-]*$/u.test(name) || propertyValue.length === 0) return { ok: false, reason: "style declarations use an unsupported property grammar" };
    if (/[{}@!"']/u.test(propertyValue) || /\b(?:url|var|calc)\s*\(/iu.test(propertyValue) || (/[()]/u.test(propertyValue) && !isStrictRgb(propertyValue))) return { ok: false, reason: "style declarations may not use functions, URLs, variables, or priority modifiers" };
    if (names.has(name)) return { ok: false, reason: `style repeats ${name}` };
    names.add(name);
    declarations.push({ name, value: propertyValue });
  }
  return { ok: true, declarations };
}

export function canonicalBlockStyle(items: readonly TypedBlockPresentation[]): string {
  return [...items]
    .sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
    .map((item) => `${item.name}: ${item.value};`)
    .join(" ");
}

export function canonicalInlineStyle(items: readonly TypedInlinePresentation[]): string {
  return [...items]
    .filter((item) => item.name !== "data-font-size")
    .sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
    .map((item) => `${item.name}: ${item.value};`)
    .join(" ");
}

function parseColor(value: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: string } {
  const normalized = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/u.test(normalized) || /^#[0-9a-f]{3}$/u.test(normalized)) return { ok: true, value: normalized };
  const match = /^rgb\(\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*\)$/u.exec(normalized);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return { ok: false, reason: "color must be a hexadecimal color or an rgb() triplet" };
  const channels = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (channels.some((channel) => !Number.isSafeInteger(channel) || channel < 0 || channel > 255)) return { ok: false, reason: "rgb() channels must be between 0 and 255" };
  return { ok: true, value: `rgb(${channels.join(", ")})` };
}

function isStrictRgb(value: string): boolean {
  return /^rgb\(\s*[0-9]{1,3}\s*,\s*[0-9]{1,3}\s*,\s*[0-9]{1,3}\s*\)$/iu.test(value);
}

function canonicalDecimal(value: string): string {
  const [integer, fraction = ""] = value.split(".");
  const canonicalInteger = (integer ?? "0").replace(/^0+(?=\d)/u, "") || "0";
  const canonicalFraction = fraction.replace(/0+$/u, "");
  return canonicalFraction.length === 0 ? canonicalInteger : `${canonicalInteger}.${canonicalFraction}`;
}
