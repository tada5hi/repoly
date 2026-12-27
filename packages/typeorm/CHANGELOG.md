# Changelog

## [0.4.1](https://github.com/tada5hi/repoly/compare/typeorm-v0.4.0...typeorm-v0.4.1) (2026-12-27)


### Bug Fixes

* **typeorm:** bump typeorm-extension to ^4.10.0 ([#55](https://github.com/tada5hi/repoly/issues/55)) ([b93db6d](https://github.com/tada5hi/repoly/commit/b93db6db01b23ebfacae39cf698a78d67e8b9a1d))

## [0.4.0](https://github.com/tada5hi/repoly/compare/typeorm-v0.3.0...typeorm-v0.4.0) (2026-12-27)


### ⚠ BREAKING CHANGES

* **typeorm:** runInTransaction takes an object as its third argument ({ join: false } in place of false), and throws on better-sqlite3 unless it gets { strict: false }. A refused commit rejects with a DriverError of typeorm-extension.
* a shared store for the memory repositories, and the contract suite as a package ([#49](https://github.com/tada5hi/repoly/issues/49))
* upsert, remove by condition, a read lock, and errors that name what broke ([#48](https://github.com/tada5hi/repoly/issues/48))

### Features

* a shared store for the memory repositories, and the contract suite as a package ([#49](https://github.com/tada5hi/repoly/issues/49)) ([3fe3090](https://github.com/tada5hi/repoly/commit/3fe3090d62dcf0e964b4c338bbf74be830fb7fd4))
* **typeorm:** open transactions with runInTransaction of typeorm-extension ([#51](https://github.com/tada5hi/repoly/issues/51)) ([bbb3777](https://github.com/tada5hi/repoly/commit/bbb37772858d080fe610c0147d342ed8621abafd))
* upsert, remove by condition, a read lock, and errors that name what broke ([#48](https://github.com/tada5hi/repoly/issues/48)) ([7d1ae84](https://github.com/tada5hi/repoly/commit/7d1ae84c40711013cc44eb9f31b3c7d09235fce9))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * repoly bumped from ^0.3.0 to ^0.4.0
  * devDependencies
    * @repoly/test-kit bumped from ^0.0.0 to ^0.1.0

## [0.3.0](https://github.com/tada5hi/repoly/compare/typeorm-v0.2.1...typeorm-v0.3.0) (2026-12-25)


### ⚠ BREAKING CHANGES

* IEntityRepository has the new members updateById and removeById. insert answers a copy and leaves its argument as it was. An error of validateRelations carries the code ENTITY_RELATION. withManager of the typeorm repository is public. transaction() of the typeorm repository opens a real transaction on better-sqlite3. findMany of the typeorm repository keeps the maxLimit of its schema.

### Features

* update and remove by id, relation errors, and real transactions on sqlite ([#38](https://github.com/tada5hi/repoly/issues/38)) ([51e47ee](https://github.com/tada5hi/repoly/commit/51e47ee0d982db01a283e488cd0da00f1dc8d378))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * repoly bumped from ^0.2.0 to ^0.3.0

## [0.2.1](https://github.com/tada5hi/repoly/compare/typeorm-v0.2.0...typeorm-v0.2.1) (2026-12-23)


### Bug Fixes

* **typeorm:** group findMany only with a join or a HAVING ([9cd5bd3](https://github.com/tada5hi/repoly/commit/9cd5bd380fe09cd4fb79098643b63702faf3d6eb)), refs [#23](https://github.com/tada5hi/repoly/issues/23)

## [0.2.0](https://github.com/tada5hi/repoly/compare/typeorm-v0.1.0...typeorm-v0.2.0) (2026-12-23)


### ⚠ BREAKING CHANGES

* an implementation of IEntityRepository has to add saveMany and removeMany. An override of beforeRemove in @repoly/typeorm has to write through the manager it is handed, not through this.repository, and needs a typeorm repository that can be rebuilt on another manager.
* **typeorm:** AttributeEntity is removed. Declare the columns id, name, kind, valueType, value and valueHash (nullable, select: false) and the index over kind, name and valueHash in an entity or base class of your own.

### Features

* add bulk writes, an atomic remove and case-sensitive filters ([#22](https://github.com/tada5hi/repoly/issues/22)) ([b362b94](https://github.com/tada5hi/repoly/commit/b362b9468587d30aef3b51eca3f446b317dbf838))
* **typeorm:** let the consumer declare the attribute entity ([#15](https://github.com/tada5hi/repoly/issues/15)) ([769371f](https://github.com/tada5hi/repoly/commit/769371fff594812eb6506c108aac93221cb21209)), refs [#11](https://github.com/tada5hi/repoly/issues/11)


### Bug Fixes

* **typeorm:** accept an unchanged attribute value over the bound ([#14](https://github.com/tada5hi/repoly/issues/14)) ([c8c4c10](https://github.com/tada5hi/repoly/commit/c8c4c10bea039806c5e6bc6019a2e932b7ac3b50))
* **typeorm:** save an entity with an unchanged custom value over the bound ([#21](https://github.com/tada5hi/repoly/issues/21)) ([634e509](https://github.com/tada5hi/repoly/commit/634e50990a87fbc3a6965f309130f30269714cbe))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * repoly bumped from ^0.1.0 to ^0.2.0

## 0.1.0 (2026-12-22)


### Features

* **typeorm:** add the attribute repository ([448553e](https://github.com/tada5hi/repoly/commit/448553e4da51aba7188f56317a55c290f41e34b7))
* **typeorm:** add the attribute store ([c389e4f](https://github.com/tada5hi/repoly/commit/c389e4f87780a1468ac09e60b4856841e92d3cc4))
* **typeorm:** add the entity repository base class ([c176902](https://github.com/tada5hi/repoly/commit/c17690296b39922d2f552bf0648e120f82fe42bd))
* **typeorm:** add transactions with row locks ([d50386a](https://github.com/tada5hi/repoly/commit/d50386a15998e3bdb5fe9f1c50a1f5528643bf94))
* **typeorm:** export runInTransaction ([4845cf2](https://github.com/tada5hi/repoly/commit/4845cf251ed58a70853903f0b3b7108a9055ab47))
* **typeorm:** open the read parts of the repository to subclasses ([344b64d](https://github.com/tada5hi/repoly/commit/344b64d28c30275502534b8e1c2012cd36fb6340))
* **typeorm:** read by typed records and built conditions ([87348ac](https://github.com/tada5hi/repoly/commit/87348ac95d20483bc661f63d7bec263b54ed8dc3))
* **typeorm:** take the primary key from the entity metadata ([bbdfa3e](https://github.com/tada5hi/repoly/commit/bbdfa3e6d0e080511492b926435ac7ee0d69b690))
* validate custom attributes and rename the store options ([#10](https://github.com/tada5hi/repoly/issues/10)) ([753e62b](https://github.com/tada5hi/repoly/commit/753e62baa81ede7c1ab86414aa58f992c49ecbb2))


### Bug Fixes

* **typeorm:** answer a missing relation with an entity validation error ([d18375f](https://github.com/tada5hi/repoly/commit/d18375f451c27fc564e58df11bbeb64c3aae48eb))
* **typeorm:** answer the stored row of a partial attribute update ([6e2f345](https://github.com/tada5hi/repoly/commit/6e2f34565be4aadfe497ed13e6d013ceeb8cff51))
* **typeorm:** answer the stored row of an attribute write ([0e12d1f](https://github.com/tada5hi/repoly/commit/0e12d1fa4b45a81839cc404fa7559ca88f59be4c))
* **typeorm:** copy the scope columns onto the written attribute rows only ([c6aac11](https://github.com/tada5hi/repoly/commit/c6aac111348299c13422e0915462b5ce129a6598))
* **typeorm:** correct checks in a transaction and merged references ([ce16756](https://github.com/tada5hi/repoly/commit/ce167563910fdde40f9cf59f1e0fdc4ff3cd6270))
* **typeorm:** hand back a partial save without erasing columns ([5ff4f2c](https://github.com/tada5hi/repoly/commit/5ff4f2cbda0e64abefff3f20531c018de0706d69))
* **typeorm:** harden the writes of the attribute store ([d26f6e1](https://github.com/tada5hi/repoly/commit/d26f6e1e7c677ad622721be294716f3f40ce4ef2))
* **typeorm:** keep a postgres transaction usable after a conflict and reject when it is aborted ([eebd9cf](https://github.com/tada5hi/repoly/commit/eebd9cf17f3db69d20cff5ac68aa24ddf9464287))
* **typeorm:** keep options and ids, drop unmatchable ids and declare the rapiq peers ([40e033e](https://github.com/tada5hi/repoly/commit/40e033e73c146c17d8a706ad5dea973c3162404b))
* **typeorm:** keep the relation of a key on a removal and refuse a composite store parent on a query ([0dbeceb](https://github.com/tada5hi/repoly/commit/0dbeceb86074040fabbffcfa4ea7a780827254db))
* **typeorm:** leave internal rows alone in the attribute repository ([066ef7c](https://github.com/tada5hi/repoly/commit/066ef7cefe57d790ae7da197120266b9660f45b4))
* **typeorm:** leave no timestamp expression on a saved entity ([55ad8ff](https://github.com/tada5hi/repoly/commit/55ad8ff41d17649cb27910c548a5fe06ea892cb3))
* **typeorm:** let a merged reference value win over an attached entity ([56a9950](https://github.com/tada5hi/repoly/commit/56a995031d673a11c7690cbedb3593616c551a07))
* **typeorm:** let the checks of a transaction see its own writes ([bbd3d51](https://github.com/tada5hi/repoly/commit/bbd3d51b37a2c151b420f7b0f87e13af7c04d8f6))
* **typeorm:** remove the savepoint around every write of a postgres transaction ([b3e4a7d](https://github.com/tada5hi/repoly/commit/b3e4a7dd552f7a890ae4e5983f157d49dc35cea6))
* **typeorm:** stamp an attribute-only write with the database clock ([9793386](https://github.com/tada5hi/repoly/commit/9793386c70400455d75cd95c2009647e66496040))
* **typeorm:** type the read of the stored update date ([d969393](https://github.com/tada5hi/repoly/commit/d969393d5bab4c7cdb53e54ec2ae4e386dc1534a))
* **typeorm:** write through the store in the attribute repository ([3a79255](https://github.com/tada5hi/repoly/commit/3a79255839c216323e081ff01516a25e24cf9761))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * repoly bumped from ^0.0.0 to ^0.1.0
