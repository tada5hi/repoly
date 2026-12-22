<div align="center">

<img src="./.github/assets/logo.svg" alt="repoly logo: a chameleon changing from amber to green" width="160" height="160" />

<h1>repoly</h1>

[![npm version](https://img.shields.io/npm/v/repoly)](https://www.npmjs.com/package/repoly)
[![CI](https://github.com/tada5hi/repoly/actions/workflows/main.yml/badge.svg)](https://github.com/tada5hi/repoly/actions/workflows/main.yml)
[![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-%23FE5196?logo=conventionalcommits&logoColor=white)](https://conventionalcommits.org)

**Entity repositories for TypeScript: one contract, a TypeORM and an in-memory implementation.**

Services depend on an interface. Run it on TypeORM, with row locks and key-value attributes,<br>
or in memory, without a database: for tests, prototypes and data that may end with the process.

[Why](#why-repoly) · [Packages](#packages) · [Installation](#installation) · [Quick start](#quick-start) · [Development](#development)

</div>

---

> [!NOTE]
> If you find repoly useful, please consider giving it [a star on GitHub](https://github.com/tada5hi/repoly). Thanks! ⭐

## Why repoly?

A service needs somewhere to load and store its entities. You can call the ORM from it, or put a repository interface of your own in between. The first ties the service, its error handling and its tests to that ORM. The second leaves you to write the interface, an implementation per store and a fake for the tests, and to keep them in agreement. repoly is that interface with the implementations already written, extracted from authup.

| | ORM in the service | Your own interface | repoly |
|---|---|---|---|
| **Another ORM, or none** | Rewrite the service | Write another implementation | Pass in another repository |
| **Missing rows, duplicates** | Up to the ORM and driver | Up to each implementation | Fixed by the contract |
| **Transactions and locks** | API of the ORM | Your own abstraction | `transaction(fn, { lock: 'write' })` |
| **Service tests** | Mocks or a database | A fake that can drift | In-memory, same contract suite |

The contract is a base, not a ceiling. An entity that needs more gets an interface of its own, and `transaction` hands its callback that interface too:

```typescript
import type { IEntityRepository } from 'repoly';

type User = { id: string, name: string, lastSeenAt: Date | null };

interface IUserRepository extends IEntityRepository<User> {
    findInactiveSince(date: Date): Promise<User[]>;
}

async function removeInactive(users: IUserRepository, date: Date): Promise<void> {
    await users.transaction(async (tx) => {
        for (const user of await tx.findInactiveSince(date)) {
            await tx.remove(user);
        }
    });
}
```

If a service is tied to one ORM for good and tested against a real database, calling the ORM directly is less to learn. What repoly adds to a particular ORM is compared in the package READMEs: [TypeORM](./packages/typeorm/README.md#why-repolytypeorm), including key-value attributes, and [Drizzle](./packages/drizzle/README.md#why-repolydrizzle).

<img src="./.github/assets/contract.svg" alt="A service depends on the interface IEntityRepository of repoly. TypeormEntityRepository of @repoly/typeorm implements it on postgres, mysql or better-sqlite3. MemoryEntityRepository of @repoly/memory implements it in the process, without a database. DrizzleEntityRepository of @repoly/drizzle implements it on postgres. One contract suite runs against all three." width="100%" />

## Packages

| Package | Version | Description |
|---|---|---|
| [repoly](./packages/core) | [![npm version](https://img.shields.io/npm/v/repoly)](https://www.npmjs.com/package/repoly) | The contract: the repository interface, errors and the attribute value codec. No database dependency. |
| [@repoly/typeorm](./packages/typeorm) | [![npm version](https://img.shields.io/npm/v/@repoly/typeorm)](https://www.npmjs.com/package/@repoly/typeorm) | The TypeORM implementation: repository base class, transactions with row locks, attribute store. |
| [@repoly/memory](./packages/memory) | [![npm version](https://img.shields.io/npm/v/@repoly/memory)](https://www.npmjs.com/package/@repoly/memory) | The in-memory implementation: rows kept in the process, for tests, prototypes and data that need not be stored. |
| [@repoly/drizzle](./packages/drizzle) | [![npm version](https://img.shields.io/npm/v/@repoly/drizzle)](https://www.npmjs.com/package/@repoly/drizzle) | The Drizzle implementation, on postgres: transactions with row locks, no attribute store. Needs Drizzle v1, a release candidate so far. |

Every implementation depends on `repoly` and on no other one.

One contract suite specifies what every implementation promises (save versus insert, conflicts, missing rows, transactions). It runs against the in-memory repository, against TypeORM on better-sqlite3, postgres and mysql, and against Drizzle on postgres. This keeps the implementations from drifting apart, and the contract free of assumptions of TypeORM.

The in-memory repository persists nothing, scans its rows on every read, and does not isolate a transaction from writes outside of it. Its [limits](./packages/memory/README.md#limits) say where it differs from a database.

## Installation

```bash
# on a database
npm install repoly @repoly/typeorm typeorm --save

# on postgres with Drizzle v1
npm install repoly @repoly/drizzle drizzle-orm@rc --save

# in memory (--save-dev when only your tests use it)
npm install repoly @repoly/memory --save
```

The packages are ESM only and need Node.js 24 or later. `typeorm` (`^1.1.4`) is a peer dependency of `@repoly/typeorm`, `drizzle-orm` (`^1.0.0-rc.5`) of `@repoly/drizzle`; add the driver of your database.

## Quick start

Write the service against the contract:

```typescript
import type { IEntityRepository } from 'repoly';

type User = { id: string, name: string };

class UserService {
    constructor(private readonly users: IEntityRepository<User>) {}

    async register(name: string): Promise<User> {
        const user = this.users.create({ name });

        // throws EntityConflictError when the name is taken
        await this.users.checkUniqueness(user);

        return this.users.insert(user);
    }
}
```

Back it with TypeORM in the application:

```typescript
import { TypeormEntityRepository } from '@repoly/typeorm';
import type { Repository } from 'typeorm';
import { Column, DataSource, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'users' })
class UserEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 128, unique: true })
    name!: string;
}

class UserRepository extends TypeormEntityRepository<UserEntity> {
    constructor(repository: Repository<UserEntity>) {
        super(repository, {
            alias: 'user',
            target: UserEntity,
            entity: 'user',
            requiredProperties: ['id'],
        });
    }
}

const dataSource = new DataSource({
    type: 'postgres',
    url: process.env.DATABASE_URL,
    entities: [UserEntity],
});
await dataSource.initialize();

const service = new UserService(new UserRepository(dataSource.getRepository(UserEntity)));
```

Or keep the rows in memory, here in a test of the service:

```typescript
import { isEntityConflictError } from 'repoly';
import { MemoryEntityRepository } from '@repoly/memory';
import { expect, it } from 'vitest';

it('should refuse a taken name', async () => {
    const users = new MemoryEntityRepository<User>({ uniqueProperties: [['name']] });
    users.seed({ name: 'peter' });

    await expect(new UserService(users).register('peter')).rejects.toSatisfy(isEntityConflictError);
});
```

The package READMEs hold the full reference: [the contract](./packages/core/README.md), [the TypeORM repository and the attribute store](./packages/typeorm/README.md), [the in-memory repository](./packages/memory/README.md).

## Development

```bash
npm ci
npm run build
npm run test
npm run lint
```

The [README of `@repoly/typeorm`](./packages/typeorm/README.md#running-the-specs-on-postgres-and-mysql) describes how to run its specs on postgres and mysql, the [one of `@repoly/drizzle`](./packages/drizzle/README.md#running-the-specs) how to run them on postgres.

## Contributing

Before starting to work on a pull request, it is important to review the guidelines for
[contributing](./CONTRIBUTING.md) and the [code of conduct](./CODE_OF_CONDUCT.md).
These guidelines will help to ensure that contributions are made effectively and are accepted.

## License

Made with 💚

Published under [MIT License](./LICENSE).
