<div align="center">

<img src="./assets/logo.svg" alt="@repoly/test-kit logo: a teal chameleon on a branch of check marks" width="128" height="128" />

<h1>@repoly/test-kit</h1>

[![npm version](https://img.shields.io/npm/v/@repoly/test-kit)](https://www.npmjs.com/package/@repoly/test-kit)
[![CI](https://github.com/tada5hi/repoly/actions/workflows/main.yml/badge.svg)](https://github.com/tada5hi/repoly/actions/workflows/main.yml)

**The contract suite of repoly, to run against a repository of your own.**

The specs that keep [@repoly/typeorm](https://github.com/tada5hi/repoly/tree/master/packages/typeorm), [@repoly/drizzle](https://github.com/tada5hi/repoly/tree/master/packages/drizzle) and [@repoly/memory](https://github.com/tada5hi/repoly/tree/master/packages/memory) in agreement.

[Installation](#installation) · [Usage](#usage) · [Entities](#entities) · [API](#api)

</div>

## Installation

```bash
npm install @repoly/test-kit vitest --save-dev
```

The suites are [vitest](https://vitest.dev) specs: `vitest` is a peer dependency. ESM only, Node.js 24 or later.

## Usage

Call a suite in a spec file. It defines the `describe` blocks, and calls `setup` before each test for a repository without rows:

```typescript
import { MemoryEntityRepository } from '@repoly/memory';
import type { ContractEntity } from '@repoly/test-kit';
import { defineEntityRepositoryContractSuite } from '@repoly/test-kit';

// a repository class of yours
class AuditedRepository extends MemoryEntityRepository<ContractEntity> {}

defineEntityRepositoryContractSuite({
    name: 'audited',
    setup: async () => ({
        repository: new AuditedRepository({
            defaults: { scopeId: null, value: null },
            properties: ['id', 'name', 'scopeId', 'value'],
            scopeProperties: ['scopeId'],
            uniqueProperties: [['name', 'scopeId']],
        }),
        // teardown: async () => { ... } runs after each test
    }),
});
```

The suite runs on [entities of its own](#entities), so it checks a repository class, not the table of one of your entities: configure the class for them, and create their tables in the test database. A class that is bound to one entity needs its generic part as a base class.

It covers what every implementation promises. What depends on the store, such as row locks and collations, needs specs of your own on that store.

## Entities

| Type | Suite | Properties |
|---|---|---|
| `ContractEntity` | `defineEntityRepositoryContractSuite` | `id`: primary key, a UUID the store generates. `name`: the name property. `scopeId`, `value`: nullable. `scopeId` is the only scope property, (`name`, `scopeId`) the only unique key. |
| `ContractCodeEntity` | `defineEntityRepositoryPrimaryKeyContractSuite` | `code`: primary key, a UUID the store generates. `name`: a unique key. `value`: nullable. |
| `ContractAssignmentEntity` | `defineEntityRepositoryPrimaryKeyContractSuite` | `accountId`, `roleId`: the primary key, text. `value`: nullable, a unique key. The word for the entity is `assignment`. |

A nullable property that was not written is `null` in the stored row.

## API

| Export | Kind | Purpose |
|---|---|---|
| `defineEntityRepositoryContractSuite(options)` | function | The behaviour of `IEntityRepository`. |
| `defineEntityRepositoryPrimaryKeyContractSuite(options)` | function | A primary key that is not named `id`, and a composite one. |
| `EntityRepositoryContractSuiteOptions`, `EntityRepositoryPrimaryKeyContractSuiteOptions` | types | `name` in the test output, and `setup`. |
| `EntityRepositoryContractContext`, `EntityRepositoryPrimaryKeyContractContext` | types | What `setup` answers: the repositories, and an optional `teardown`. |
| `ContractEntity`, `ContractCodeEntity`, `ContractAssignmentEntity` | types | See [Entities](#entities). |

## License

Made with 💚

Published under [MIT License](https://github.com/tada5hi/repoly/blob/master/LICENSE).
