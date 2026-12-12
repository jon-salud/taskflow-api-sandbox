/**
 * Builds the OpenAPI 3.1.0 specification dynamically using the incoming origin
 * so both local wrangler dev and deployed workers.dev URLs work seamlessly.
 */
export function buildOpenApiSpec(baseUrl: string): Record<string, unknown> {
  const sessionParam = {
    name: "X-Session-Id",
    in: "header",
    required: false,
    description:
      "Isolates your D1 sandbox state from other learners (1-64 chars: letters, digits, _ or -). Defaults to public-demo.",
    schema: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$", default: "public-demo" },
  };

  const bugModeParam = {
    name: "X-Bug-Mode",
    in: "header",
    required: false,
    description:
      "Opt-in fault injection for 'Prove it can fail' labs: bola-bypass | schema-drift | flaky-503 | slow-response | daily-limit-429.",
    schema: {
      type: "string",
      enum: ["bola-bypass", "schema-drift", "flaky-503", "slow-response", "daily-limit-429"],
    },
  };

  return {
    openapi: "3.1.0",
    info: {
      title: "TaskFlow API Testing Sandbox",
      version: "1.0.0",
      description:
        "Multi-tenant REST API sandbox for practicing contract testing, manual/exploratory workflows, BOLA/authz negative testing, idempotency, and CI flake triage.\n\n" +
        "**Synthetic Demo Accounts (non-production fixtures):**\n" +
        "- `alice@acme.test` / `demo-alice-pass` (tenant: `acme`, role: `member`)\n" +
        "- `admin@acme.test` / `demo-admin-pass` (tenant: `acme`, role: `admin`)\n" +
        "- `bob@globex.test` / `demo-bob-pass` (tenant: `globex`, role: `member`)",
    },
    servers: [{ url: baseUrl, description: "Active sandbox server" }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
      },
      schemas: {
        ErrorEnvelope: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                details: { type: "object", additionalProperties: true },
              },
            },
          },
        },
        User: {
          type: "object",
          required: ["sub", "email", "tenantId", "role"],
          properties: {
            sub: { type: "string" },
            email: { type: "string", format: "email" },
            tenantId: { type: "string" },
            role: { type: "string", enum: ["member", "admin"] },
          },
        },
        Task: {
          type: "object",
          required: [
            "id",
            "tenantId",
            "title",
            "description",
            "status",
            "priority",
            "dueDate",
            "createdBy",
            "createdAt",
            "updatedAt",
          ],
          properties: {
            id: { type: "string", example: "tsk_acme_1" },
            tenantId: { type: "string", example: "acme" },
            title: { type: "string", minLength: 3, maxLength: 120 },
            description: { type: "string", maxLength: 500 },
            status: { type: "string", enum: ["todo", "in_progress", "done"] },
            priority: { type: "string", enum: ["low", "medium", "high"] },
            dueDate: { type: ["string", "null"], format: "date", example: "2026-12-31" },
            createdBy: { type: "string" },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        CreateTaskRequest: {
          type: "object",
          required: ["title"],
          properties: {
            title: { type: "string", minLength: 3, maxLength: 120 },
            description: { type: "string", maxLength: 500 },
            status: { type: "string", enum: ["todo", "in_progress", "done"], default: "todo" },
            priority: { type: "string", enum: ["low", "medium", "high"], default: "medium" },
            dueDate: { type: ["string", "null"], format: "date" },
          },
        },
        ReplaceTaskRequest: {
          type: "object",
          required: ["title", "description", "status", "priority", "dueDate"],
          properties: {
            title: { type: "string", minLength: 3, maxLength: 120 },
            description: { type: "string", maxLength: 500 },
            status: { type: "string", enum: ["todo", "in_progress", "done"] },
            priority: { type: "string", enum: ["low", "medium", "high"] },
            dueDate: { type: ["string", "null"], format: "date" },
          },
        },
        PatchTaskRequest: {
          type: "object",
          properties: {
            title: { type: "string", minLength: 3, maxLength: 120 },
            description: { type: "string", maxLength: 500 },
            status: { type: "string", enum: ["todo", "in_progress", "done"] },
            priority: { type: "string", enum: ["low", "medium", "high"] },
            dueDate: { type: ["string", "null"], format: "date" },
          },
        },
      },
    },
    paths: {
      "/health": {
        get: {
          summary: "Health check",
          responses: {
            "200": { description: "Service is healthy" },
          },
        },
      },
      "/api/v1/auth/login": {
        post: {
          summary: "Authenticate with demo credentials",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["email", "password"],
                  properties: {
                    email: { type: "string", example: "alice@acme.test" },
                    password: { type: "string", example: "demo-alice-pass" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Signed Bearer JWT and user profile" },
            "400": { description: "Validation error" },
            "401": { description: "Invalid credentials" },
          },
        },
      },
      "/api/v1/auth/me": {
        get: {
          summary: "Return authenticated user profile",
          security: [{ BearerAuth: [] }],
          responses: {
            "200": { description: "Current authenticated user" },
            "401": { description: "Missing or invalid Bearer token" },
          },
        },
      },
      "/api/v1/tasks": {
        get: {
          summary: "List tasks for the caller's tenant",
          security: [{ BearerAuth: [] }],
          parameters: [
            sessionParam,
            bugModeParam,
            { name: "status", in: "query", schema: { type: "string", enum: ["todo", "in_progress", "done"] } },
            { name: "priority", in: "query", schema: { type: "string", enum: ["low", "medium", "high"] } },
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50, default: 20 } },
          ],
          responses: {
            "200": { description: "Paginated tenant tasks" },
            "400": { description: "Invalid query parameters" },
            "401": { description: "Unauthorized" },
          },
        },
        post: {
          summary: "Create a task (supports Idempotency-Key)",
          security: [{ BearerAuth: [] }],
          parameters: [
            sessionParam,
            bugModeParam,
            {
              name: "Idempotency-Key",
              in: "header",
              required: false,
              schema: { type: "string", maxLength: 128 },
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CreateTaskRequest" },
              },
            },
          },
          responses: {
            "201": { description: "Task created" },
            "400": { description: "Validation error" },
            "401": { description: "Unauthorized" },
            "413": { description: "Payload exceeds 16 KB limit" },
          },
        },
      },
      "/api/v1/tasks/{id}": {
        get: {
          summary: "Get a single task by ID (tenant-scoped unless X-Bug-Mode: bola-bypass)",
          security: [{ BearerAuth: [] }],
          parameters: [
            sessionParam,
            bugModeParam,
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            "200": { description: "Task found" },
            "401": { description: "Unauthorized" },
            "403": { description: "Cross-tenant access denied" },
            "404": { description: "Task not found" },
          },
        },
        put: {
          summary: "Replace all fields of a task",
          security: [{ BearerAuth: [] }],
          parameters: [
            sessionParam,
            bugModeParam,
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ReplaceTaskRequest" },
              },
            },
          },
          responses: {
            "200": { description: "Task replaced" },
            "400": { description: "Validation error" },
            "403": { description: "Cross-tenant access denied" },
            "404": { description: "Task not found" },
          },
        },
        patch: {
          summary: "Partially update a task (enforces done -> in_progress transition guard)",
          security: [{ BearerAuth: [] }],
          parameters: [
            sessionParam,
            bugModeParam,
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PatchTaskRequest" },
              },
            },
          },
          responses: {
            "200": { description: "Task updated" },
            "400": { description: "Validation error" },
            "403": { description: "Cross-tenant access denied" },
            "404": { description: "Task not found" },
            "422": { description: "Invalid status transition (done -> in_progress)" },
          },
        },
        delete: {
          summary: "Delete a task",
          security: [{ BearerAuth: [] }],
          parameters: [
            sessionParam,
            bugModeParam,
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            "204": { description: "Deleted" },
            "403": { description: "Cross-tenant access denied" },
            "404": { description: "Task not found" },
          },
        },
      },
      "/api/v1/admin/stats": {
        get: {
          summary: "Tenant task summary (admin role required)",
          security: [{ BearerAuth: [] }],
          parameters: [sessionParam],
          responses: {
            "200": { description: "Tenant statistics" },
            "401": { description: "Unauthorized" },
            "403": { description: "Admin role required (BFLA check)" },
          },
        },
      },
      "/api/v1/sandbox/reset": {
        post: {
          summary: "Reset and re-seed the active X-Session-Id sandbox partition",
          parameters: [sessionParam],
          responses: {
            "200": { description: "Session reset complete" },
          },
        },
      },
    },
  };
}
