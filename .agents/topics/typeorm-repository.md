# TypeORM Repository

Invariants of `TypeormEntityRepository` (`packages/typeorm/src/repository/`).

- **Every write goes through `persist`**, which answers a unique violation with `EntityConflictError`; a write that skips it surfaces the driver error.
- **Extension (`extendOne`, `extendMany`) never runs on `findOneBy` / `findManyBy`**: a write loads through them and would save what was added.
