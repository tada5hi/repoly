# TypeORM Repository

Invariants of `TypeormEntityRepository` (`packages/typeorm/src/repository/`).

- **Every write goes through `persist`**, which answers a unique violation with `EntityConflictError`; a write that skips it surfaces the driver error.
- **On postgres a failed write aborts the transaction**, which then rejects even when the callback caught the error; recover with a nested `join: false`, one at a time. No automatic savepoint per write: parallel writes would overlap them, and queued ones outlive the rollback and commit.
- **Extension (`extendOne`, `extendMany`) never runs on `findOneBy` / `findManyBy`**: a write loads through them and would save what was added.
- **`checkUniqueness` and `validateJoinColumns` read committed rows on another connection, also in a transaction** (typeorm-extension takes a `DataSource` only); the unique index still answers through `persist`.
- **A locking read must not join**: postgres refuses `FOR UPDATE` on an outer join, so `findOneBy` loads eager relations with separate queries.
