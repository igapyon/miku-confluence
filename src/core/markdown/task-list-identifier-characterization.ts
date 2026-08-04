import { DOMParser, Node, XMLSerializer, type Element } from "@xmldom/xmldom";
import { sha256 } from "./markdown-storage-profile.js";

export const taskListIdentifierProbeSchemaVersion = "miku-confluence.task-list-identifier-probe/v1" as const;
const serializer = new XMLSerializer();

export type TaskListIdentifierCharacterizationOutcome =
  | "fragment-relocated-or-duplicated"
  | "identifier-dropped"
  | "identifier-regenerated"
  | "preserved-byte-identical"
  | "preserved-semantically-normalized"
  | "unresolved";

interface TaskIdentifier {
  readonly status: "complete" | "incomplete";
  readonly taskId: string;
  readonly taskUuid: string;
}

interface TaskListSignature {
  readonly taskListId: string;
  readonly tasks: readonly TaskIdentifier[];
}

/**
 * A local-only candidate for one top-level Confluence task-list probe. The
 * task content is protected by fragment-exact comparison; task identities,
 * order, and completion state are also exposed for class-specific diagnosis.
 */
export interface TaskListIdentifierProbe {
  readonly schemaVersion: typeof taskListIdentifierProbeSchemaVersion;
  readonly probeClass: "task-list-identifiers";
  readonly candidateStorage: string;
  readonly expected: {
    readonly attribute: "ac:task-list-id";
    readonly normalization: "xml-serializer-exact/v1";
    readonly storageFragmentSha256: string;
    readonly storagePath: string;
    readonly taskListId: string;
    readonly tasks: readonly TaskIdentifier[];
  };
}

export interface TaskListIdentifierCharacterization {
  readonly acceptedStorageSha256: string;
  readonly candidateStorageSha256: string;
  readonly outcome: TaskListIdentifierCharacterizationOutcome;
  readonly probeClass: "task-list-identifiers";
  readonly reason: string;
  readonly schemaVersion: typeof taskListIdentifierProbeSchemaVersion;
}

/**
 * Build one append-only task-list probe candidate. It accepts a single
 * top-level task list with a unique container ID and one or more unique task
 * ID/UUID pairs. This function is pure and never contacts Confluence.
 */
export function prepareTaskListIdentifierProbe(
  baseStorage: string,
  taskListStorage: string,
): { readonly ok: true; readonly value: TaskListIdentifierProbe } | { readonly ok: false; readonly reason: string } {
  try {
    const baseRoot = storageRoot(baseStorage);
    const taskList = singleElementFragment(taskListStorage);
    if (taskList === undefined || taskList.nodeName.toLowerCase() !== "ac:task-list") {
      return { ok: false, reason: "The probe fragment must contain exactly one top-level ac:task-list element." };
    }
    const signature = taskListSignature(taskList);
    if (signature === undefined) {
      return { ok: false, reason: "The probe task list must have one non-empty container ID and unique complete task ID/UUID/status records." };
    }
    const serialized = serializer.serializeToString(taskList);
    const candidateStorage = baseStorage + serialized;
    const candidateRoot = storageRoot(candidateStorage);
    const storagePath = "$.children[" + baseRoot.childNodes.length + "]";
    const candidate = elementAtStoragePath(candidateRoot, storagePath);
    if (candidate === undefined || candidate.nodeName.toLowerCase() !== "ac:task-list" || serializer.serializeToString(candidate) !== serialized || !sameSignature(taskListSignature(candidate), signature)) {
      return { ok: false, reason: "The generated probe candidate does not retain the reviewed task list at its expected path." };
    }
    return {
      ok: true,
      value: {
        schemaVersion: taskListIdentifierProbeSchemaVersion,
        probeClass: "task-list-identifiers",
        candidateStorage,
        expected: {
          attribute: "ac:task-list-id",
          normalization: "xml-serializer-exact/v1",
          storageFragmentSha256: sha256(serialized),
          storagePath,
          taskListId: signature.taskListId,
          tasks: signature.tasks,
        },
      },
    };
  } catch {
    return { ok: false, reason: "The base Storage or task-list probe fragment could not be parsed safely." };
  }
}

/**
 * Compare a post-write re-read with one reviewed task-list candidate. A
 * different task ID or UUID is regeneration, a missing ID/UUID is loss, and
 * a changed order/status/body remains unresolved until a class-specific
 * server-normalization rule is approved.
 */
export function characterizeTaskListIdentifierProbe(
  probe: TaskListIdentifierProbe,
  acceptedStorage: string,
): TaskListIdentifierCharacterization {
  const candidateStorageSha256 = sha256(probe.candidateStorage);
  const acceptedStorageSha256 = sha256(acceptedStorage);
  const unresolved = (reason: string): TaskListIdentifierCharacterization => result(probe, candidateStorageSha256, acceptedStorageSha256, "unresolved", reason);
  try {
    if (!isValidProbe(probe)) return unresolved("The reviewed task-list probe is invalid or has been changed.");
    const candidateRoot = storageRoot(probe.candidateStorage);
    const candidate = elementAtStoragePath(candidateRoot, probe.expected.storagePath);
    const expected: TaskListSignature = { taskListId: probe.expected.taskListId, tasks: probe.expected.tasks };
    if (candidate === undefined || candidate.nodeName.toLowerCase() !== "ac:task-list" || sha256(serializer.serializeToString(candidate)) !== probe.expected.storageFragmentSha256 || !sameSignature(taskListSignature(candidate), expected)) {
      return unresolved("The reviewed candidate no longer contains the expected task list at its fixed path.");
    }

    const acceptedRoot = storageRoot(acceptedStorage);
    const accepted = elementAtStoragePath(acceptedRoot, probe.expected.storagePath);
    const matchingTaskLists = topLevelElements(acceptedRoot)
      .filter((item) => item.element.nodeName.toLowerCase() === "ac:task-list" && item.element.getAttribute(probe.expected.attribute) === probe.expected.taskListId);
    if (matchingTaskLists.length > 1) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The accepted Storage contains more than one top-level task list with the reviewed container ID.");
    }
    if (accepted === undefined || accepted.nodeName.toLowerCase() !== "ac:task-list") {
      return matchingTaskLists.length === 1
        ? result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The reviewed task-list container ID occurs at a different top-level Storage path.")
        : result(probe, candidateStorageSha256, acceptedStorageSha256, "identifier-dropped", "The accepted Storage has no task list at the reviewed path and no matching container ID.");
    }

    const acceptedListId = accepted.getAttribute(probe.expected.attribute);
    if (acceptedListId === null || acceptedListId.length === 0) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "identifier-dropped", "The accepted task list no longer has the reviewed container ID.");
    }
    if (acceptedListId !== probe.expected.taskListId) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "identifier-regenerated", "The accepted task list has a different container ID.");
    }

    const acceptedTasks = taskRecords(accepted);
    if (acceptedTasks === undefined) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "identifier-dropped", "The accepted task list no longer has complete task ID/UUID/status records.");
    }
    if (hasDuplicateTaskIdentity(acceptedTasks)) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The accepted task list duplicates one reviewed task ID or UUID.");
    }
    if (acceptedTasks.length !== probe.expected.tasks.length) {
      return unresolved("The accepted task-list item count differs and no merge or normalization rule is allowlisted.");
    }
    if (!sameTaskIdentitySet(acceptedTasks, probe.expected.tasks)) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "identifier-regenerated", "The accepted task list has a different task ID or UUID.");
    }
    for (let index = 0; index < probe.expected.tasks.length; index += 1) {
      const expectedTask = probe.expected.tasks[index];
      const acceptedTask = acceptedTasks[index];
      if (expectedTask === undefined || acceptedTask === undefined) return unresolved("The accepted task-list item sequence could not be compared safely.");
      if (acceptedTask.taskId !== expectedTask.taskId || acceptedTask.taskUuid !== expectedTask.taskUuid) {
        return result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The accepted task list has the reviewed identities but a different task order.");
      }
      if (acceptedTask.status !== expectedTask.status) {
        return unresolved("The accepted task completion state differs and no server-normalization rule is allowlisted.");
      }
    }
    const acceptedSerialized = serializer.serializeToString(accepted);
    if (acceptedSerialized !== serializer.serializeToString(candidate)) {
      return unresolved("The task identities, order, and completion state match, but the fragment differs and no server-normalization comparator is allowlisted.");
    }
    if (matchingTaskLists.length !== 1) {
      return result(probe, candidateStorageSha256, acceptedStorageSha256, "fragment-relocated-or-duplicated", "The reviewed task-list container ID does not occur exactly once in accepted Storage.");
    }
    return result(probe, candidateStorageSha256, acceptedStorageSha256, "preserved-byte-identical", "The accepted task list, container/task identifiers, order, completion state, path, and multiplicity exactly match the reviewed candidate.");
  } catch {
    return unresolved("The accepted Storage could not be parsed for task-list identifier characterization.");
  }
}

function result(
  probe: TaskListIdentifierProbe,
  candidateStorageSha256: string,
  acceptedStorageSha256: string,
  outcome: TaskListIdentifierCharacterizationOutcome,
  reason: string,
): TaskListIdentifierCharacterization {
  return { schemaVersion: probe.schemaVersion, probeClass: probe.probeClass, candidateStorageSha256, acceptedStorageSha256, outcome, reason };
}

function isValidProbe(probe: TaskListIdentifierProbe): boolean {
  const expected = probe.expected;
  return probe.schemaVersion === taskListIdentifierProbeSchemaVersion
    && probe.probeClass === "task-list-identifiers"
    && expected.attribute === "ac:task-list-id"
    && expected.normalization === "xml-serializer-exact/v1"
    && /^[a-f0-9]{64}$/u.test(expected.storageFragmentSha256)
    && /^\$\.children\[[0-9]+\]$/u.test(expected.storagePath)
    && expected.taskListId.length > 0
    && expected.tasks.length > 0
    && !hasDuplicateTaskIdentity(expected.tasks)
    && expected.tasks.every(isTaskIdentifier);
}

function taskListSignature(element: Element): TaskListSignature | undefined {
  const taskListId = element.getAttribute("ac:task-list-id");
  if (taskListId === null || taskListId.length === 0) return undefined;
  const tasks = taskRecords(element);
  if (tasks === undefined || tasks.length === 0 || hasDuplicateTaskIdentity(tasks)) return undefined;
  return { taskListId, tasks };
}

function taskRecords(element: Element): readonly TaskIdentifier[] | undefined {
  const tasks = directElements(element).filter((child) => child.nodeName.toLowerCase() === "ac:task");
  if (tasks.length === 0) return undefined;
  const values: TaskIdentifier[] = [];
  for (const task of tasks) {
    const taskId = directText(task, "ac:task-id");
    const taskUuid = directText(task, "ac:task-uuid");
    const status = directText(task, "ac:task-status");
    const body = directText(task, "ac:task-body");
    if (taskId === undefined || taskUuid === undefined || body === undefined || (status !== "complete" && status !== "incomplete")) return undefined;
    values.push({ taskId, taskUuid, status });
  }
  return values;
}

function directText(element: Element, nodeName: string): string | undefined {
  const matches = directElements(element).filter((child) => child.nodeName.toLowerCase() === nodeName);
  if (matches.length !== 1) return undefined;
  const value = matches[0]?.textContent;
  return value === null || value === undefined || value.length === 0 ? undefined : value;
}

function hasDuplicateTaskIdentity(tasks: readonly TaskIdentifier[]): boolean {
  const taskIds = new Set<string>();
  const taskUuids = new Set<string>();
  for (const task of tasks) {
    if (taskIds.has(task.taskId) || taskUuids.has(task.taskUuid)) return true;
    taskIds.add(task.taskId);
    taskUuids.add(task.taskUuid);
  }
  return false;
}

function sameTaskIdentitySet(left: readonly TaskIdentifier[], right: readonly TaskIdentifier[]): boolean {
  const rightIdentities = new Set(right.map((task) => task.taskId + "\u0000" + task.taskUuid));
  return left.every((task) => rightIdentities.has(task.taskId + "\u0000" + task.taskUuid));
}

function isTaskIdentifier(value: TaskIdentifier): boolean {
  return value.taskId.length > 0 && value.taskUuid.length > 0 && (value.status === "complete" || value.status === "incomplete");
}

function sameSignature(left: TaskListSignature | undefined, right: TaskListSignature): boolean {
  return left !== undefined
    && left.taskListId === right.taskListId
    && left.tasks.length === right.tasks.length
    && left.tasks.every((task, index) => task.taskId === right.tasks[index]?.taskId && task.taskUuid === right.tasks[index]?.taskUuid && task.status === right.tasks[index]?.status);
}

function storageRoot(storage: string): Element {
  const document = new DOMParser({
    locator: false,
    onError(level, message) {
      if (level !== "warning") throw new Error(message);
    },
  }).parseFromString("<miku-root xmlns:ac=\"http://atlassian.com/content\" xmlns:ri=\"http://atlassian.com/resource/identifier\">" + storage + "</miku-root>", "application/xml");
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
    if (node?.nodeType === Node.ELEMENT_NODE) elements.push({ element: node as Element, path: "$.children[" + index + "]" });
  }
  return elements;
}

function directElements(element: Element): readonly Element[] {
  const values: Element[] = [];
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes.item(index);
    if (child?.nodeType === Node.ELEMENT_NODE) values.push(child as Element);
  }
  return values;
}
