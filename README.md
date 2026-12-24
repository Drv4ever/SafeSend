<div align="center">

# SafeSend

**PERN simulated wallet with a 60-Second Undo Shield, nominee-gated approvals, BullMQ delayed settlement, and PostgreSQL row-level locking.**

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?style=flat-square&logo=prisma&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-BullMQ-DC382D?style=flat-square&logo=redis&logoColor=white)
![Socket.io](https://img.shields.io/badge/Socket.io-010101?style=flat-square&logo=socket.io&logoColor=white)
![React](https://img.shields.io/badge/React-Vite-61DAFB?style=flat-square&logo=react&logoColor=black)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white)

</div>

---

SafeSend is a secure, premium simulated wallet built using the **PERN stack** (PostgreSQL, Express + TypeScript, React + TypeScript + Tailwind) that implements a **60-Second Undo Shield** and **Nominee-Gated Approvals** for transactions. 

It protects users from accidental transfers, high-velocity fraud spikes, and concurrent double-spend race conditions using robust row-level database locking and a dual-ledger auditing design.

---

## Key Features

1. **₹50,000 Seed Balance**: Every new user starts with ₹50,000 seeded by the `SYSTEM` user transaction.
2. **60-Second Undo Shield**: Transfers below the safety limit (default ₹10,000) are placed on hold. A circular visual countdown ticks on the screen. The sender can hit "Undo" to instantly cancel the transfer and refund the funds. If the timer expires, the worker captures the payment.
3. **Nominee-Gated Approvals**:
   - Transfers exceeding the user's custom safety limit require nominee approval.
   - High-velocity checks flag a user if they perform **5+ transfers in 10 minutes** or send **> ₹5,000 to a new recipient**, forcing nominee approval regardless of the safety limit.
   - Real-time popups notify nominees via Socket.io. If they do not approve within 24 hours, the transfer automatically expires and is refunded.
4. **Idempotency Protection**: All `/transfer` requests are safeguarded using UUID idempotency keys.
5. **Thread-Safe Row-Level Locking**: Raw Postgres locking (`SELECT ... FOR UPDATE`) protects user accounts against concurrent wallet double-spends.
6. **Immutable Ledger Entries**: Double-entry ledger audit trail tracks all actual settled debit and credit movements.

---

## Technical Stack & Architecture

[![Architecture diagram of drv4ever/safesend](https://gitdiagram.com/drv4ever/safesend/diagram.png)](https://gitdiagram.com/drv4ever/safesend?utm_source=readme&utm_medium=picture)

```mermaid
flowchart TD
    subgraph Frontend [React Web Client]
        UI[Vite App / Tailwind CSS]
        SC[Socket.io-Client]
        AC[Auth Context]
    end

    subgraph Backend [Express Server]
        API[Express Controllers / Routing]
        Auth[JWT + Bcrypt Middleware]
        PP[PaymentProvider - SimulatedWallet]
        Queues[BullMQ Queue Manager]
        Sockets[Socket.io Server Hub]
    end

    subgraph Infrastructure [Docker compose]
        DB[(PostgreSQL Database)]
        Cache[(Redis Cache & Queue Store)]
    end

    UI <-->|HTTP API / JSON| API
    SC <-->|WebSocket Events| Sockets
    API -->|Raw SQL Transactions| DB
    PP -->|Row Locking| DB
    Queues <-->|Jobs / Tasks| Cache
    API -->|Queue Jobs| Queues
```

---

## Database Schema (Prisma)

- **User**: Holds wallet metadata, password hashes, `balanceCache` (cached balance), and `safetyLimit`. Relationships track configuration of the Nominee (`nominee` and `nomineeOf`).
- **Transaction**: Records transfer state (`PENDING`, `REQUIRES_APPROVAL`, `COMPLETED`, `CANCELLED`, `REJECTED`, `EXPIRED`), idempotency keys, and scheduled settlement timestamps (`settlesAt`).
- **LedgerEntry**: Immutable accounting records (`DEBIT`/`CREDIT`) written during actual settlement captures.

---

## Concurrency Safety & Load Test

SafeSend implements **Row-Level Locking** (`SELECT ... FOR UPDATE`) in Postgres transactions to guarantee that even under heavy concurrent attacks, the wallet balance can never be double-spent.

A custom concurrency script (`backend/scripts/load-test.ts`) seeds a sender with **₹50,000** and a **configured nominee** (so the velocity check at 5 transfers does not reject requests with HTTP 400 before reaching `hold()`), then fires **100 concurrent `POST /transfer` requests of ₹600 each** (total ₹60,000 requested, theoretical max `floor(50000 / 600) = 83` successes). It checks exact conservation (`balanceCache === initial - successes * 600`) to catch both double-spends and lost updates automatically.

> [!NOTE]
> A prior run (before adding the nominee to bypass early velocity rejections) already showed **lost updates with row locking disabled** (6 successes, `₹48,200` balance instead of `₹46,400`) vs. **strict consistency with row locking enabled** (10 successes, exact `₹44,000` balance). Re-run `npm run test:concurrency --prefix backend` with PostgreSQL (`:5433`) and Redis (`:6380`) running to populate full-contention benchmark figures:
>
> | Scenario | Row Locking | Successes | Failures | Final Balance | Expected Balance | Drift | Status |
> | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
> | **Without Row-Level Locking** | **DISABLED** | _Pending re-run_ | _Pending re-run_ | _Pending_ | _Pending_ | _Pending_ | — |
> | **With Row-Level Locking** | **ENABLED** | _Pending re-run_ | _Pending re-run_ | _Pending_ | _Pending_ | _Pending_ | — |

---

## Reliability & Recovery Guarantees

- **BullMQ Retry & DLQ Retention**: Settlement jobs retry up to 3 times with exponential backoff (`2s` base). Failed jobs are retained (`removeOnFail: false`) for inspection instead of silently discarded.
- **Race-Safe Worker (`settlement.service.ts`)**: `cancel` vs. `capture` state conflicts are handled as idempotent no-ops—never overwriting `CANCELLED` with `EXPIRED`. Transient errors are re-thrown for BullMQ retry instead of stranding held funds.
- **Stale-Hold Reconciliation**: On server startup and every 60 seconds, `reconcileStaleTransactions()` sweeps any `PENDING` or `REQUIRES_APPROVAL` rows past `settlesAt` so holds recover even if Redis or the worker went down.
- **Graceful Shutdown & Strict Env Config**: `backend/src/config/env.ts` fails fast if `JWT_SECRET` is unset (outside `NODE_ENV=test`), and `server.ts` cleanly closes timers, Socket.io, BullMQ, Redis, and Prisma on `SIGINT`/`SIGTERM`.

---

## Setup & Running Locally

### Prerequisites
- Docker & Docker Compose
- Node.js (v20+)

### 1. Boot up Infrastructure (PostgreSQL & Redis)
SafeSend runs Postgres on host port `5433` and Redis on host port `6380` to prevent conflicts with pre-existing local instances:
```bash
npm run db:up
```

### 2. Install Project Dependencies
Install dependencies for both folders from the project root:
```bash
npm run install-all
```

### 3. Setup Database Schema & Demo Seed
Generate the Prisma client, push the schema to PostgreSQL, and optionally seed demo accounts (`alice@safesend.com`, `bob@safesend.com`, `guardian@safesend.com`, password `password123`):
```bash
cd backend
npx prisma generate
npx prisma db push
npm run prisma:seed
```

### 4. Run the Servers Concurrently
Start the Express server backend and the React Vite dev server concurrently from the root directory:
```bash
npm run dev
```
- Frontend will be accessible at: `http://localhost:5173`
- Backend API will run on: `http://localhost:3000`

---

## Running Tests

### E2E Integration Suite
SafeSend uses Jest + Supertest to run tests covering instant limits, 60s shields, nominee approval flow, and high velocity flags:
```bash
cd backend
npm run test:e2e
```

### Concurrency Load Test
Run the concurrency load test to observe row-level locking behavior:
```bash
cd backend
npm run test:concurrency
```
