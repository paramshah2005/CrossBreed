# Requirements Document

## Introduction

This feature adds server-side PostgreSQL database storage via Neon to Crossbreed, replacing the current IndexedDB-only browser storage. The server-side storage provides reliable persistence, backup capabilities, and enables multi-device access to project data including designs, parents, children, generations, revisions, analysis records, and image references.

## Glossary

- **Neon**: A serverless PostgreSQL platform that provides managed Postgres with auto-scaling and branching capabilities
- **ProjectSnapshot**: The aggregate root containing all data for a breeding project, including parents, children, generations, revisions, and content brief
- **Parent**: A design reference (sample, upload, or child) with genome and optional analysis data
- **Child**: An offspring design produced by breeding two parents, containing genome and provenance data
- **Generation**: A batch of children produced from a single breeding operation with specific controls
- **Revision**: A modification to a child design, either manual or AI-refined
- **AnalysisRecord**: AI analysis results for a parent design including genome extraction and confidence scores
- **ImageReference**: Base64-encoded image data with metadata for parent screenshots
- **Persistence_Layer**: The abstraction layer that handles storage operations, hiding implementation details from the domain

## Requirements

### Requirement 1: Database Connection Management

**User Story:** As a developer, I want the application to connect to Neon PostgreSQL reliably, so that data persistence is available when the server starts.

#### Acceptance Criteria

1. WHEN the server starts, THE Persistence_Layer SHALL establish a connection pool to Neon PostgreSQL using the DATABASE_URL environment variable
2. IF the DATABASE_URL environment variable is not configured, THE Persistence_Layer SHALL log a warning and operate in degraded mode without server-side storage
3. WHEN a database connection error occurs, THE Persistence_Layer SHALL retry the connection up to 3 times with exponential backoff starting at 1 second
4. THE Persistence_Layer SHALL use connection pool settings appropriate for serverless PostgreSQL with a minimum of 1 connection and maximum of 10 connections

### Requirement 2: Project Persistence

**User Story:** As a user, I want my projects saved to a server-side database, so that my work is preserved across browser sessions and devices.

#### Acceptance Criteria

1. WHEN a new project is created, THE Persistence_Layer SHALL store the complete ProjectSnapshot to the PostgreSQL database
2. WHEN an existing project is updated, THE Persistence_Layer SHALL persist all changes to the database within a single transaction
3. WHEN a project is deleted, THE Persistence_Layer SHALL remove the project and all associated records from the database
4. WHEN the project list is requested, THE Persistence_Layer SHALL retrieve all projects sorted by updatedAt in descending order
5. WHEN a specific project is requested by ID, THE Persistence_Layer SHALL retrieve the complete ProjectSnapshot including all nested entities

### Requirement 3: Database Schema Design

**User Story:** As a developer, I want a normalized database schema, so that data is stored efficiently and queries perform well.

#### Acceptance Criteria

1. THE Persistence_Layer SHALL create a `projects` table with columns matching ProjectSnapshot fields (id, name, content, controls, selectedChildId, createdAt, updatedAt)
2. THE Persistence_Layer SHALL create a `parents` table with foreign key reference to projects and columns matching Parent schema fields
3. THE Persistence_Layer SHALL create a `children` table with foreign key reference to projects and columns matching Child schema fields
4. THE Persistence_Layer SHALL create a `generations` table with foreign key reference to projects and columns matching Generation schema fields
5. THE Persistence_Layer SHALL create a `revisions` table with foreign key reference to projects and columns matching Revision schema fields
6. THE Persistence_Layer SHALL create an `image_references` table with foreign key reference to parents and columns matching ImageReference schema fields
7. THE Persistence_Layer SHALL create an `analysis_records` table with foreign key reference to parents and columns matching AnalysisRecord schema fields
8. THE Persistence_Layer SHALL use JSONB columns for complex nested objects (genome, content, controls, provenanceByTrait, confidenceByGroup, evidenceByGroup)
9. THE Persistence_Layer SHALL create indexes on foreign keys, project id, createdAt, and updatedAt columns

### Requirement 4: API Endpoints for Project Management

**User Story:** As a frontend application, I want REST API endpoints for project operations, so that I can interact with the server-side database.

#### Acceptance Criteria

1. WHEN a GET request is made to `/api/projects`, THE Server SHALL return all projects as a JSON array
2. WHEN a GET request is made to `/api/projects/:id`, THE Server SHALL return the project with the specified ID or 404 if not found
3. WHEN a POST request is made to `/api/projects` with a valid ProjectSnapshot, THE Server SHALL create the project and return the created entity
4. WHEN a PUT request is made to `/api/projects/:id` with a valid ProjectSnapshot, THE Server SHALL update the project and return the updated entity
5. WHEN a DELETE request is made to `/api/projects/:id`, THE Server SHALL remove the project and return 204 No Content
6. IF a request contains invalid data, THE Server SHALL return 400 Bad Request with error details
7. THE Server SHALL wrap all responses in the existing API envelope format `{ ok: true, requestId, data }` or `{ ok: false, requestId, error: { code, message } }`

### Requirement 5: Migration from IndexedDB

**User Story:** As a user with existing browser-stored projects, I want my data migrated to the server database, so that I do not lose my previous work.

#### Acceptance Criteria

1. WHEN the frontend detects a new database connection, THE Frontend SHALL offer to migrate existing IndexedDB projects to the server database
2. WHEN migration is initiated, THE Frontend SHALL upload each project from IndexedDB to the server via the API
3. WHEN a project is successfully migrated, THE Frontend SHALL mark it as migrated in IndexedDB
4. IF migration fails for a project, THE Frontend SHALL log the error and continue with remaining projects
5. WHEN all migrations complete, THE Frontend SHALL display a summary of migrated and failed projects

### Requirement 6: Data Validation

**User Story:** As a developer, I want data validated before persistence, so that database integrity is maintained.

#### Acceptance Criteria

1. WHEN data is submitted for storage, THE Persistence_Layer SHALL validate it against the existing Zod schemas defined in domain/schema.ts
2. IF validation fails, THE Persistence_Layer SHALL reject the operation and return a validation error with specific field messages
3. THE Persistence_Layer SHALL enforce the schema version constant on all stored entities
4. THE Persistence_Layer SHALL enforce string length constraints defined in the schema (e.g., project name max 80 characters, label max 80 characters)

### Requirement 7: Error Handling and Logging

**User Story:** As a developer, I want comprehensive error handling and logging, so that issues can be diagnosed in production.

#### Acceptance Criteria

1. WHEN a database operation fails, THE Persistence_Layer SHALL log the error with request ID, operation type, and error details
2. WHEN a database operation fails, THE Persistence_Layer SHALL return an appropriate HTTP status code (500 for server errors, 404 for not found, 400 for validation errors)
3. THE Persistence_Layer SHALL use structured JSON logging consistent with the existing server logging format
4. WHEN a connection pool exhausts, THE Persistence_Layer SHALL log a warning and return 503 Service Unavailable with a Retry-After header

### Requirement 8: Image Data Storage

**User Story:** As a user, I want parent design images stored reliably, so that visual references are preserved for breeding.

#### Acceptance Criteria

1. WHEN a parent with an image is saved, THE Persistence_Layer SHALL store the ImageReference including the base64 dataUrl
2. THE Persistence_Layer SHALL enforce the 12MB maximum size for dataUrl as defined in ImageReferenceSchema
3. WHEN a parent is retrieved, THE Persistence_Layer SHALL include the complete ImageReference if present
4. WHEN a parent is deleted, THE Persistence_Layer SHALL cascade delete the associated ImageReference

### Requirement 9: Backward Compatibility

**User Story:** As a user, I want the application to work without a database, so that I can continue using the tool in offline or demo scenarios.

#### Acceptance Criteria

1. IF the DATABASE_URL is not configured, THE Application SHALL continue to function using IndexedDB only
2. WHEN operating in IndexedDB-only mode, THE Frontend SHALL display a visual indicator that server storage is unavailable
3. THE Persistence_Layer SHALL provide the same interface regardless of storage backend (PostgreSQL or IndexedDB)
4. WHEN a project is created in IndexedDB-only mode, THE Frontend SHALL store it locally and offer to sync when server storage becomes available

### Requirement 10: Security and Access Control

**User Story:** As a developer, I want the database secured appropriately, so that unauthorized access is prevented.

#### Acceptance Criteria

1. THE Persistence_Layer SHALL use SSL for all database connections
2. THE Persistence_Layer SHALL use parameterized queries to prevent SQL injection
3. THE Server SHALL not expose database credentials in error messages or logs
4. THE Server SHALL validate request origin matches the configured HOST
