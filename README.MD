<div align="center">

<img src="./.github/assets/logo.svg" alt="repoly logo: a chameleon changing from amber to green" width="160" height="160" />

<h1>repoly</h1>

[![npm version](https://img.shields.io/npm/v/repoly)](https://www.npmjs.com/package/repoly)
[![CI](https://github.com/tada5hi/repoly/actions/workflows/main.yml/badge.svg)](https://github.com/tada5hi/repoly/actions/workflows/main.yml)
[![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-%23FE5196?logo=conventionalcommits&logoColor=white)](https://conventionalcommits.org)

**Entity repositories for TypeScript: one contract, whatever stores the rows.**

Services depend on an interface. The implementation is passed in from outside:<br>
on a database, through the ORM you use, or in memory, without one.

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

If a service is tied to one ORM for good and tested against a real database, calling the ORM directly is less to learn. What repoly adds to a particular ORM is compared in the README of its [package](#packages).

<img src="./.github/assets/contract.svg" alt="A service depends on the interface IEntityRepository of repoly. TypeormEntityRepository of @repoly/typeorm implements it on postgres, mysql or better-sqlite3. MemoryEntityRepository of @repoly/memory implements it in the process, without a database. DrizzleEntityRepository of @repoly/drizzle implements it on postgres. One contract suite runs against all three." width="100%" />

## Packages

| Package | Version | Description |
|---|---|---|
| [repoly](./packages/core) | [![npm version](https://img.shields.io/npm/v/repoly)](https://www.npmjs.com/package/repoly) | The contract: the repository interface, errors and the attribute value codec. No database dependency. |
| [@repoly/typeorm](./packages/typeorm) | [![npm version](https://img.shields.io/npm/v/@repoly/typeorm)](https://www.npmjs.com/package/@repoly/typeorm) | The TypeORM implementation: repository base class, transactions with row locks, attribute store. |
| [@repoly/memory](./packages/memory) | [![npm version](https://img.shields.io/npm/v/@repoly/memory)](https://www.npmjs.com/package/@repoly/memory) | The in-memory implementation: rows kept in the process, for tests, prototypes and data that need not be stored. |
| [@repoly/drizzle](./packages/drizzle) | [![npm version](https://img.shields.io/npm/v/@repoly/drizzle)](https://www.npmjs.com/package/@repoly/drizzle) | The Drizzle implementation, on postgres: transactions with row locks, no attribute store. Needs Drizzle v1, a release candidate so far. |
| [@repoly/test-kit](./packages/test-kit) | [![npm version](https://img.shields.io/npm/v/@repoly/test-kit)](https://www.npmjs.com/package/@repoly/test-kit) | The contract suite, to run against a repository of your own. |

Every implementation depends on `repoly` and on no other one.

One contract suite specifies what every implementation promises (save versus insert, conflicts, missing rows, transactions), and runs against each of them. It is published as [@repoly/test-kit](./packages/test-kit). This keeps the implementations from drifting apart, and the contract free of assumptions of a single ORM.

What depends on the store, such as supported databases, locks and limits, is described in the README of each package.

## Installation

Install the contract and the [implementation](#packages) you need, here the in-memory one:

```bash
npm install repoly @repoly/memory --save
```

The packages are ESM only and need Node.js 24 or later. An implementation for an ORM has that ORM as a peer dependency, its README names the version.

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

Pass in an implementation, here the in-memory one in a test of the service:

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

In the application, pass in a repository on your database instead: the service stays as it is. The README of each [package](#packages) shows how to set it up and holds the full reference.

## Development

```bash
npm ci
npm run build
npm run test
npm run lint
```

Some specs run on a database server only. The README of the package describes how to run them.

## Contributing

Before starting to work on a pull request, it is important to review the guidelines for
[contributing](./CONTRIBUTING.md) and the [code of conduct](./CODE_OF_CONDUCT.md).
These guidelines will help to ensure that contributions are made effectively and are accepted.

## License

Made with 💚

Published under [MIT License](./LICENSE).
