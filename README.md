# Bank Account API – CQRS + Event Sourcing

## Overview

This project implements a banking system using **CQRS (Command Query Responsibility Segregation)** and **Event Sourcing**.

Instead of storing the current state directly, every state change is stored as an immutable event. The current state is reconstructed by replaying events, while read models (projections) provide fast query responses.

The entire application is fully containerized and runs using a single Docker command.

---

## Architecture

### Event Sourcing

All changes are stored as events in the `events` table:

- AccountCreated
- MoneyDeposited
- MoneyWithdrawn
- AccountClosed

The system reconstructs the account state by replaying these events.

---

### CQRS

The system separates:

- **Command Side (Write Model)**
  - Creates events
  - Enforces business rules
  - Applies optimistic concurrency control

- **Query Side (Read Model)**
  - Reads from projections
  - Uses `account_summaries` table
  - Supports historical balance queries

---

## Tech Stack

- Node.js (Express)
- PostgreSQL
- Docker & Docker Compose
- UUID (event identifiers)

---

## Running the Application

### Requirements

- Docker installed
- Docker Compose installed

---

### Start the Application

From the root directory of the project:
docker-compose up --build


This will start:

- PostgreSQL database
- API service

The API will be available at:


http://localhost:8080


---

## Environment Variables

All environment variables are documented in `.env.example`.

Example:


POSTGRES_USER=postgres
POSTGRES_PASSWORD=postgres
POSTGRES_DB=bankdb
API_PORT=8080


---

## API Endpoints

### Health Check


GET /health


---

### Create Account


POST /api/accounts


Body:


{
"accountId": "acc-1",
"ownerName": "John Doe",
"initialBalance": 0,
"currency": "USD"
}


---

### Deposit


POST /api/accounts/:accountId/deposit


Body:


{
"amount": 100,
"description": "Initial deposit",
"transactionId": "tx-1"
}


---

### Withdraw


POST /api/accounts/:accountId/withdraw


Body:


{
"amount": 50,
"description": "ATM",
"transactionId": "tx-2"
}


---

### Close Account


POST /api/accounts/:accountId/close


Body:


{
"reason": "User request"
}


---

### Get Account (Read Model)


GET /api/accounts/:accountId


Returns the current projected state.

---

### Get Event Stream


GET /api/accounts/:accountId/events


Returns all events for that account.

---

### Time Travel Query


GET /api/accounts/:accountId/balance-at/:timestamp


Example:


GET /api/accounts/acc-1/balance-at/2026-02-23T08:38:00.000Z


This reconstructs the account balance at a specific point in time.

---

## Database Structure

### events
Stores all immutable domain events.

### account_summaries
Projection table for fast account queries.

### transaction_history
Projection table for transaction records.

### snapshots
Prepared for future snapshot optimization.

---

## Concurrency Control

The system uses optimistic concurrency control:


UNIQUE (aggregate_id, event_number)


If concurrent writes attempt the same version, the API returns:


409 Concurrency conflict


---

## Design Decisions

- Event store is append-only.
- Projections are updated immediately after event persistence.
- Business rules enforced on command side.
- Time-travel supported via event replay.
- Fully containerized for reproducibility.
- Backend API only (no frontend required).

---

## How the Task Was Implemented

1. Designed event store schema.
2. Implemented command handlers (create, deposit, withdraw, close).
3. Built projection (account_summaries).
4. Added time-travel balance reconstruction.
5. Added optimistic concurrency control.
6. Dockerized the entire application.
7. Verified functionality using API testing.
8. Ensured single-command startup with docker-compose.

---

## Future Improvements

- Snapshot optimization for performance
- Projection rebuild endpoint
- Automated integration tests
- Swagger API documentation