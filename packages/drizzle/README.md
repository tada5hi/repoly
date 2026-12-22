# @repoly/drizzle

A [Drizzle](https://orm.drizzle.team) implementation of the repository contract of `@repoly/core`, on postgres.

**Private, not published.** It exists to prove the contract: it runs the same contract suite as `@repoly/typeorm` and `@repoly/memory`, so an assumption of TypeORM in the contract shows up as a failing spec. It has no attribute store, no key resolvers and no hooks.

```typescript
const repository = new DrizzleEntityRepository<User>(db, {
    table: 'users', // the key in defineRelations
    entity: 'user',
    scopeProperties: ['realmId'],
});
```

The primary key, the unique keys and the references are read from the table definition. A Drizzle relation does not say which side holds a reference: `validateRelations` checks a to-one relation when the table has a foreign key on its columns, or when they point at the primary key of the other table.
