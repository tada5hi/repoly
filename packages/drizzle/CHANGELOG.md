# Changelog

## [0.4.0](https://github.com/tada5hi/repoly/compare/drizzle-v0.3.0...drizzle-v0.4.0) (2026-12-26)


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

## [0.3.0](https://github.com/tada5hi/repoly/compare/drizzle-v0.2.0...drizzle-v0.3.0) (2026-12-25)


### ⚠ BREAKING CHANGES

* IEntityRepository has the new members updateById and removeById. insert answers a copy and leaves its argument as it was. An error of validateRelations carries the code ENTITY_RELATION. withManager of the typeorm repository is public. transaction() of the typeorm repository opens a real transaction on better-sqlite3. findMany of the typeorm repository keeps the maxLimit of its schema.

### Features

* update and remove by id, relation errors, and real transactions on sqlite ([#38](https://github.com/tada5hi/repoly/issues/38)) ([51e47ee](https://github.com/tada5hi/repoly/commit/51e47ee0d982db01a283e488cd0da00f1dc8d378))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * repoly bumped from ^0.2.0 to ^0.3.0

## [0.2.0](https://github.com/tada5hi/repoly/compare/drizzle-v0.1.0...drizzle-v0.2.0) (2026-12-23)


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

* **drizzle:** publish the package ([f836162](https://github.com/tada5hi/repoly/commit/f8361620f97dca02ee289858b5174f663b3e4539))


### Bug Fixes

* **typeorm:** correct checks in a transaction and merged references ([ce16756](https://github.com/tada5hi/repoly/commit/ce167563910fdde40f9cf59f1e0fdc4ff3cd6270))
* **typeorm:** let the checks of a transaction see its own writes ([bbd3d51](https://github.com/tada5hi/repoly/commit/bbd3d51b37a2c151b420f7b0f87e13af7c04d8f6))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * repoly bumped from ^0.0.0 to ^0.1.0
