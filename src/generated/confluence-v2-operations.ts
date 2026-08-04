// Generated from the Confluence Cloud REST API v2 OpenAPI document.
// Source provenance is exported below. Regenerate with npm run update:openapi.

import type { ApiOperationMetadata, OpenApiSource } from "../core/types.js";

export const confluenceV2OpenApiSource = {
  "url": "https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json",
  "retrievedAt": "2026-08-04T00:14:54.111Z",
  "openApiVersion": "3.0.3",
  "infoVersion": "2.0.0",
  "sha256": "c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5",
  "serverTemplate": "https://{your-domain}/wiki/api/v2"
} as const satisfies OpenApiSource;

export const confluenceV2Operations = [
  {
    "operationName": "api.v2.createPage",
    "operationId": "createPage",
    "summary": "Create page",
    "method": "POST",
    "pathTemplate": "/pages",
    "scopes": [
      "write:page:confluence"
    ],
    "deprecated": false,
    "experimental": false,
    "parameters": [
      {
        "location": "query",
        "name": "embedded",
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
        "name": "private",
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
        "name": "root-level",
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
    ],
    "requestBody": {
      "contentType": "application/json",
      "required": true,
      "sourceSchema": {
        "type": "object",
        "required": [
          "spaceId"
        ],
        "properties": {
          "spaceId": {
            "type": "string",
            "description": "ID of the space."
          },
          "status": {
            "enum": [
              "current",
              "draft"
            ],
            "type": "string",
            "description": "The status of the page, published or draft."
          },
          "title": {
            "type": "string",
            "description": "Title of the page, required if page status is not draft."
          },
          "parentId": {
            "type": "string",
            "description": "The parent content ID of the page. If the `root-level` query parameter is set to false and a value is \nnot supplied for this parameter, then the space homepage's ID will be used. If the `root-level` query \nparameter is set to true, then a value may not be supplied for this parameter."
          },
          "body": {
            "oneOf": [
              {
                "type": "object",
                "properties": {
                  "representation": {
                    "enum": [
                      "storage",
                      "atlas_doc_format",
                      "wiki"
                    ],
                    "type": "string",
                    "description": "Type of content representation used for the value field."
                  },
                  "value": {
                    "type": "string",
                    "description": "Body of the page, in the format found in the representation field."
                  }
                }
              },
              {
                "type": "object",
                "description": "Body of the page. Only one body format should be specified as the property\nfor this object, e.g. `storage`.",
                "properties": {
                  "storage": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  },
                  "atlas_doc_format": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  },
                  "wiki": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  }
                }
              }
            ]
          },
          "subtype": {
            "enum": [
              "live"
            ],
            "type": "string",
            "description": "The subtype of the page. Provide the subtype live to create a live doc or no subtype to create a page."
          }
        }
      },
      "effectiveSchema": {
        "type": "object",
        "required": [
          "spaceId"
        ],
        "properties": {
          "spaceId": {
            "type": "string",
            "description": "ID of the space."
          },
          "status": {
            "enum": [
              "current",
              "draft"
            ],
            "type": "string",
            "description": "The status of the page, published or draft."
          },
          "title": {
            "type": "string",
            "description": "Title of the page, required if page status is not draft."
          },
          "parentId": {
            "type": "string",
            "description": "The parent content ID of the page. If the `root-level` query parameter is set to false and a value is \nnot supplied for this parameter, then the space homepage's ID will be used. If the `root-level` query \nparameter is set to true, then a value may not be supplied for this parameter."
          },
          "body": {
            "oneOf": [
              {
                "type": "object",
                "properties": {
                  "representation": {
                    "enum": [
                      "storage",
                      "atlas_doc_format",
                      "wiki"
                    ],
                    "type": "string",
                    "description": "Type of content representation used for the value field."
                  },
                  "value": {
                    "type": "string",
                    "description": "Body of the page, in the format found in the representation field."
                  }
                }
              },
              {
                "type": "object",
                "description": "Body of the page. Only one body format should be specified as the property\nfor this object, e.g. `storage`.",
                "properties": {
                  "storage": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  },
                  "atlas_doc_format": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  },
                  "wiki": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  }
                }
              }
            ]
          },
          "subtype": {
            "enum": [
              "live"
            ],
            "type": "string",
            "description": "The subtype of the page. Provide the subtype live to create a live doc or no subtype to create a page."
          }
        }
      }
    }
  },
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
    "operationName": "api.v2.getAttachmentLabels",
    "operationId": "getAttachmentLabels",
    "summary": "Get labels for attachment",
    "method": "GET",
    "pathTemplate": "/attachments/{id}/labels",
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
        "name": "prefix",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "enum": [
            "my",
            "team",
            "global",
            "system"
          ]
        },
        "effectiveSchema": {
          "type": "string",
          "enum": [
            "my",
            "team",
            "global",
            "system"
          ]
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "items": {
            "$ref": "#/components/schemas/LabelSortOrder"
          }
        },
        "effectiveSchema": {
          "enum": [
            "created-date",
            "-created-date",
            "id",
            "-id",
            "name",
            "-name"
          ],
          "type": "string",
          "description": "The sort fields for labels. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
      }
    ]
  },
  {
    "operationName": "api.v2.getBlogPostById",
    "operationId": "getBlogPostById",
    "summary": "Get blog post by id",
    "method": "GET",
    "pathTemplate": "/blogposts/{id}",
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
      }
    ]
  },
  {
    "operationName": "api.v2.getBlogPostLabels",
    "operationId": "getBlogPostLabels",
    "summary": "Get labels for blog post",
    "method": "GET",
    "pathTemplate": "/blogposts/{id}/labels",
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
        "name": "prefix",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "enum": [
            "my",
            "team",
            "global",
            "system"
          ]
        },
        "effectiveSchema": {
          "type": "string",
          "enum": [
            "my",
            "team",
            "global",
            "system"
          ]
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "items": {
            "$ref": "#/components/schemas/LabelSortOrder"
          }
        },
        "effectiveSchema": {
          "enum": [
            "created-date",
            "-created-date",
            "id",
            "-id",
            "name",
            "-name"
          ],
          "type": "string",
          "description": "The sort fields for labels. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
      }
    ]
  },
  {
    "operationName": "api.v2.getBlogPosts",
    "operationId": "getBlogPosts",
    "summary": "Get blog posts",
    "method": "GET",
    "pathTemplate": "/blogposts",
    "scopes": [
      "read:page:confluence"
    ],
    "deprecated": false,
    "experimental": false,
    "parameters": [
      {
        "location": "query",
        "name": "id",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "maxItems": 250,
          "items": {
            "type": "integer",
            "format": "int64"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "maxItems": 250,
          "items": {
            "type": "string",
            "pattern": "^[0-9]+$"
          }
        }
      },
      {
        "location": "query",
        "name": "space-id",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "integer",
            "format": "int64"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "string",
            "pattern": "^[0-9]+$"
          }
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/BlogPostSortOrder"
        },
        "effectiveSchema": {
          "enum": [
            "id",
            "-id",
            "created-date",
            "-created-date",
            "modified-date",
            "-modified-date"
          ],
          "type": "string",
          "description": "The sort fields for blog posts. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
              "deleted",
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
              "deleted",
              "trashed"
            ]
          }
        }
      },
      {
        "location": "query",
        "name": "title",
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
        "name": "body-format",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/PrimaryBodyRepresentation"
        },
        "effectiveSchema": {
          "enum": [
            "storage",
            "atlas_doc_format"
          ],
          "type": "string",
          "description": "The primary formats a body can be represented as. A subset of BodyRepresentation. These formats are the only allowed formats in certain use cases."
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
    "operationName": "api.v2.getCustomContentById",
    "operationId": "getCustomContentById",
    "summary": "Get custom content by id",
    "method": "GET",
    "pathTemplate": "/custom-content/{id}",
    "scopes": [
      "read:custom-content:confluence"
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
          "$ref": "#/components/schemas/CustomContentBodyRepresentationSingle"
        },
        "effectiveSchema": {
          "enum": [
            "raw",
            "storage",
            "atlas_doc_format",
            "view",
            "export_view",
            "anonymous_export_view"
          ],
          "type": "string",
          "description": "The formats a custom content body can be represented as. A subset of BodyRepresentation."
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
    "operationName": "api.v2.getCustomContentByType",
    "operationId": "getCustomContentByType",
    "summary": "Get custom content by type",
    "method": "GET",
    "pathTemplate": "/custom-content",
    "scopes": [
      "read:custom-content:confluence"
    ],
    "deprecated": false,
    "experimental": false,
    "parameters": [
      {
        "location": "query",
        "name": "type",
        "required": true,
        "sourceSchema": {
          "type": "string"
        },
        "effectiveSchema": {
          "type": "string"
        }
      },
      {
        "location": "query",
        "name": "id",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "maxItems": 250,
          "items": {
            "type": "integer",
            "format": "int64"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "maxItems": 250,
          "items": {
            "type": "string",
            "pattern": "^[0-9]+$"
          }
        }
      },
      {
        "location": "query",
        "name": "space-id",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "integer",
            "format": "int64"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "string",
            "pattern": "^[0-9]+$"
          }
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/CustomContentSortOrder"
        },
        "effectiveSchema": {
          "enum": [
            "id",
            "-id",
            "created-date",
            "-created-date",
            "modified-date",
            "-modified-date",
            "title",
            "-title"
          ],
          "type": "string",
          "description": "The sort fields for custom content. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
        "name": "body-format",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/CustomContentBodyRepresentation"
        },
        "effectiveSchema": {
          "enum": [
            "raw",
            "storage",
            "atlas_doc_format"
          ],
          "type": "string",
          "description": "The formats a custom content body can be represented as. A subset of BodyRepresentation."
        }
      }
    ]
  },
  {
    "operationName": "api.v2.getLabelAttachments",
    "operationId": "getLabelAttachments",
    "summary": "Get attachments for label",
    "method": "GET",
    "pathTemplate": "/labels/{id}/attachments",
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
      }
    ]
  },
  {
    "operationName": "api.v2.getLabelBlogPosts",
    "operationId": "getLabelBlogPosts",
    "summary": "Get blog posts for label",
    "method": "GET",
    "pathTemplate": "/labels/{id}/blogposts",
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
        "name": "space-id",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "integer",
            "format": "int64"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "string",
            "pattern": "^[0-9]+$"
          }
        }
      },
      {
        "location": "query",
        "name": "body-format",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/PrimaryBodyRepresentation"
        },
        "effectiveSchema": {
          "enum": [
            "storage",
            "atlas_doc_format"
          ],
          "type": "string",
          "description": "The primary formats a body can be represented as. A subset of BodyRepresentation. These formats are the only allowed formats in certain use cases."
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/BlogPostSortOrder"
        },
        "effectiveSchema": {
          "enum": [
            "id",
            "-id",
            "created-date",
            "-created-date",
            "modified-date",
            "-modified-date"
          ],
          "type": "string",
          "description": "The sort fields for blog posts. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
      }
    ]
  },
  {
    "operationName": "api.v2.getLabelPages",
    "operationId": "getLabelPages",
    "summary": "Get pages for label",
    "method": "GET",
    "pathTemplate": "/labels/{id}/pages",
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
        "name": "space-id",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "integer",
            "format": "int64"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "string",
            "pattern": "^[0-9]+$"
          }
        }
      },
      {
        "location": "query",
        "name": "body-format",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/PrimaryBodyRepresentation"
        },
        "effectiveSchema": {
          "enum": [
            "storage",
            "atlas_doc_format"
          ],
          "type": "string",
          "description": "The primary formats a body can be represented as. A subset of BodyRepresentation. These formats are the only allowed formats in certain use cases."
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/PageSortOrder"
        },
        "effectiveSchema": {
          "enum": [
            "id",
            "-id",
            "created-date",
            "-created-date",
            "modified-date",
            "-modified-date",
            "title",
            "-title"
          ],
          "type": "string",
          "description": "The sort fields for pages. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
      }
    ]
  },
  {
    "operationName": "api.v2.getLabels",
    "operationId": "getLabels",
    "summary": "Get labels",
    "method": "GET",
    "pathTemplate": "/labels",
    "scopes": [
      "read:label:confluence"
    ],
    "deprecated": false,
    "experimental": false,
    "parameters": [
      {
        "location": "query",
        "name": "label-id",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "items": {
            "type": "integer",
            "format": "int64"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "items": {
            "type": "string",
            "pattern": "^[0-9]+$"
          }
        }
      },
      {
        "location": "query",
        "name": "prefix",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "items": {
            "type": "string"
          }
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
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "items": {
            "$ref": "#/components/schemas/LabelSortOrder"
          }
        },
        "effectiveSchema": {
          "enum": [
            "created-date",
            "-created-date",
            "id",
            "-id",
            "name",
            "-name"
          ],
          "type": "string",
          "description": "The sort fields for labels. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
  },
  {
    "operationName": "api.v2.getPageLabels",
    "operationId": "getPageLabels",
    "summary": "Get labels for page",
    "method": "GET",
    "pathTemplate": "/pages/{id}/labels",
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
        "name": "prefix",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "enum": [
            "my",
            "team",
            "global",
            "system"
          ]
        },
        "effectiveSchema": {
          "type": "string",
          "enum": [
            "my",
            "team",
            "global",
            "system"
          ]
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "items": {
            "$ref": "#/components/schemas/LabelSortOrder"
          }
        },
        "effectiveSchema": {
          "enum": [
            "created-date",
            "-created-date",
            "id",
            "-id",
            "name",
            "-name"
          ],
          "type": "string",
          "description": "The sort fields for labels. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
      }
    ]
  },
  {
    "operationName": "api.v2.getPages",
    "operationId": "getPages",
    "summary": "Get pages",
    "method": "GET",
    "pathTemplate": "/pages",
    "scopes": [
      "read:page:confluence"
    ],
    "deprecated": false,
    "experimental": false,
    "parameters": [
      {
        "location": "query",
        "name": "id",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "maxItems": 250,
          "items": {
            "type": "integer",
            "format": "int64"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "maxItems": 250,
          "items": {
            "type": "string",
            "pattern": "^[0-9]+$"
          }
        }
      },
      {
        "location": "query",
        "name": "space-id",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "integer",
            "format": "int64"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "string",
            "pattern": "^[0-9]+$"
          }
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/PageSortOrder"
        },
        "effectiveSchema": {
          "enum": [
            "id",
            "-id",
            "created-date",
            "-created-date",
            "modified-date",
            "-modified-date",
            "title",
            "-title"
          ],
          "type": "string",
          "description": "The sort fields for pages. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
              "deleted",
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
              "deleted",
              "trashed"
            ]
          }
        }
      },
      {
        "location": "query",
        "name": "title",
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
        "name": "body-format",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/PrimaryBodyRepresentation"
        },
        "effectiveSchema": {
          "enum": [
            "storage",
            "atlas_doc_format"
          ],
          "type": "string",
          "description": "The primary formats a body can be represented as. A subset of BodyRepresentation. These formats are the only allowed formats in certain use cases."
        }
      },
      {
        "location": "query",
        "name": "subtype",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "enum": [
            "live",
            "page"
          ]
        },
        "effectiveSchema": {
          "type": "string",
          "enum": [
            "live",
            "page"
          ]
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
      }
    ]
  },
  {
    "operationName": "api.v2.getPagesInSpace",
    "operationId": "getPagesInSpace",
    "summary": "Get pages in space",
    "method": "GET",
    "pathTemplate": "/spaces/{id}/pages",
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
        "name": "depth",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "default": "all",
          "enum": [
            "all",
            "root"
          ]
        },
        "effectiveSchema": {
          "type": "string",
          "default": "all",
          "enum": [
            "all",
            "root"
          ]
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/PageSortOrder"
        },
        "effectiveSchema": {
          "enum": [
            "id",
            "-id",
            "created-date",
            "-created-date",
            "modified-date",
            "-modified-date",
            "title",
            "-title"
          ],
          "type": "string",
          "description": "The sort fields for pages. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
              "deleted",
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
              "deleted",
              "trashed"
            ]
          }
        }
      },
      {
        "location": "query",
        "name": "title",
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
        "name": "body-format",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/PrimaryBodyRepresentation"
        },
        "effectiveSchema": {
          "enum": [
            "storage",
            "atlas_doc_format"
          ],
          "type": "string",
          "description": "The primary formats a body can be represented as. A subset of BodyRepresentation. These formats are the only allowed formats in certain use cases."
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
      }
    ]
  },
  {
    "operationName": "api.v2.getSpaceById",
    "operationId": "getSpaceById",
    "summary": "Get space by id",
    "method": "GET",
    "pathTemplate": "/spaces/{id}",
    "scopes": [
      "read:space:confluence"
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
        "name": "description-format",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/SpaceDescriptionBodyRepresentation"
        },
        "effectiveSchema": {
          "enum": [
            "plain",
            "view"
          ],
          "type": "string",
          "description": "The formats a space description can be represented as. A subset of BodyRepresentation."
        }
      },
      {
        "location": "query",
        "name": "include-icon",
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
        "name": "include-permissions",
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
        "name": "include-role-assignments",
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
      }
    ]
  },
  {
    "operationName": "api.v2.getSpaceLabels",
    "operationId": "getSpaceLabels",
    "summary": "Get labels for space",
    "method": "GET",
    "pathTemplate": "/spaces/{id}/labels",
    "scopes": [
      "read:space:confluence"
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
        "name": "prefix",
        "required": false,
        "sourceSchema": {
          "default": "my, team",
          "type": "string",
          "enum": [
            "my",
            "team"
          ]
        },
        "effectiveSchema": {
          "default": "my, team",
          "type": "string",
          "enum": [
            "my",
            "team"
          ]
        }
      },
      {
        "location": "query",
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "items": {
            "$ref": "#/components/schemas/LabelSortOrder"
          }
        },
        "effectiveSchema": {
          "enum": [
            "created-date",
            "-created-date",
            "id",
            "-id",
            "name",
            "-name"
          ],
          "type": "string",
          "description": "The sort fields for labels. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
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
      }
    ]
  },
  {
    "operationName": "api.v2.getSpaces",
    "operationId": "getSpaces",
    "summary": "Get spaces",
    "method": "GET",
    "pathTemplate": "/spaces",
    "scopes": [
      "read:space:confluence"
    ],
    "deprecated": false,
    "experimental": false,
    "parameters": [
      {
        "location": "query",
        "name": "ids",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "maxItems": 250,
          "items": {
            "type": "integer",
            "format": "int64"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "maxItems": 250,
          "items": {
            "type": "string",
            "pattern": "^[0-9]+$"
          }
        }
      },
      {
        "location": "query",
        "name": "keys",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "maxItems": 250,
          "items": {
            "type": "string"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "maxItems": 250,
          "items": {
            "type": "string"
          }
        }
      },
      {
        "location": "query",
        "name": "type",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "enum": [
            "global",
            "collaboration",
            "knowledge_base",
            "personal",
            "system",
            "onboarding",
            "xflow_sample_space"
          ]
        },
        "effectiveSchema": {
          "type": "string",
          "enum": [
            "global",
            "collaboration",
            "knowledge_base",
            "personal",
            "system",
            "onboarding",
            "xflow_sample_space"
          ]
        }
      },
      {
        "location": "query",
        "name": "status",
        "required": false,
        "sourceSchema": {
          "type": "string",
          "enum": [
            "current",
            "archived"
          ]
        },
        "effectiveSchema": {
          "type": "string",
          "enum": [
            "current",
            "archived"
          ]
        }
      },
      {
        "location": "query",
        "name": "labels",
        "required": false,
        "sourceSchema": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "effectiveSchema": {
          "type": "array",
          "items": {
            "type": "string"
          }
        }
      },
      {
        "location": "query",
        "name": "favorited-by",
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
        "name": "not-favorited-by",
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
        "name": "sort",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/SpaceSortOrder"
        },
        "effectiveSchema": {
          "enum": [
            "id",
            "-id",
            "key",
            "-key",
            "name",
            "-name"
          ],
          "type": "string",
          "description": "The sort fields for spaces. The default sort direction is ascending. To sort in descending order, append a `-` character before the sort field. For example, `fieldName` or `-fieldName`."
        }
      },
      {
        "location": "query",
        "name": "description-format",
        "required": false,
        "sourceSchema": {
          "$ref": "#/components/schemas/SpaceDescriptionBodyRepresentation"
        },
        "effectiveSchema": {
          "enum": [
            "plain",
            "view"
          ],
          "type": "string",
          "description": "The formats a space description can be represented as. A subset of BodyRepresentation."
        }
      },
      {
        "location": "query",
        "name": "include-icon",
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
      }
    ]
  },
  {
    "operationName": "api.v2.updatePage",
    "operationId": "updatePage",
    "summary": "Update page",
    "method": "PUT",
    "pathTemplate": "/pages/{id}",
    "scopes": [
      "write:page:confluence"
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
      }
    ],
    "requestBody": {
      "contentType": "application/json",
      "required": true,
      "sourceSchema": {
        "type": "object",
        "required": [
          "id",
          "status",
          "title",
          "body",
          "version"
        ],
        "properties": {
          "id": {
            "type": "string",
            "description": "Id of the page."
          },
          "status": {
            "enum": [
              "current",
              "draft"
            ],
            "type": "string",
            "description": "The updated status of the page.\n\nNote, if you change the status of a page from 'current' to 'draft' and it has an existing draft, the existing draft will be deleted in favor of the updated draft.\nAdditionally, this endpoint can be used to restore a 'trashed' or 'deleted' page to 'current' status. For restoration, page contents will not be updated and only the page status will be changed."
          },
          "title": {
            "type": "string",
            "description": "Title of the page."
          },
          "spaceId": {
            "format": "string",
            "description": "ID of the containing space.\n\nThis currently **does not support moving the page to a different space**."
          },
          "parentId": {
            "format": "string",
            "description": "ID of the parent content.\n\nThis allows the page to be moved under a different parent within the same space."
          },
          "ownerId": {
            "format": "string",
            "description": "Account ID of the page owner.\n\nThis allows page ownership to be transferred to another user."
          },
          "body": {
            "oneOf": [
              {
                "type": "object",
                "properties": {
                  "representation": {
                    "enum": [
                      "storage",
                      "atlas_doc_format",
                      "wiki"
                    ],
                    "type": "string",
                    "description": "Type of content representation used for the value field."
                  },
                  "value": {
                    "type": "string",
                    "description": "Body of the page, in the format found in the representation field."
                  }
                }
              },
              {
                "type": "object",
                "description": "Body of the page. Only one body format should be specified as the property\nfor this object, e.g. `storage`.",
                "properties": {
                  "storage": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  },
                  "atlas_doc_format": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  },
                  "wiki": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  }
                }
              }
            ]
          },
          "version": {
            "type": "object",
            "properties": {
              "number": {
                "format": "int32",
                "type": "integer",
                "description": "The new version of the updated page. \nSet this to the current version number plus one, unless you are updating the status to 'draft' which requires a version number of 1.\n\nIf you don't know the current version number, use Get page by id."
              },
              "message": {
                "type": "string",
                "description": "An optional message to be stored with the version."
              }
            }
          }
        }
      },
      "effectiveSchema": {
        "type": "object",
        "required": [
          "id",
          "status",
          "title",
          "body",
          "version"
        ],
        "properties": {
          "id": {
            "type": "string",
            "description": "Id of the page."
          },
          "status": {
            "enum": [
              "current",
              "draft"
            ],
            "type": "string",
            "description": "The updated status of the page.\n\nNote, if you change the status of a page from 'current' to 'draft' and it has an existing draft, the existing draft will be deleted in favor of the updated draft.\nAdditionally, this endpoint can be used to restore a 'trashed' or 'deleted' page to 'current' status. For restoration, page contents will not be updated and only the page status will be changed."
          },
          "title": {
            "type": "string",
            "description": "Title of the page."
          },
          "spaceId": {
            "format": "string",
            "description": "ID of the containing space.\n\nThis currently **does not support moving the page to a different space**."
          },
          "parentId": {
            "format": "string",
            "description": "ID of the parent content.\n\nThis allows the page to be moved under a different parent within the same space."
          },
          "ownerId": {
            "format": "string",
            "description": "Account ID of the page owner.\n\nThis allows page ownership to be transferred to another user."
          },
          "body": {
            "oneOf": [
              {
                "type": "object",
                "properties": {
                  "representation": {
                    "enum": [
                      "storage",
                      "atlas_doc_format",
                      "wiki"
                    ],
                    "type": "string",
                    "description": "Type of content representation used for the value field."
                  },
                  "value": {
                    "type": "string",
                    "description": "Body of the page, in the format found in the representation field."
                  }
                }
              },
              {
                "type": "object",
                "description": "Body of the page. Only one body format should be specified as the property\nfor this object, e.g. `storage`.",
                "properties": {
                  "storage": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  },
                  "atlas_doc_format": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  },
                  "wiki": {
                    "type": "object",
                    "properties": {
                      "representation": {
                        "enum": [
                          "storage",
                          "atlas_doc_format",
                          "wiki"
                        ],
                        "type": "string",
                        "description": "Type of content representation used for the value field."
                      },
                      "value": {
                        "type": "string",
                        "description": "Body of the page, in the format found in the representation field."
                      }
                    }
                  }
                }
              }
            ]
          },
          "version": {
            "type": "object",
            "properties": {
              "number": {
                "format": "int32",
                "type": "integer",
                "description": "The new version of the updated page. \nSet this to the current version number plus one, unless you are updating the status to 'draft' which requires a version number of 1.\n\nIf you don't know the current version number, use Get page by id."
              },
              "message": {
                "type": "string",
                "description": "An optional message to be stored with the version."
              }
            }
          }
        }
      }
    }
  }
] as const satisfies readonly ApiOperationMetadata[];
