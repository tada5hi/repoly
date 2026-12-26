# Changelog

## [0.4.0](https://github.com/tada5hi/repoly/compare/core-v0.3.0...core-v0.4.0) (2026-12-26)


### ⚠ BREAKING CHANGES

* a shared store for the memory repositories, and the contract suite as a package ([#49](https://github.com/tada5hi/repoly/issues/49))
* upsert, remove by condition, a read lock, and errors that name what broke ([#48](https://github.com/tada5hi/repoly/issues/48))

### Features

* a shared store for the memory repositories, and the contract suite as a package ([#49](https://github.com/tada5hi/repoly/issues/49)) ([3fe3090](https://github.com/tada5hi/repoly/commit/3fe3090d62dcf0e964b4c338bbf74be830fb7fd4))
* upsert, remove by condition, a read lock, and errors that name what broke ([#48](https://github.com/tada5hi/repoly/issues/48)) ([7d1ae84](https://github.com/tada5hi/repoly/commit/7d1ae84c40711013cc44eb9f31b3c7d09235fce9))

## [0.3.0](https://github.com/tada5hi/repoly/compare/core-v0.2.0...core-v0.3.0) (2026-12-25)


### ⚠ BREAKING CHANGES

* IEntityRepository has the new members updateById and removeById. insert answers a copy and leaves its argument as it was. An error of validateRelations carries the code ENTITY_RELATION. withManager of the typeorm repository is public. transaction() of the typeorm repository opens a real transaction on better-sqlite3. findMany of the typeorm repository keeps the maxLimit of its schema.

### Features

* update and remove by id, relation errors, and real transactions on sqlite ([#38](https://github.com/tada5hi/repoly/issues/38)) ([51e47ee](https://github.com/tada5hi/repoly/commit/51e47ee0d982db01a283e488cd0da00f1dc8d378))

## [0.2.0](https://github.com/tada5hi/repoly/compare/core-v0.1.0...core-v0.2.0) (2026-12-23)


### ⚠ BREAKING CHANGES

* an implementation of IEntityRepository has to add saveMany and removeMany. An override of beforeRemove in @repoly/typeorm has to write through the manager it is handed, not through this.repository, and needs a typeorm repository that can be rebuilt on another manager.

### Features

* add bulk writes, an atomic remove and case-sensitive filters ([#22](https://github.com/tada5hi/repoly/issues/22)) ([b362b94](https://github.com/tada5hi/repoly/commit/b362b9468587d30aef3b51eca3f446b317dbf838))

## 0.1.0 (2026-12-22)


### Features

* **core:** add the entity validation error ([958a233](https://github.com/tada5hi/repoly/commit/958a233310b00be28e9b13c92ce7f2ee7cdddc0d))
* **core:** add the repository contract, errors and attribute codec ([cda424e](https://github.com/tada5hi/repoly/commit/cda424e9a95ae66b9d2d5d0dba94350cd69e9ef0))
* **core:** type the where and query inputs against the entity ([b5d4746](https://github.com/tada5hi/repoly/commit/b5d4746bdf1e5b4579cec14a253516e297329a67))
* **memory:** add the in-memory repository and the contract suite ([ecf526f](https://github.com/tada5hi/repoly/commit/ecf526fe446e6dcc28750d0bf0b87add4b7ecb7c))
* validate custom attributes and rename the store options ([#10](https://github.com/tada5hi/repoly/issues/10)) ([753e62b](https://github.com/tada5hi/repoly/commit/753e62baa81ede7c1ab86414aa58f992c49ecbb2))


### Bug Fixes

* **core:** accept any uuid version and variant ([6a44606](https://github.com/tada5hi/repoly/commit/6a44606cc3db40d595d686eaf04f456cf9433bd9))
* **core:** keep the cause of an error out of what is serialised ([caa1a1d](https://github.com/tada5hi/repoly/commit/caa1a1d98522376fd33f17acf2b7a738ae14d166))
* **core:** refuse a where that is no plain record and an operand that holds operators ([a3c95ce](https://github.com/tada5hi/repoly/commit/a3c95ce9bae95865564f0ae1377573f15f9ab740))
* **memory:** keep absent columns on save and compare null keys in checkUniqueness ([c3cebd8](https://github.com/tada5hi/repoly/commit/c3cebd8809cd0f04e9253b85cecb8c531cd47287))
* **memory:** match the typeorm repository ([917ecb5](https://github.com/tada5hi/repoly/commit/917ecb58f724aa05a0aab67d14131ab25cd4850f))
* **memory:** skip undefined values in merge ([18311ee](https://github.com/tada5hi/repoly/commit/18311eecf4170eb9a929a2d5349fccb7055bbab4))
* **typeorm:** answer a missing relation with an entity validation error ([d18375f](https://github.com/tada5hi/repoly/commit/d18375f451c27fc564e58df11bbeb64c3aae48eb))
* **typeorm:** correct checks in a transaction and merged references ([ce16756](https://github.com/tada5hi/repoly/commit/ce167563910fdde40f9cf59f1e0fdc4ff3cd6270))
* **typeorm:** leave no timestamp expression on a saved entity ([55ad8ff](https://github.com/tada5hi/repoly/commit/55ad8ff41d17649cb27910c548a5fe06ea892cb3))
* **typeorm:** let a merged reference value win over an attached entity ([56a9950](https://github.com/tada5hi/repoly/commit/56a995031d673a11c7690cbedb3593616c551a07))
* **typeorm:** let the checks of a transaction see its own writes ([bbd3d51](https://github.com/tada5hi/repoly/commit/bbd3d51b37a2c151b420f7b0f87e13af7c04d8f6))
