import type { JsonObject, WorkflowDefinition } from "./types.js";

const limitsSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    maxPages: { type: "integer", minimum: 1, maximum: 10000, default: 1000 },
    maxAttachments: { type: "integer", minimum: 1, maximum: 50000, default: 5000 },
    maxAttachmentBytes: { type: "integer", minimum: 1, maximum: 1073741824, default: 104857600 },
    maxTotalAttachmentBytes: { type: "integer", minimum: 1, maximum: 10737418240, default: 1073741824 },
    maxApiRequests: { type: "integer", minimum: 1, maximum: 100000, default: 10000 },
    maxCollectionPages: { type: "integer", minimum: 1, maximum: 10000, default: 1000 },
    requestTimeoutMs: { type: "integer", minimum: 1, maximum: 300000, default: 30000 },
    downloadTimeoutMs: { type: "integer", minimum: 1, maximum: 1800000, default: 120000 },
  },
} as const satisfies JsonObject;

export const workflowDefinitions = [
  {
    name: "article.apply-confluence-create",
    description: "Create one reviewed Markdown article and its reviewed image attachments after immutable-plan digest confirmation, CREATE+UPDATE authorization, and postcondition re-reads.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["planDirectory", "expectedPlanDigest", "attemptDirectory", "articleMarkdownPath"],
      properties: {
        planDirectory: { type: "string", minLength: 1 },
        expectedPlanDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
        attemptDirectory: { type: "string", minLength: 1 },
        articleMarkdownPath: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "article.prepare-confluence-create",
    description: "Prepare an offline immutable, opt-in Markdown article create plan without contacting Confluence.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["spaceId", "parentPageId", "articleMarkdownPath", "outputDirectory"],
      properties: {
        spaceId: { type: "string", pattern: "^[0-9]+$" },
        parentPageId: { type: "string", pattern: "^[0-9]+$" },
        articleMarkdownPath: { type: "string", minLength: 1 },
        outputDirectory: { type: "string", minLength: 1 },
        expectedArticleMarkdownSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
      },
    },
  },
  {
    name: "snapshot.apply-import",
    description: "Create a reviewed complete Storage snapshot subtree after digest confirmation and per-page postcondition re-reads.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["planDirectory", "expectedPlanDigest", "attemptDirectory"],
      properties: {
        planDirectory: { type: "string", minLength: 1 },
        expectedPlanDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
        attemptDirectory: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "snapshot.prepare-import",
    description: "Prepare an offline immutable create-only import plan from one complete Confluence Storage snapshot.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["snapshotDirectory", "sourceRootPageId", "targetSpaceId", "targetParentPageId", "outputDirectory"],
      properties: {
        snapshotDirectory: { type: "string", minLength: 1 },
        sourceRootPageId: { type: "string", pattern: "^[0-9]+$" },
        targetSpaceId: { type: "string", pattern: "^[0-9]+$" },
        targetParentPageId: { type: "string", pattern: "^[0-9]+$" },
        outputDirectory: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "page.export-subtree",
    description: "Export one root page and its page descendants as a Confluence REST API v2 filesystem snapshot.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["rootPageId", "outputDirectory"],
      properties: {
        rootPageId: { type: "string", pattern: "^[0-9]+$" },
        outputDirectory: { type: "string", minLength: 1 },
        maxDepth: { type: "integer", minimum: 0, maximum: 1000, default: 100 },
        includeAttachments: { type: "boolean", default: false },
        limits: limitsSchema,
      },
    },
  },
  {
    name: "page.apply-markdown-create",
    description: "Create one page from a reviewed immutable Markdown plan after digest confirmation and postcondition re-read verification.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["planDirectory", "expectedPlanDigest", "attemptDirectory"],
      properties: {
        planDirectory: { type: "string", minLength: 1 },
        expectedPlanDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
        attemptDirectory: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "page.apply-markdown-update",
    description: "Apply one reviewed immutable Markdown update plan after digest confirmation, remote precondition checks, and postcondition re-read verification.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["planDirectory", "expectedPlanDigest", "attemptDirectory"],
      properties: {
        planDirectory: { type: "string", minLength: 1 },
        expectedPlanDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
        attemptDirectory: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "page.prepare-markdown-create",
    description: "Prepare an offline immutable Markdown-to-Storage XML page create plan without contacting Confluence.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["spaceId", "parentPageId", "title", "workingMarkdownPath", "outputDirectory"],
      properties: {
        spaceId: { type: "string", pattern: "^[0-9]+$" },
        parentPageId: { type: "string", pattern: "^[0-9]+$" },
        title: { type: "string", minLength: 1, pattern: "^[^\\r\\n]+$" },
        workingMarkdownPath: { type: "string", minLength: 1 },
        outputDirectory: { type: "string", minLength: 1 },
        expectedWorkingMarkdownSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
      },
    },
  },
  {
    name: "page.prepare-markdown-update",
    description: "Prepare an offline, immutable Markdown-to-Storage XML update plan from one complete snapshot page without contacting Confluence. An explicit preservation profile produces local-only review artifacts and is not applyable yet.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["snapshotDirectory", "pageId", "workingMarkdownPath", "outputDirectory"],
      properties: {
        snapshotDirectory: { type: "string", minLength: 1 },
        pageId: { type: "string", pattern: "^[0-9]+$" },
        workingMarkdownPath: { type: "string", minLength: 1 },
        outputDirectory: { type: "string", minLength: 1 },
        expectedBaseStorageSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
        expectedWorkingMarkdownSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
        preservationProfile: { const: "miku-confluence.markdown-preservation/v1" },
      },
    },
  },
  {
    name: "page.inspect-markdown-preservation",
    description: "Inspect a digest-bound Markdown preservation sidecar and deterministic block mapping locally without generating candidate Storage XML.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["snapshotDirectory", "pageId", "workingMarkdownPath", "preservationProfile", "outputDirectory"],
      properties: {
        snapshotDirectory: { type: "string", minLength: 1 },
        pageId: { type: "string", pattern: "^[0-9]+$" },
        workingMarkdownPath: { type: "string", minLength: 1 },
        preservationProfile: { const: "miku-confluence.markdown-preservation/v1" },
        outputDirectory: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "snapshot.export-markdown",
    description: "Convert one finalized Confluence API v2 snapshot into an offline, page-ID-based Markdown view.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["inputDirectory", "outputDirectory"],
      properties: {
        inputDirectory: { type: "string", minLength: 1 },
        outputDirectory: { type: "string", minLength: 1 },
      },
    },
  },
] as const satisfies readonly WorkflowDefinition[];
