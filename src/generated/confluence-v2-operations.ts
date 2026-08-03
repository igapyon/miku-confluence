// Generated from the Confluence Cloud REST API v2 OpenAPI document.
// Source provenance is exported below. Regenerate with npm run update:openapi.

import type { ApiOperationMetadata, OpenApiSource } from "../core/types.js";

export const confluenceV2OpenApiSource = {
  "url": "https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json",
  "retrievedAt": "2026-08-03T13:38:49Z",
  "openApiVersion": "3.0.3",
  "infoVersion": "2.0.0",
  "sha256": "c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5",
  "serverTemplate": "https://{your-domain}/wiki/api/v2"
} as const satisfies OpenApiSource;

export const confluenceV2Operations = [
  {
    "operationName": "api.v2.getAttachmentById",
    "operationId": "getAttachmentById",
    "summary": "Get attachment by id",
    "method": "GET",
    "pathTemplate": "/attachments/{id}",
    "scopes": [
      "read:attachment:confluence"
    ],
    "deprecated": false,
    "experimental": false,
    "parameters": [
      {
        "location": "path",
        "name": "id",
        "required": true,
        "sourceSchema": {
          "type": "string",
          "pattern": "(att)?[0-9]+"
        },
        "effectiveSchema": {
          "type": "string",
          "pattern": "^(att)?[0-9]+$"
        }
      },
      {
        "location": "query",
        "name": "version",
        "required": false,
        "sourceSchema": {
          "type": "integer"
        },
        "effectiveSchema": {
          "type": "integer"
        }
      },
      {
        "location": "query",
        "name": "include-labels",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-properties",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-operations",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-versions",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-version",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": true
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": true
        }
      },
      {
        "location": "query",
        "name": "include-collaborators",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      }
    ]
  },
  {
    "operationName": "api.v2.getChildPages",
    "operationId": "getChildPages",
    "summary": "Get child pages",
    "method": "GET",
    "pathTemplate": "/pages/{id}/children",
    "scopes": [
      "read:page:confluence"
    ],
    "deprecated": true,
    "experimental": false,
    "parameters": [
      {
        "location": "path",
        "name": "id",
        "required": true,
        "sourceSchema": {
          "format": "int64",
          "type": "integer"
        },
        "effectiveSchema": {
          "type": "string",
          "pattern": "^[0-9]+$"
        }
      },
      {
        "location": "query",
        "name": "cursor",
        "required": false,
        "sourceSchema": {
          "type": "string"
        },
        "effectiveSchema": {
          "type": "string"
        }
      },
      {
        "location": "query",
        "name": "limit",
        "required": false,
        "sourceSchema": {
          "format": "int32",
          "default": 25,
          "minimum": 1,
          "maximum": 250,
          "type": "integer"
        },
        "effectiveSchema": {
          "format": "int32",
          "default": 25,
          "minimum": 1,
          "maximum": 250,
          "type": "integer"
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "items": {
            "$ref": "#/components/schemas/ChildPageSortOrder"
          }
        },
        "effectiveSchema": {
          "enum": [
            "created-date",
            "-created-date",
            "id",
            "-id",
            "child-position",
            "-child-position",
            "modified-date",
            "-modified-date"
          ],
          "type": "string",
          "description": "The sort fields for child pages. The default sort direction is ascending by child-position. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
        }
      }
    ]
  },
  {
    "operationName": "api.v2.getPageAttachments",
    "operationId": "getPageAttachments",
    "summary": "Get attachments for page",
    "method": "GET",
    "pathTemplate": "/pages/{id}/attachments",
    "scopes": [
      "read:attachment:confluence"
    ],
    "deprecated": false,
    "experimental": false,
    "parameters": [
      {
        "location": "path",
        "name": "id",
        "required": true,
        "sourceSchema": {
          "format": "int64",
          "type": "integer"
        },
        "effectiveSchema": {
          "type": "string",
          "pattern": "^[0-9]+$"
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/AttachmentSortOrder"
        },
        "effectiveSchema": {
          "enum": [
            "created-date",
            "-created-date",
            "modified-date",
            "-modified-date"
          ],
          "type": "string",
          "description": "The sort fields for attachments. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
        }
      },
      {
        "location": "query",
        "name": "cursor",
        "required": false,
        "sourceSchema": {
          "type": "string"
        },
        "effectiveSchema": {
          "type": "string"
        }
      },
      {
        "location": "query",
        "name": "status",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "items": {
            "type": "string",
            "enum": [
              "current",
              "archived",
              "trashed"
            ]
          }
        },
        "effectiveSchema": {
          "type": "array",
          "items": {
            "type": "string",
            "enum": [
              "current",
              "archived",
              "trashed"
            ]
          }
        }
      },
      {
        "location": "query",
        "name": "mediaType",
        "required": false,
        "sourceSchema": {
          "type": "string"
        },
        "effectiveSchema": {
          "type": "string"
        }
      },
      {
        "location": "query",
        "name": "filename",
        "required": false,
        "sourceSchema": {
          "type": "string"
        },
        "effectiveSchema": {
          "type": "string"
        }
      },
      {
        "location": "query",
        "name": "limit",
        "required": false,
        "sourceSchema": {
          "format": "int32",
          "default": 50,
          "minimum": 1,
          "maximum": 250,
          "type": "integer"
        },
        "effectiveSchema": {
          "format": "int32",
          "default": 50,
          "minimum": 1,
          "maximum": 250,
          "type": "integer"
        }
      }
    ]
  },
  {
    "operationName": "api.v2.getPageById",
    "operationId": "getPageById",
    "summary": "Get page by id",
    "method": "GET",
    "pathTemplate": "/pages/{id}",
    "scopes": [
      "read:page:confluence"
    ],
    "deprecated": false,
    "experimental": false,
    "parameters": [
      {
        "location": "path",
        "name": "id",
        "required": true,
        "sourceSchema": {
          "format": "int64",
          "type": "integer"
        },
        "effectiveSchema": {
          "type": "string",
          "pattern": "^[0-9]+$"
        }
      },
      {
        "location": "query",
        "name": "body-format",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/PrimaryBodyRepresentationSingle"
        },
        "effectiveSchema": {
          "enum": [
            "storage",
            "atlas_doc_format",
            "view",
            "export_view",
            "anonymous_export_view",
            "styled_view",
            "editor"
          ],
          "type": "string",
          "description": "The primary formats a body can be represented as. A subset of BodyRepresentation. These formats are the only allowed formats in certain use cases."
        }
      },
      {
        "location": "query",
        "name": "get-draft",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "status",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "items": {
            "type": "string",
            "enum": [
              "current",
              "archived",
              "trashed",
              "deleted",
              "historical",
              "draft"
            ]
          }
        },
        "effectiveSchema": {
          "type": "array",
          "items": {
            "type": "string",
            "enum": [
              "current",
              "archived",
              "trashed",
              "deleted",
              "historical",
              "draft"
            ]
          }
        }
      },
      {
        "location": "query",
        "name": "version",
        "required": false,
        "sourceSchema": {
          "type": "integer"
        },
        "effectiveSchema": {
          "type": "integer"
        }
      },
      {
        "location": "query",
        "name": "include-labels",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-properties",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-operations",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-likes",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-versions",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-version",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": true
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": true
        }
      },
      {
        "location": "query",
        "name": "include-favorited-by-current-user-status",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-webresources",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-collaborators",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "location": "query",
        "name": "include-direct-children",
        "required": false,
        "sourceSchema": {
          "type": "boolean",
          "default": false
        },
        "effectiveSchema": {
          "type": "boolean",
          "default": false
        }
      }
    ]
  },
  {
    "operationName": "api.v2.getPageDirectChildren",
    "operationId": "getPageDirectChildren",
    "summary": "Get direct children of a page",
    "method": "GET",
    "pathTemplate": "/pages/{id}/direct-children",
    "scopes": [
      "read:hierarchical-content:confluence"
    ],
    "deprecated": false,
    "experimental": false,
    "parameters": [
      {
        "location": "path",
        "name": "id",
        "required": true,
        "sourceSchema": {
          "format": "int64",
          "type": "integer"
        },
        "effectiveSchema": {
          "type": "string",
          "pattern": "^[0-9]+$"
        }
      },
      {
        "location": "query",
        "name": "cursor",
        "required": false,
        "sourceSchema": {
          "type": "string"
        },
        "effectiveSchema": {
          "type": "string"
        }
      },
      {
        "location": "query",
        "name": "limit",
        "required": false,
        "sourceSchema": {
          "format": "int32",
          "default": 25,
          "minimum": 1,
          "maximum": 250,
          "type": "integer"
        },
        "effectiveSchema": {
          "format": "int32",
          "default": 25,
          "minimum": 1,
          "maximum": 250,
          "type": "integer"
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "items": {
            "$ref": "#/components/schemas/ContentSortOrder"
          }
        },
        "effectiveSchema": {
          "enum": [
            "created-date",
            "-created-date",
            "id",
            "-id",
            "modified-date",
            "-modified-date",
            "child-position",
            "-child-position",
            "title",
            "-title"
          ],
          "type": "string",
          "description": "The sort fields for hierarchical content types. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
        }
      }
    ]
  }
] as const satisfies readonly ApiOperationMetadata[];
