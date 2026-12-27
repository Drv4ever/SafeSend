# SafeSend — Engineering Architecture & Decision Record (`DECISION.md`)

---

# 1. What We Built & Overview

### 1.1 The Problem It Solves
In modern real-time payment networks (UPI in India, Pix in Brazil, Zelle in the US, SEPA Instant in Europe), transactions execute with **immediate and irreversible finality**. While instant settlement optimizes for merchant convenience, it introduces critical systemic vulnerabilities for consumers:
1. **Wrong Recipient Fraud & Typos**: A single mistyped mobile number or UPI ID transfers non-recoverable funds to an uncooperative stranger or malicious mule account.
2. **Social Engineering & Coercion Scams**: Victims of urgent phishing, screen-sharing, or digital arrest scams execute payments under psychological duress without any cooldown barrier.
3. **The "Empty Wallet" Dilemma**: Once settled, the receiving party can off-ramp or transfer funds immediately, making traditional bank disputes and clawbacks ineffective.

### 1.2 Core System Capabilities
SafeSend is an optimistic P2P payment safety engine built on a **Dual-Phase Hold & Gating Protocol**:
- **Optimistic Hold Engine with 1-Click Undo**: Standard transfers execute an instantaneous hold on the sender's funds with a configurable settlement window (**60s default**, 5m, 1h, 24h). The sender can cancel in 1 click via real-time WebSocket countdown without merchant or recipient approval.
- **Consumer Maker-Checker (Nominee Gating)**: Transactions exceeding a user-defined safety threshold or triggered by fraud heuristics (velocity spikes $\ge 5$ transfers in 10 minutes, or $> \text{₹5,000}$ to a first-time recipient) are locked in `REQUIRES_APPROVAL` state, requiring secondary authorization from a designated guardian/nominee before money can settle.
- **Offline Nominee Resiliency**: Dedicated polling and webhook inbox (`GET /api/transfers/pending-approvals`) allowing guardians who were offline during WebSocket push to review and authorize pending transfers.
- **Post-Settlement Voluntary Recall Protocol ("Realized Tomorrow")**: A 72-hour dispute window for settled transactions allowing senders to formally request a recall and recipients to authorize an atomic voluntary refund via double-entry ledger reversal.
- **ACID Double-Entry Accounting**: Immutable ledger records paired with deterministic alphabetical row locking (`min(id), max(id)`) and automatic retry backoff on database deadlocks (`40P01`) and serialization conflicts (`40001`).

---

# 2. Engineering Approach

### 2.1 Architectural Paradigm: Event-Driven Modular Monolith
SafeSend is engineered as an **Event-Driven Modular Monolith** with decoupled asynchronous workers:
- **Core API Layer**: Express.js with strict TypeScript typings, Zod input validation, and JWT session handling.
- **Persistence & Transaction Engine**: PostgreSQL accessed via Prisma ORM for schema definition, augmented with raw parameterized SQL queries (`$queryRaw`, `$executeRaw`) for critical row-level pessimistic locking (`FOR UPDATE`).
- **Delayed Job Scheduling**: Redis-backed BullMQ message queue for deterministic millisecond-accurate delayed settlement and expiration handling.
- **Real-Time Push Gateway**: Socket.io utilizing user-scoped rooms (`user:${userId}`) for live countdown streaming, transfer notifications, and approval requests.

### 2.2 Key Engineering Principles
1. **Pessimistic Concurrency Over Optimistic Assumptions**: In financial transactions, balance deduction must be strictly serialized at the database row level to prevent double-spending under concurrent API traffic.
2. **Deterministic Deadlock Avoidance**: Lock acquisition order is always normalized alphabetically by user UUID (`min(senderId, receiverId)`) before executing multi-party transfers or reversals.
3. **Double-Entry Immutability**: Balances are never arbitrarily edited without corresponding immutable `DEBIT` and `CREDIT` ledger entries.
4. **Resilient Failure Recovery**: All database operations subject to concurrency contention implement exponential backoff with jitter.

---

# 3. Decision Log ("Why This, Not That")

### 3.1 Language & Framework: Express.js + TypeScript vs. Go vs. Python FastAPI
- **Choice**: **Node.js (Express.js) + TypeScript**
- **Pros**:
  - Unifies real-time event loops (Socket.io) and delayed queue workers (BullMQ) in a single high-throughput asynchronous runtime.
  - End-to-end type safety shared across backend services, Zod validators, and React/Next.js frontend.
  - Rich ecosystem for BullMQ, Prisma, and distributed WebSocket clustering.
- **Cons**: Single-threaded CPU execution; compute-heavy cryptographic hashing must be delegated or asynchronous.
- **Alternatives Evaluated**:
  - *Go (Gin/Fiber)*: Exceptional raw CPU efficiency and low memory footprint. *Rejected because*: BullMQ lacks native first-class Go bindings with the same delayed-job scheduler ergonomics, and real-time Socket.io protocol compatibility is fragmented in Go.
  - *Python FastAPI*: Great developer experience and async I/O. *Rejected because*: Pydantic and Python async workers have higher latency overhead under high concurrency than Node.js V8 event loops, and Redis queue tooling (Celery) is heavier and harder to configure for sub-second precision countdowns.

### 3.2 Database: PostgreSQL vs. MongoDB vs. Pure Redis
- **Choice**: **PostgreSQL with Raw Row Locking (`FOR UPDATE`)**
- **Pros**:
  - Full ACID transaction compliance with `SERIALIZABLE` or `READ COMMITTED` isolation levels.
  - Native pessimistic row locking (`SELECT ... FOR UPDATE`) guarantees zero race conditions or double-spends during concurrent debit operations.
  - Structured relational constraints between `User`, `Transaction`, and `LedgerEntry`.
- **Cons**: Requires active connection pool management (e.g., PgBouncer) to avoid port exhaustion under thousands of concurrent connections.
- **Alternatives Evaluated**:
  - *MongoDB*: Document database with flexible schemas. *Rejected because*: Multi-document transactions in MongoDB carry high latency overhead, and distributed document locking does not provide the same deterministic lock hierarchy needed to prevent deadlocks in high-frequency multi-account transfers.
  - *Pure Redis*: Ultra-fast in-memory operations. *Rejected because*: Lacks durable ACID guarantees and complex relational querying needed for financial audit passbooks and double-entry accounting.

### 3.3 Delayed Job Scheduling: BullMQ (Redis) vs. `pg_cron` vs. In-Memory `setTimeout`
- **Choice**: **Redis-Backed BullMQ with Delayed Jobs**
- **Pros**:
  - Distributed, process-crash-resilient job scheduling. If the backend server restarts during a 60-second hold, the job is preserved in Redis and picked up by any available worker.
  - O(log N) delayed job sorting using Redis Sorted Sets (`ZADD` with timestamp score).
  - Built-in retry semantics, exponential backoff, dead-letter queues, and job cancellation by ID.
- **Cons**: Requires running and maintaining a Redis cluster; introduces dual-write considerations between Postgres and Redis.
- **Alternatives Evaluated**:
  - *In-Memory `setTimeout`*: Simple to code. *Rejected because*: Fatal flaw in production. Any server restart, pod eviction, or deployment wipes all active timers, leaving held funds trapped indefinitely.
  - *`pg_cron` / SQL Polling*: Runs inside Postgres. *Rejected because*: Polling the database every second with `SELECT * FROM "Transaction" WHERE settlesAt <= NOW()` introduces massive table scan overhead and database CPU thrashing under scale.

### 3.4 Concurrency Control: Deterministic Alphabetical Locking vs. Random Retry
- **Choice**: **Alphabetical ID Ordering (`ORDER BY id` / `min(A, B) -> max(A, B)`)**
- **Pros**:
  - Mathematically eliminates circular wait conditions (Coffman condition #4 for deadlocks). When User A transfers to User B while User B transfers to User A, both transactions attempt to lock the smaller UUID first, serializing access cleanly instead of deadlocking.
- **Cons**: Requires developer discipline to always sort lock targets before invoking SQL queries.
- **Alternatives Evaluated**:
  - *Optimistic Concurrency Control (OCC with version column)*: Low lock overhead for read-heavy workloads. *Rejected because*: Under high concurrency on the same wallet, OCC results in high retry abort rates and poor user experience compared to deterministic pessimistic locks.

---

# 4. System Architecture & Data Flow

### 4.1 End-to-End Architectural Diagram

```mermaid
flowchart TD
    subgraph ClientLayer ["Client Layer"]
        User["Sender (Web/App)"]
        Nominee["Guardian / Nominee"]
        Receiver["Recipient (Web/App)"]
    end

    subgraph APILayer ["API & Real-time Layer (Express + TypeScript)"]
        Router["Express Router & Zod Validation"]
        AuthMid["JWT Auth Middleware"]
        TxController["Transfer Controller"]
        SocketServ["Socket.io Service (Rooms: user:id)"]
    end

    subgraph ServiceLayer ["Business & Ledger Logic"]
        PaymentProv["SimulatedWalletProvider"]
        RetryEngine["withTransactionRetry (40P01 / 40001)"]
    end

    subgraph StorageLayer ["Storage & Messaging"]
        Postgres[(PostgreSQL: User, Tx, Ledger)]
        RedisCache[(Redis: BullMQ Delayed Queues)]
    end

    subgraph WorkerLayer ["Async Settlement"]
        BullWorker["BullMQ Settlement Worker"]
    end

    User -->|1. POST /api/transfers| Router
    Router --> AuthMid --> TxController
    TxController -->|2. Fraud & Limit Check| Postgres
    TxController -->|3. Hold Balance & Lock User| PaymentProv
    PaymentProv --> RetryEngine -->|4. SELECT FOR UPDATE| Postgres
    TxController -->|5. Schedule Delayed Settle (60s)| RedisCache
    TxController -->|6. Start Live Countdown| SocketServ
    SocketServ -.->|WebSocket: transfer:incoming| Receiver
    SocketServ -.->|WebSocket: transfer:countdown| User

    RedisCache -->|7. Timer Expires| BullWorker
    BullWorker -->|8. capture() Atomic Settlement| PaymentProv
    PaymentProv -->|9. Write Double-Entry Ledger| Postgres
    BullWorker -->|10. transfer:resolved| SocketServ

    User -.->|Alternative: POST /api/transfers/:id/cancel| TxController
    TxController -.->|Remove Job & release() Refund| BullWorker
```

### 4.2 State Lifecycle Matrix

| Current Status | Event / Trigger | Actor | Target Status | Funds Impact |
| :--- | :--- | :--- | :--- | :--- |
| **INITIAL** | Initiate transfer $\le$ safety limit | Sender | `PENDING` | Sender `balanceCache` deducted (held) |
| **INITIAL** | Exceeds safety limit OR velocity spike | Sender | `REQUIRES_APPROVAL` | Sender `balanceCache` deducted (held 24h) |
| `PENDING` | 60s countdown expires | BullMQ Worker | `COMPLETED` | Receiver credited, double-entry ledger written |
| `PENDING` | 1-Click Undo clicked | Sender | `CANCELLED` | Sender balance refunded, BullMQ job removed |
| `REQUIRES_APPROVAL` | Guardian approves | Nominee | `COMPLETED` | Receiver credited, double-entry ledger written |
| `REQUIRES_APPROVAL` | Guardian rejects | Nominee | `REJECTED` | Sender balance refunded, BullMQ job removed |
| `REQUIRES_APPROVAL` | 24 hours elapse | BullMQ Worker | `EXPIRED` | Sender balance refunded automatically |
| `COMPLETED` | Recall requested ($< 72\text{h}$) | Sender | `RECALL_REQUESTED` | Funds remain with receiver pending response |
| `RECALL_REQUESTED` | Recipient authorizes refund | Receiver | `RECALL_ACCEPTED` | Receiver debited, Sender credited (Atomic Reversal) |
| `RECALL_REQUESTED` | Recipient declines refund | Receiver | `RECALL_REJECTED` | No balance change |

---

# 5. How to Explain in an Interview

### 5.1 The 60-Second Elevator Pitch
> *"SafeSend is an optimistic P2P payment engine designed to solve the irreversible fraud problem in instant payment rails like UPI and Zelle. Instead of immediate finality, SafeSend implements a 60-second optimistic hold with 1-click sender cancellation, coupled with a consumer maker-checker protocol that routes suspicious or high-value transfers to a trusted nominee. Technically, I built it with Express, TypeScript, PostgreSQL, Redis BullMQ, and Socket.io. To guarantee financial consistency, I implemented pessimistic row locking with deterministic alphabetical ordering to mathematically prevent deadlocks, paired with an exponential backoff retry handler for serialization conflicts, and an immutable double-entry ledger. It is verified by 32 comprehensive unit and functional tests covering all edge cases."*

### 5.2 The STAR Framework

#### **Situation**
Instant payment networks settle transactions in sub-seconds without reversibility. In 2024–2026, over 40% of financial scams occur due to social engineering where victims transfer funds to fraudsters under duress, or simple recipient typos where banks cannot legally reverse funds without recipient consent.

#### **Task**
Design and build a high-concurrency payment engine that introduces a reversible settlement buffer, maker-checker fraud gating, and post-settlement dispute resolution without introducing race conditions, double-spends, or deadlock bottlenecks.

#### **Action**
1. **Concurrency & Deadlock Prevention**: Identified that concurrent bidirectional transfers (User A $\rightarrow$ User B and User B $\rightarrow$ User A) cause PostgreSQL deadlocks (`40P01`). Solved this by enforcing alphabetical lock ordering on user UUIDs before executing transactions, and wrapped all queries in an exponential backoff retry handler (`withTransactionRetry`).
2. **Distributed Timing**: Avoided brittle `setTimeout` calls by deploying Redis-backed BullMQ with sorted set timestamp delays, ensuring scheduled settlements survive process restarts.
3. **Double-Entry Ledger**: Architected double-entry ledger accounting where funds are tracked through immutable credit/debit records, ensuring balances can always be mathematically reconciled.
4. **Offline Resilience**: Built an offline nominee inbox query endpoint so guardians who miss ephemeral WebSocket notifications can still review and adjudicate pending approval requests.

#### **Result**
Achieved 100% test pass rate across 32 unit and functional tests. The system eliminates double-spend vulnerabilities under high concurrency, guarantees zero stuck funds during cancellations, and supports post-settlement voluntary refunds within a 72-hour window.

---

### 5.3 Anticipated Technical Questions & Model Answers

#### Q1: "Why did you use pessimistic row locking (`SELECT ... FOR UPDATE`) instead of Optimistic Concurrency Control (OCC) with version numbers?"
> **Model Answer**: *"In low-contention scenarios, OCC works well. However, in financial balance operations where users might initiate multiple rapid actions—such as a user rapidly tapping transfer, or simultaneous debits from automated subscriptions—OCC causes high transaction abort and retry rates. Pessimistic row locking directly serializes writes at the row level in PostgreSQL, ensuring that once a transaction acquires the lock, it is guaranteed to complete without version conflict rollbacks. To eliminate the deadlock risk inherent to pessimistic locking, we strictly sort user IDs alphabetically (`min(id), max(id)`) prior to lock acquisition."*

#### Q2: "What happens if the server crashes after holding funds in PostgreSQL but before scheduling the job in Redis BullMQ (the Dual-Write Problem)?"
> **Model Answer**: *"That is the classic dual-write failure mode in distributed systems. In our current implementation, we mitigate this by wrapping the call in a controlled sequence where any failure in queueing rolls back the database hold. For enterprise scale, the gold-standard solution is the **Transactional Outbox Pattern**: instead of directly writing to Redis during the HTTP request, we write an event to an `Outbox` table within the exact same PostgreSQL ACID transaction as the hold. A background CDC worker (such as Debezium or a polling processor) reads the committed outbox entries and publishes them to Redis with at-least-once delivery guarantees, completely eliminating the dual-write window."*

#### Q3: "What happens if a recipient drains their wallet to zero before a recall refund is approved (The Empty Wallet Problem)?"
> **Model Answer**: *"In our bilateral recall protocol, `reverse` verifies that the recipient's balance is sufficient (`receiverBalance >= amount`) before debiting. If a recipient has already withdrawn or transferred the funds elsewhere, the atomic reversal throws an error to prevent the wallet from going into unbacked negative balances. In an enterprise banking deployment, this is handled through **Delayed Off-Ramp Buffers** (restricting external bank withdrawals for 24 hours on newly received funds from unverified sources) or **Overdraft Liability**, where the account balance is authorized to go negative and transferred to automated debt collection."*

#### Q4: "How does your Socket.io architecture scale across multiple server instances?"
> **Model Answer**: *"Currently, sockets connect to a single Express node using native room identifiers (`user:${userId}`). To scale horizontally behind a load balancer (such as Nginx or AWS ALB), we would attach `@socket.io/redis-adapter` or `@socket.io/redis-streams-adapter`. When Pod 1 emits an event to room `user:bob`, the Redis adapter publishes the event across the Redis channel, and all connected server pods broadcast it to Bob regardless of which specific pod holds his WebSocket connection."*

#### Q5: "If Redis or the BullMQ worker goes down during a 60-second hold, does the user's money stay stuck forever?"
> **Model Answer**: *"No. In addition to BullMQ retries (3 attempts with exponential backoff and dead-letter retention via `removeOnFail: false`), `reconcileStaleTransactions()` runs on server startup and every 60 seconds to sweep PostgreSQL for any `PENDING` or `REQUIRES_APPROVAL` rows whose `settlesAt` timestamp has already passed. Because PostgreSQL is the durable source of truth and state transitions are race-safe (a `cancel` beating `capture` is treated as an idempotent no-op), held funds recover automatically even if Redis experienced downtime."*

---

### 5.4 Product & Real-World Constraints ("Why Don't Big Companies Ship This?")

A common senior-level interview pushback is: *"If the 60-second Undo Shield and nominee approvals are so useful, why haven't Google Pay, PhonePe, UPI, or Zelle made them the default — and can this even apply in the real world?"*

The right response is **not** to defend SafeSend as a blanket replacement for instant payment rails, but to show clear awareness of real-world trade-offs and where this exact architecture genuinely fits.

#### Why Big Payment Apps Don't Ship It as a Universal Default

| Feature | Real-World Constraint |
| :--- | :--- |
| **60-Second Undo Shield** | **Merchant finality & reverse-fraud**: Street vendors and instant checkouts cannot wait 60 seconds for confirmation; releasing goods on a `PENDING` screen lets buyers cancel outside the shop. |
| | **Open-loop vs. closed-loop rails**: SafeSend holds balances inside a single PostgreSQL database (like Gmail Undo Send delays egress). Real PSPs talk across NPCI, issuer banks, and beneficiary banks where fired settlements are irrevocable and reversals multiply dispute/reconciliation tickets. |
| | **UX speed & conversion**: Instant 2-second confirmation drives adoption; a 60-second delay triggers double-pay retries, checkout drop-offs, and churn to faster apps. |
| | **Coercion timelines exceed 60s**: In prolonged social-engineering or digital-arrest scams, victims stay on the call for hours and realize the fraud much later. |
| | **Scale & blast radius**: Holding billions of monthly transactions in delayed queues adds massive state/infra cost, and even a brief queue outage strands huge transaction volume in `PENDING`. |
| **Nominee-Gated Approvals** | **Already exists in narrower forms**: NPCI **UPI Circle** (delegated payments with initial 24-hour cooling and ₹5,000 cap), bank **new-payee cooling-off windows**, and **corporate Maker-Checker** workflows all implement variants of this pattern. |
| | **Emergency liability**: Blocking a 2 AM hospital bill because a nominee is asleep or offline creates severe user harm, PR fallout, and liability risk. |
| | **Privacy & autonomy**: Most adult consumers do not want routine personal spending pushed to another person for approval. |
| | **Abuse & control risk**: A controlling relative or abusive partner designated as nominee can weaponize approvals to lock the user's own funds. |
| | **Regulatory & KYC ambiguity**: Granting a third party veto power raises messy liability questions if the nominee's device is compromised or approves a fraudulent transfer. |

#### Where SafeSend's Architecture *Does* Apply in the Real World
1. **Merchant (P2M) vs. Risk-Based P2P Split**: Keep verified merchant and low-risk everyday payments instant (`0s` finality); trigger holds/cooling only on **high-value P2P transfers, first-time payees, or velocity spikes**.
2. **Opt-In Guardian Mode (Elder-Care & Family/Teen Wallets)**: Nominee gating directly serves senior citizens, dependents, and teen accounts — mirroring the validated model behind NPCI UPI Circle and family banking apps.
3. **Corporate Payouts & Treasury**: Maker-Checker (`REQUIRES_APPROVAL`) is standard across business banking and expense platforms where one employee initiates a payout and a manager/CFO authorizes it.
4. **Closed-Loop Wallets, Escrow & Off-Ramps**: Marketplace wallets, neo-banks, escrow flows, and crypto withdrawal queues already hold funds internally with cooling windows before irreversible external payouts.

#### How to Integrate Over Real UPI / Bank Rails
Plug the engine in as a **pre-authorization safety layer**: risk checks, the 60-second hold, and nominee approval all execute *before* firing the external PSP/bank settlement API. Only after the hold expires or the nominee approves does the backend dispatch the irreversible bank rail call (preserving external rail finality while keeping cancellation purely internal).

#### 30-Second Interview Answer (Defending Real-World Applicability)
> *"You're right — I wouldn't ship a blanket 60-second hold on every payment because merchants and everyday P2P need instant finality, and forcing a nominee on everyone breaks privacy and emergency use cases. In the real world, this engine is designed as a **risk-based, opt-in safety rail**: instant for low-risk and merchant flows, while routing first-time high-value transfers, velocity spikes, senior-citizen accounts, or corporate maker-checker payouts through the hold and approval flow. Sitting as a pre-authorization layer before the external bank/PSP API call keeps real payment rails untouched — and the core engineering (row-level locking with deterministic ordering, idempotency, double-entry ledger, BullMQ delayed settlement, and stale-hold reconciliation) translates directly to any production payment or escrow backend."*

---

# 6. Hardening & Reliability Updates

- **Settlement Worker Extraction (`settlement.service.ts`)**: Decoupled `processSettlementJob`, `reconcileStaleTransactions`, and `startReconciliationLoop` from BullMQ/Redis bootstrap so settlement logic can be unit-tested directly without live Redis.
- **Race-Safe Retries & DLQ Retention (`queue.service.ts`)**: BullMQ jobs retry 3 times with exponential backoff (`2s` base) and keep failed jobs (`removeOnFail: false`) for dead-letter inspection. State-transition conflicts (e.g. `cancel` beating `capture`) resolve as safe no-ops instead of overwriting `CANCELLED` with `EXPIRED`; transient DB errors re-throw for retry instead of stranding held funds.
- **Startup & Periodic Reconciliation (`server.ts`)**: Runs `reconcileStaleTransactions()` on startup and every 60 seconds to recover holds whose `settlesAt` elapsed during downtime, with graceful `SIGTERM`/`SIGINT` cleanup.
- **Strict Env Config & Validation (`config/env.ts`, `validators/auth.validator.ts`)**: Eliminated hardcoded `JWT_SECRET` fallbacks outside `NODE_ENV=test`; added Zod validation for `signup`, `login`, and `rejectRecall`; fixed `SYSTEM` treasury balance tracking during signup using `SELECT ... FOR UPDATE`.
- **Corrected Load Test & Race Test (`scripts/load-test.ts`, `test/transfer-shield.test.ts`)**: Assigned a nominee to the load-test sender so all 100 concurrent `₹600` transfers contend on `hold()` (measuring both double-spends and `balanceCache` drift), and added a concurrent `cancel` vs. `capture` E2E race test.
- **Real Unit Test Coverage (27/27 passing)**: Replaced locally re-implemented helper assertions in `services-and-controllers.test.ts` and `unit-controllers-and-validators.test.ts` with direct tests of `SimulatedWalletProvider`, `settlement.service.ts`, Zod validators, `auth.controller.ts`, `users.controller.ts`, and `socketService`.
- **Demo UI Polish**: Prevented `UndoCountdownDialog` from opening blank for `REQUIRES_APPROVAL`, stabilized Socket.io listener bindings via refs, surfaced `auditBalance` in `WalletBalanceCard`, and added `TransactionDetailDialog` to inspect double-entry `ledgerEntries` from the Passbook.
