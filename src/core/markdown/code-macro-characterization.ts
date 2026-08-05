import { DOMParser, Node, XMLSerializer, type Element } from "@xmldom/xmldom";
import { sha256 } from "./markdown-storage-profile.js";

export const codeMacroProbeSchemaVersion = "miku-confluence.code-macro-probe/v1" as const;
const serializer = new XMLSerializer();

const languageAliases: Readonly<Record<string, string>> = {
  bash: "bash",
  c: "c",
  "c#": "csharp",
  cpp: "cpp",
  csharp: "csharp",
  css: "css",
  diff: "diff",
  html: "html/xml",
  java: "java",
  javascript: "javascript",
  js: "javascript",
  json: "javascript",
  py: "python",
  python: "python",
  ruby: "ruby",
  scala: "scala",
  sh: "bash",
  shell: "bash",
  sql: "sql",
  ts: "javascript",
  typescript: "javascript",
  xml: "html/xml",
};

export type CodeMacroCharacterizationOutcome =
  | "fragment-relocated-or-duplicated"
  | "language-normalized"
  | "macro-rewritten"
  | "preserved-byte-identical"
  | "preserved-semantically-normalized"
  | "unresolved";

interface CodeMacroSignature {
  readonly code: string;
  readonly language: string;
}

export interface CodeMacroProbe {
  readonly schemaVersion: typeof codeMacroProbeSchemaVersion;
  readonly probeClass: "code-macro";
  readonly candidateStorage: string;
  readonly expected: {
    readonly language: string;
    readonly macroName: "code";
    readonly normalization: "xml-serializer-exact/v1";
    readonly sourceLanguage: string;
    readonly storageFragmentSha256: string;
    readonly storagePath: string;
    readonly codeSha256: string;
  };
}

export interface CodeMacroCharacterization {
  readonly acceptedStorageSha256: string;
  readonly candidateStorageSha256: string;
  readonly outcome: CodeMacroCharacterizationOutcome;
  readonly probeClass: "code-macro";
  readonly reason: string;
  readonly schemaVersion: typeof codeMacroProbeSchemaVersion;
}

/**
 * Build a single append-only Code Block macro candidate. This is a local
 * characterization artifact only; it neither enables article conversion nor
 * contacts Confluence.
 */
export function prepareCodeMacroProbe(
  baseStorage: string,
  sourceLanguage: string,
  code: string,
): { readonly ok: true; readonly value: CodeMacroProbe } | { readonly ok: false; readonly reason: string } {
  const language = codeMacroLanguage(sourceLanguage);
  if (language === undefined) return { ok: false, reason: "The Markdown code language is not in the proposed Code Block macro mapping." };
  if (code.length === 0 || code.includes("\0")) return { ok: false, reason: "The Code Block macro body must be non-empty text without NUL." };
  try {
    const baseRoot = storageRoot(baseStorage);
    const fragment = `<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">${language}</ac:parameter><ac:plain-text-body><![CDATA[${cdata(code)}]]></ac:plain-text-body></ac:structured-macro>`;
    const macro = singleElementFragment(fragment);
    const signature = macro === undefined ? undefined : signatureFor(macro);
    if (macro === undefined || signature === undefined || signature.language !== language || signature.code !== code) return { ok: false, reason: "The generated Code Block macro is not a complete plain-text code candidate." };
    const serialized = serializer.serializeToString(macro);
    const candidateStorage = baseStorage + serialized;
    const candidate = elementAtStoragePath(storageRoot(candidateStorage), `$.children[${baseRoot.childNodes.length}]`);
    if (candidate === undefined || serializer.serializeToString(candidate) !== serialized || !sameSignature(signatureFor(candidate), signature)) {
      return { ok: false, reason: "The generated Code Block macro candidate did not retain its reviewed structure." };
    }
    return {
      ok: true,
      value: {
        schemaVersion: codeMacroProbeSchemaVersion,
        probeClass: "code-macro",
        candidateStorage,
        expected: {
          macroName: "code",
          sourceLanguage: sourceLanguage.toLowerCase(),
          language,
          codeSha256: sha256(code),
          normalization: "xml-serializer-exact/v1",
          storageFragmentSha256: sha256(serialized),
          storagePath: `$.children[${baseRoot.childNodes.length}]`,
        },
      },
    };
  } catch {
    return { ok: false, reason: "The base Storage or Code Block macro candidate could not be parsed safely." };
  }
}

/**
 * Classify one independent post-write re-read. Until a separately approved
 * live probe establishes a normalization rule, only exact serialization is a
 * preserving outcome.
 */
export function characterizeCodeMacroProbe(probe: CodeMacroProbe, acceptedStorage: string): CodeMacroCharacterization {
  const candidateStorageSha256 = sha256(probe.candidateStorage);
  const acceptedStorageSha256 = sha256(acceptedStorage);
  const unresolved = (reason: string): CodeMacroCharacterization => result(probe, candidateStorageSha256, acceptedStorageSha256, "unresolved", reason);
  try {
    if (!validProbe(probe)) return unresolved("The reviewed Code Block macro probe is invalid or has changed.");
    const expected: CodeMacroSignature = { language: probe.expected.language, code: codeFromProbe(probe) };
    if (expected.code.length === 0) return unresolved("The reviewed Code Block macro probe has no recoverable code body.");
    const candidate = elementAtStoragePath(storageRoot(probe.candidateStorage), probe.expected.storagePath);
    if (candidate === undefined || sha256(serializer.serializeToString(candidate)) !== probe.expected.storageFragmentSha256 || !sameSignature(signatureFor(candidate), expected)) {
      return unresolved("The reviewed candidate no longer contains the expected Code Block macro at its fixed path.");
    }
    const acceptedRoot = storageRoot(acceptedStorage);
    const accepted = elementAtStoragePath(acceptedRoot, probe.expected.storagePath);
    const matching = topLevelElements(acceptedRoot).filter((item) => signatureFor(item.element)?.code === expected.code);
    if (matching.length > 1) return result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The accepted Storage contains more than one matching Code Block macro.");
    if (accepted === undefined) return matching.length === 1
      ? result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The accepted Code Block macro occurs at a different top-level path.")
      : result(probe, candidateStorageSha256, acceptedStorageSha256, "macro-rewritten", "The accepted Storage has no Code Block macro at the reviewed path.");
    const acceptedSignature = signatureFor(accepted);
    if (acceptedSignature === undefined) return result(probe, candidateStorageSha256, acceptedStorageSha256, "macro-rewritten", "The accepted Storage rewrote the reviewed Code Block macro structure.");
    if (acceptedSignature.code !== expected.code) return unresolved("The accepted Code Block macro body differs and no rewrite rule is allowlisted.");
    if (acceptedSignature.language !== expected.language) return result(probe, candidateStorageSha256, acceptedStorageSha256, "language-normalized", "The accepted Code Block macro changed the reviewed language parameter.");
    if (serializer.serializeToString(accepted) !== serializer.serializeToString(candidate)) return result(probe, candidateStorageSha256, acceptedStorageSha256, "preserved-semantically-normalized", "The Code Block macro semantics match but serialization differs; no normalization rule is allowlisted.");
    if (matching.length !== 1) return result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The reviewed Code Block macro does not occur exactly once in accepted Storage.");
    return result(probe, candidateStorageSha256, acceptedStorageSha256, "preserved-byte-identical", "The accepted Code Block macro retains its name, language, plain-text body, path, multiplicity, and exact serialization.");
  } catch {
    return unresolved("The accepted Storage could not be parsed for Code Block macro characterization.");
  }
}

export function codeMacroLanguage(sourceLanguage: string): string | undefined {
  return languageAliases[sourceLanguage.trim().toLowerCase()];
}

function validProbe(probe: CodeMacroProbe): boolean {
  const expected = probe.expected;
  return probe.schemaVersion === codeMacroProbeSchemaVersion
    && probe.probeClass === "code-macro"
    && expected.macroName === "code"
    && expected.normalization === "xml-serializer-exact/v1"
    && /^[a-f0-9]{64}$/u.test(expected.codeSha256)
    && /^[a-f0-9]{64}$/u.test(expected.storageFragmentSha256)
    && /^\$\.children\[[0-9]+\]$/u.test(expected.storagePath)
    && codeMacroLanguage(expected.sourceLanguage) === expected.language;
}

function codeFromProbe(probe: CodeMacroProbe): string {
  const candidate = elementAtStoragePath(storageRoot(probe.candidateStorage), probe.expected.storagePath);
  const signature = candidate === undefined ? undefined : signatureFor(candidate);
  return signature?.code ?? "";
}

function signatureFor(element: Element): CodeMacroSignature | undefined {
  if (element.nodeName.toLowerCase() !== "ac:structured-macro" || element.getAttribute("ac:name") !== "code") return undefined;
  const children = directElements(element);
  const language = children.filter((child) => child.nodeName.toLowerCase() === "ac:parameter" && child.getAttribute("ac:name") === "language");
  const body = children.filter((child) => child.nodeName.toLowerCase() === "ac:plain-text-body");
  if (language.length !== 1 || body.length !== 1) return undefined;
  const languageValue = language[0]?.textContent;
  const code = body[0]?.textContent;
  if (languageValue === null || languageValue === undefined || languageValue.length === 0 || code === null || code === undefined || code.length === 0) return undefined;
  return { language: languageValue, code };
}

function cdata(value: string): string {
  return value.replace(/\]\]>/gu, "]]]]><![CDATA[>");
}

function result(probe: CodeMacroProbe, candidateStorageSha256: string, acceptedStorageSha256: string, outcome: CodeMacroCharacterizationOutcome, reason: string): CodeMacroCharacterization {
  return { schemaVersion: probe.schemaVersion, probeClass: probe.probeClass, candidateStorageSha256, acceptedStorageSha256, outcome, reason };
}

function sameSignature(left: CodeMacroSignature | undefined, right: CodeMacroSignature): boolean {
  return left !== undefined && left.language === right.language && left.code === right.code;
}

function storageRoot(storage: string): Element {
  const document = new DOMParser({ locator: false, onError(level, message) { if (level !== "warning") throw new Error(message); } })
    .parseFromString(`<miku-root xmlns:ac="http://atlassian.com/content">${storage}</miku-root>`, "application/xml");
  const root = document.documentElement;
  if (root === null) throw new Error("Missing XML root.");
  return root;
}

function singleElementFragment(storage: string): Element | undefined {
  const root = storageRoot(storage);
  const elements = topLevelElements(root);
  if (elements.length !== 1 || [...root.childNodes].some((node) => node.nodeType !== Node.ELEMENT_NODE && (node.nodeValue ?? "").trim().length > 0)) return undefined;
  return elements[0]?.element;
}

function elementAtStoragePath(root: Element, storagePath: string): Element | undefined {
  const index = Number(/^\$\.children\[([0-9]+)\]$/u.exec(storagePath)?.[1]);
  const node = root.childNodes.item(index);
  return node?.nodeType === Node.ELEMENT_NODE ? node as Element : undefined;
}

function topLevelElements(root: Element): readonly { readonly element: Element; readonly path: string }[] {
  const values: Array<{ readonly element: Element; readonly path: string }> = [];
  for (let index = 0; index < root.childNodes.length; index += 1) {
    const node = root.childNodes.item(index);
    if (node?.nodeType === Node.ELEMENT_NODE) values.push({ element: node as Element, path: `$.children[${index}]` });
  }
  return values;
}

function directElements(element: Element): readonly Element[] {
  const values: Element[] = [];
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes.item(index);
    if (child?.nodeType === Node.ELEMENT_NODE) values.push(child as Element);
  }
  return values;
}
