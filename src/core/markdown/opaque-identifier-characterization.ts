import { DOMParser, Node, XMLSerializer, type Element } from "@xmldom/xmldom";
import { sha256 } from "./markdown-storage-profile.js";

export const opaqueIdentifierProbeSchemaVersion = "miku-confluence.opaque-identifier-probe/v1" as const;
const serializer = new XMLSerializer();

/**
 * A local-only candidate for one table `ac:local-id` characterization run.
 * It is deliberately not an update plan and is not accepted by any public
 * CLI or runtime apply path.
 */
export interface TableAcLocalIdProbe {
  readonly schemaVersion: typeof opaqueIdentifierProbeSchemaVersion;
  readonly probeClass: "table-ac-local-id";
  readonly candidateStorage: string;
  readonly expected: {
    readonly attribute: "ac:local-id";
    readonly normalization: "xml-serializer-exact/v1";
    readonly storageFragmentSha256: string;
    readonly storagePath: string;
    readonly value: string;
  };
}

export type OpaqueIdentifierCharacterizationOutcome =
  | "fragment-relocated-or-duplicated"
  | "identifier-dropped"
  | "identifier-regenerated"
  | "preserved-byte-identical"
  | "preserved-semantically-normalized"
  | "unresolved";

export interface TableAcLocalIdCharacterization {
  readonly acceptedStorageSha256: string;
  readonly candidateStorageSha256: string;
  readonly outcome: OpaqueIdentifierCharacterizationOutcome;
  readonly probeClass: "table-ac-local-id";
  readonly reason: string;
  readonly schemaVersion: typeof opaqueIdentifierProbeSchemaVersion;
}

/**
 * Build an append-only, exact table candidate for a future explicitly
 * authorized scratch-page probe. This function is pure and never contacts a
 * Confluence site.
 */
export function prepareTableAcLocalIdProbe(
  baseStorage: string,
  tableStorage: string,
): { readonly ok: true; readonly value: TableAcLocalIdProbe } | { readonly ok: false; readonly reason: string } {
  try {
    const baseRoot = storageRoot(baseStorage);
    const table = singleElementFragment(tableStorage);
    if (table === undefined || table.nodeName.toLowerCase() !== "table") {
      return { ok: false, reason: "The probe fragment must contain exactly one top-level table element." };
    }
    const identifier = table.getAttribute("ac:local-id");
    if (identifier === null || identifier.length === 0) {
      return { ok: false, reason: "The probe table must have one non-empty ac:local-id attribute." };
    }
    const serialized = serializer.serializeToString(table);
    const candidateStorage = `${baseStorage}${serialized}`;
    const candidateRoot = storageRoot(candidateStorage);
    const storagePath = `$.children[${baseRoot.childNodes.length}]`;
    const candidateTable = elementAtStoragePath(candidateRoot, storagePath);
    if (candidateTable === undefined || candidateTable.nodeName.toLowerCase() !== "table" || serializer.serializeToString(candidateTable) !== serialized || candidateTable.getAttribute("ac:local-id") !== identifier) {
      return { ok: false, reason: "The generated probe candidate does not retain the reviewed table at its expected path." };
    }
    return {
      ok: true,
      value: {
        schemaVersion: opaqueIdentifierProbeSchemaVersion,
        probeClass: "table-ac-local-id",
        candidateStorage,
        expected: {
          attribute: "ac:local-id",
          normalization: "xml-serializer-exact/v1",
          storageFragmentSha256: sha256(serialized),
          storagePath,
          value: identifier,
        },
      },
    };
  } catch {
    return { ok: false, reason: "The base Storage or table probe fragment could not be parsed safely." };
  }
}

/**
 * Compare a post-write re-read with one reviewed table identifier candidate.
 * No semantic normalization is allowlisted yet, so any non-exact fragment is
 * unresolved even when the identifier itself still appears unchanged.
 */
export function characterizeTableAcLocalIdProbe(
  probe: TableAcLocalIdProbe,
  acceptedStorage: string,
): TableAcLocalIdCharacterization {
  const candidateStorageSha256 = sha256(probe.candidateStorage);
  const acceptedStorageSha256 = sha256(acceptedStorage);
  const unresolved = (reason: string): TableAcLocalIdCharacterization => result(probe, candidateStorageSha256, acceptedStorageSha256, "unresolved", reason);
  try {
    if (!isValidProbe(probe)) return unresolved("The reviewed table probe is invalid or has been changed.");
    const candidateRoot = storageRoot(probe.candidateStorage);
    const candidate = elementAtStoragePath(candidateRoot, probe.expected.storagePath);
    if (candidate === undefined || serializer.serializeToString(candidate) === "" || sha256(serializer.serializeToString(candidate)) !== probe.expected.storageFragmentSha256 || candidate.getAttribute(probe.expected.attribute) !== probe.expected.value) {
      return unresolved("The reviewed candidate no longer contains the expected table identifier at its fixed path.");
    }

    const acceptedRoot = storageRoot(acceptedStorage);
    const accepted = elementAtStoragePath(acceptedRoot, probe.expected.storagePath);
    const matchingIdentifiers = topLevelElements(acceptedRoot).filter((item) => item.element.nodeName.toLowerCase() === "table" && item.element.getAttribute(probe.expected.attribute) === probe.expected.value);
    if (matchingIdentifiers.length > 1) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The accepted Storage contains more than one top-level table with the reviewed ac:local-id.");
    }
    if (accepted === undefined || accepted.nodeName.toLowerCase() !== "table") {
      return matchingIdentifiers.length === 1
        ? result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The reviewed table identifier occurs at a different top-level Storage path.")
        : result(probe, candidateStorageSha256, acceptedStorageSha256, "identifier-dropped", "The accepted Storage has no table at the reviewed path and no matching ac:local-id.");
    }

    const acceptedIdentifier = accepted.getAttribute(probe.expected.attribute);
    if (acceptedIdentifier === null || acceptedIdentifier.length === 0) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "identifier-dropped", "The accepted table no longer has the reviewed ac:local-id attribute.");
    }
    if (acceptedIdentifier !== probe.expected.value) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "identifier-regenerated", "The accepted table has a different ac:local-id value.");
    }
    const acceptedSerialized = serializer.serializeToString(accepted);
    if (acceptedSerialized !== serializer.serializeToString(candidate)) {
      return unresolved("The table identifier is present, but the fragment differs and no server-normalization comparator is allowlisted.");
    }
    if (matchingIdentifiers.length !== 1) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The reviewed ac:local-id does not occur exactly once in accepted Storage.");
    }
    return result(probe, candidateStorageSha256, acceptedStorageSha256, "preserved-byte-identical", "The accepted table fragment, ac:local-id, path, and multiplicity exactly match the reviewed candidate.");
  } catch {
    return unresolved("The accepted Storage could not be parsed for table ac:local-id characterization.");
  }
}

function result(
  probe: TableAcLocalIdProbe,
  candidateStorageSha256: string,
  acceptedStorageSha256: string,
  outcome: OpaqueIdentifierCharacterizationOutcome,
  reason: string,
): TableAcLocalIdCharacterization {
  return { schemaVersion: probe.schemaVersion, probeClass: probe.probeClass, candidateStorageSha256, acceptedStorageSha256, outcome, reason };
}

function isValidProbe(probe: TableAcLocalIdProbe): boolean {
  return probe.schemaVersion === opaqueIdentifierProbeSchemaVersion
    && probe.probeClass === "table-ac-local-id"
    && probe.expected.attribute === "ac:local-id"
    && probe.expected.normalization === "xml-serializer-exact/v1"
    && /^[a-f0-9]{64}$/u.test(probe.expected.storageFragmentSha256)
    && /^\$\.children\[[0-9]+\]$/u.test(probe.expected.storagePath)
    && probe.expected.value.length > 0;
}

function storageRoot(storage: string): Element {
  const document = new DOMParser({
    locator: false,
    onError(level, message) {
      if (level !== "warning") throw new Error(message);
    },
  }).parseFromString(`<miku-root xmlns:ac="http://atlassian.com/content" xmlns:ri="http://atlassian.com/resource/identifier">${storage}</miku-root>`, "application/xml");
  const root = document.documentElement;
  if (root === null) throw new Error("Missing XML root.");
  return root;
}

function singleElementFragment(storage: string): Element | undefined {
  const root = storageRoot(storage);
  const elements = topLevelElements(root);
  if (elements.length !== 1) return undefined;
  if ([...root.childNodes].some((node) => node.nodeType !== Node.ELEMENT_NODE && (node.nodeValue ?? "").trim().length > 0)) return undefined;
  return elements[0]?.element;
}

function elementAtStoragePath(root: Element, storagePath: string): Element | undefined {
  const index = Number(/^\$\.children\[([0-9]+)\]$/u.exec(storagePath)?.[1]);
  if (!Number.isSafeInteger(index)) return undefined;
  const node = root.childNodes.item(index);
  return node?.nodeType === Node.ELEMENT_NODE ? node as Element : undefined;
}

function topLevelElements(root: Element): readonly { readonly element: Element; readonly path: string }[] {
  const elements: Array<{ readonly element: Element; readonly path: string }> = [];
  for (let index = 0; index < root.childNodes.length; index += 1) {
    const node = root.childNodes.item(index);
    if (node?.nodeType === Node.ELEMENT_NODE) elements.push({ element: node as Element, path: `$.children[${index}]` });
  }
  return elements;
}
