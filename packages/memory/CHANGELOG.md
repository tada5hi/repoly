# Changelog

## [0.5.1](https://github.com/tada5hi/repoly/compare/memory-v0.5.0...memory-v0.5.1) (2026-12-27)


### Performance Improvements

* **memory:** find a row by its primary or a unique key without a scan ([#62](https://github.com/tada5hi/repoly/issues/62)) ([61f554a](https://github.com/tada5hi/repoly/commit/61f554aee2724a6f3fb0182db6a5240e88e9ce2c))

## [0.5.0](https://github.com/tada5hi/repoly/compare/memory-v0.4.0...memory-v0.5.0) (2026-12-27)


### Features

* **memory:** abort a transaction on a failure the callback caught, with abortOnFailure of the store ([#57](https://github.com/tada5hi/repoly/issues/57)) ([e5de72e](https://github.com/tada5hi/repoly/commit/e5de72e6965b44ff69aee5ad9fc8903f7067511b))
* **memory:** enforce references held in a nested property ([#59](https://github.com/tada5hi/repoly/issues/59)) ([e5de72e](https://github.com/tada5hi/repoly/commit/e5de72e6965b44ff69aee5ad9fc8903f7067511b))


### Performance Improvements

* **memory:** index the primary key, the unique keys and the references ([#58](https://github.com/tada5hi/repoly/issues/58)) ([e5de72e](https://github.com/tada5hi/repoly/commit/e5de72e6965b44ff69aee5ad9fc8903f7067511b))

## [0.4.0](https://github.com/tada5hi/repoly/compare/memory-v0.3.0...memory-v0.4.0) (2026-12-27)


### ⚠ BREAKING CHANGES

* a shared store for the memory repositories, and the contract suite as a package ([#49](https://github.com/tada5hi/repoly/issues/49))
* upsert, remove by condition, a read lock, and errors that name what broke ([#48](https://github.com/tada5hi/repoly/issues/48))

### Features

* a shared store for the memory repositories, and the contract suite as a package ([#49](https://github.com/tada5hi/repoly/issues/49)) ([3fe3090](https://github.com/tada5hi/repoly/commit/3fe3090d62dcf0e964b4c338bbf74be830fb7fd4))
* upsert, remove by condition, a read lock, and errors that name what broke ([#48](https://github.com/tada5hi/repoly/issues/48)) ([7d1ae84](https://github.com/tada5hi/repoly/commit/7d1ae84c40711013cc44eb9f31b3c7d09235fce9))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * repoly bumped from ^0.3.0 to ^0.4.0
  * devDependencies
    * @repoly/test-kit bumped from ^0.0.0 to ^0.1.0

## [0.3.0](https://github.com/tada5hi/repoly/compare/memory-v0.2.0...memory-v0.3.0) (2026-12-25)


### ⚠ BREAKING CHANGES

* IEntityRepository has the new members updateById and removeById. insert answers a copy and leaves its argument as it was. An error of validateRelations carries the code ENTITY_RELATION. withManager of the typeorm repository is public. transaction() of the typeorm repository opens a real transaction on better-sqlite3. findMany of the typeorm repository keeps the maxLimit of its schema.

### Features

* update and remove by id, relation errors, and real transactions on sqlite ([#38](https://github.com/tada5hi/repoly/issues/38)) ([51e47ee](https://github.com/tada5hi/repoly/commit/51e47ee0d982db01a283e488cd0da00f1dc8d378))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * repoly bumped from ^0.2.0 to ^0.3.0

## [0.2.0](https://github.com/tada5hi/repoly/compare/memory-v0.1.0...memory-v0.2.0) (2026-12-23)


### ⚠ BREAKING CHANGES

* an implementation of IEntityRepository has to add saveMany and removeMany. An override of beforeRemove in @repoly/typeorm has to write through the manager it is handed, not through this.repository, and needs a typeorm repository that can be rebuilt on another manager.

### Features

* add bulk writes, an atomic remove and case-sensitive filters ([#22](https://github.com/tada5hi/repoly/issues/22)) ([b362b94](https://github.com/tada5hi/repoly/commit/b362b9468587d30aef3b51eca3f446b317dbf838))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * repoly bumped from ^0.1.0 to ^0.2.0

## 0.1.0 (2026-12-22)


### Features

* **memory:** add the in-memory repository and the contract suite ([ecf526f](https://github.com/tada5hi/repoly/commit/ecf526fe446e6dcc28750d0bf0b87add4b7ecb7c))
* **memory:** evaluate conditions and list queries with the rapiq adapter ([fde1e7c](https://github.com/tada5hi/repoly/commit/fde1e7c964d9b3e5926c0bd03fd95b7ff7da158f))
* **memory:** identify a row by configurable primary columns ([20b7e16](https://github.com/tada5hi/repoly/commit/20b7e1640413688cd9c86c609d768acee639da1e))


### Bug Fixes

* **memory:** keep absent columns on save and compare null keys in checkUniqueness ([c3cebd8](https://github.com/tada5hi/repoly/commit/c3cebd8809cd0f04e9253b85cecb8c531cd47287))
* **memory:** match the typeorm repository ([917ecb5](https://github.com/tada5hi/repoly/commit/917ecb58f724aa05a0aab67d14131ab25cd4850f))
* **memory:** refuse grouped queries, misplaced ids and operators in a scope ([75b51e8](https://github.com/tada5hi/repoly/commit/75b51e8bbf58c135d4911f97e1fe40985920a3bd))
* **memory:** skip undefined values in merge ([18311ee](https://github.com/tada5hi/repoly/commit/18311eecf4170eb9a929a2d5349fccb7055bbab4))
* **typeorm:** answer a missing relation with an entity validation error ([d18375f](https://github.com/tada5hi/repoly/commit/d18375f451c27fc564e58df11bbeb64c3aae48eb))
* **typeorm:** leave no timestamp expression on a saved entity ([55ad8ff](https://github.com/tada5hi/repoly/commit/55ad8ff41d17649cb27910c548a5fe06ea892cb3))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * repoly bumped from ^0.0.0 to ^0.1.0
