/**
 * Typed, deliberately small CSS subset for Phase 22.2b-1.
 *
 * These values are evidence from Confluence Storage, not general CSS.  The
 * parser rejects anything that would require CSS cascading or browser-level
 * interpretation.
 */
export type BlockPresentationName = "margin-left" | "text-align";

export interface TypedBlockPresentation {
  readonly name: BlockPresentationName;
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
    if (/[(){}@!"']/u.test(propertyValue) || /\b(?:url|var|calc)\s*\(/iu.test(propertyValue)) return { ok: false, reason: "style declarations may not use functions, URLs, variables, or priority modifiers" };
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

function canonicalDecimal(value: string): string {
  const [integer, fraction = ""] = value.split(".");
  const canonicalInteger = (integer ?? "0").replace(/^0+(?=\d)/u, "") || "0";
  const canonicalFraction = fraction.replace(/0+$/u, "");
  return canonicalFraction.length === 0 ? canonicalInteger : `${canonicalInteger}.${canonicalFraction}`;
}
