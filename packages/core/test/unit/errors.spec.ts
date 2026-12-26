/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { BaseError, isBaseError } from '@ebec/core';
import { describe, expect, it } from 'vitest';
import {
    EntityConflictError,
    EntityDeadlockError,
    EntityError,
    EntityErrorCode,
    EntityNotFoundError,
    EntityRelationError,
    EntityValidationError,
    isEntityConflictError,
    isEntityDeadlockError,
    isEntityError,
    isEntityNotFoundError,
    isEntityRelationError,
    isEntityValidationError,
} from '../../src';

describe('src/errors', () => {
    it.each([
        [new EntityConflictError(), 'The entity already exists.'],
        [new EntityConflictError({ entity: 'role' }), 'The role already exists.'],
        [new EntityConflictError({ entity: 'role', message: 'Name taken.' }), 'Name taken.'],
        [new EntityConflictError('Name taken.'), 'Name taken.'],
        [new EntityDeadlockError(), 'The transaction on the entity was given up to resolve a deadlock.'],
        [new EntityDeadlockError('Retry.'), 'Retry.'],
        [new EntityNotFoundError(), 'The entity could not be found.'],
        [new EntityNotFoundError({ entity: 'role' }), 'The role could not be found.'],
        [new EntityNotFoundError({ entity: 'role', message: 'Gone.' }), 'Gone.'],
        [new EntityNotFoundError('Gone.'), 'Gone.'],
        [new EntityValidationError(), 'The entity is not valid.'],
        [new EntityValidationError({ entity: 'role' }), 'The role is not valid.'],
        [new EntityValidationError({ entity: 'role', property: 'name' }), 'The name of the role is not valid.'],
        [new EntityValidationError({ entity: 'role', message: 'Too many.' }), 'Too many.'],
        [new EntityValidationError('Too many.'), 'Too many.'],
        [new EntityRelationError(), 'A relation of the entity does not hold.'],
        [new EntityRelationError({ entity: 'role' }), 'A relation of the role does not hold.'],
        [new EntityRelationError({ entity: 'role', message: 'No realm.' }), 'No realm.'],
        [new EntityRelationError('No realm.'), 'No realm.'],
    ])('should build the message of %s', (error, message) => {
        expect(error.message).toEqual(message);
    });

    it('should carry stable codes', () => {
        expect(new EntityConflictError().code).toEqual('ENTITY_CONFLICT');
        expect(new EntityNotFoundError().code).toEqual('ENTITY_NOT_FOUND');
        expect(EntityErrorCode.CONFLICT).toEqual('ENTITY_CONFLICT');
        expect(EntityErrorCode.NOT_FOUND).toEqual('ENTITY_NOT_FOUND');
        expect(new EntityValidationError().code).toEqual('ENTITY_VALIDATION');
        expect(EntityErrorCode.VALIDATION).toEqual('ENTITY_VALIDATION');
        expect(new EntityRelationError().code).toEqual('ENTITY_RELATION');
        expect(EntityErrorCode.RELATION).toEqual('ENTITY_RELATION');
    });

    it('should keep the cause', () => {
        const cause = new Error('duplicate key');

        expect(new EntityConflictError({ cause }).cause).toBe(cause);
        expect(new EntityNotFoundError({ cause }).cause).toBe(cause);
        expect(new EntityValidationError({ cause }).cause).toBe(cause);
        expect(new EntityRelationError({ cause }).cause).toBe(cause);
    });

    it.each([
        ['EntityError', EntityError],
        ['EntityConflictError', EntityConflictError],
        ['EntityDeadlockError', EntityDeadlockError],
        ['EntityNotFoundError', EntityNotFoundError],
        ['EntityValidationError', EntityValidationError],
        ['EntityRelationError', EntityRelationError],
    ])('should keep the cause of %s out of what is serialised', (_name, ErrorClass) => {
        const cause = new Error('Duplicate entry \'bob@example.com\' for key \'IDX_1\'');
        const error = new ErrorClass({ message: 'foo', cause });

        expect(error.toJSON()).not.toHaveProperty('cause');
        expect(error.toJSON()).toMatchObject({ message: 'foo', code: error.code });
        expect(JSON.stringify(error)).not.toContain('Duplicate entry');
        expect(JSON.stringify(new BaseError({ message: 'bar', cause: error }))).not.toContain('Duplicate entry');
        expect(Object.keys(error)).not.toContain('cause');
        expect(error.cause).toBe(cause);
    });

    it.each([
        ['EntityConflictError', new EntityConflictError()],
        ['EntityDeadlockError', new EntityDeadlockError()],
        ['EntityNotFoundError', new EntityNotFoundError()],
        ['EntityValidationError', new EntityValidationError()],
        ['EntityRelationError', new EntityRelationError()],
    ])('should keep the instanceof chain and name of %s', (name, error) => {
        expect(error).toBeInstanceOf(EntityError);
        expect(error).toBeInstanceOf(BaseError);
        expect(error).toBeInstanceOf(Error);
        expect(isBaseError(error)).toBe(true);
        expect(error.name).toEqual(name);
    });

    it('should tell the errors apart', () => {
        const conflict = new EntityConflictError();
        const notFound = new EntityNotFoundError();

        expect(isEntityConflictError(conflict)).toBe(true);
        expect(isEntityConflictError(notFound)).toBe(false);
        expect(isEntityNotFoundError(notFound)).toBe(true);
        expect(isEntityNotFoundError(conflict)).toBe(false);
        expect(isEntityError(conflict)).toBe(true);
        expect(isEntityError(notFound)).toBe(true);
    });

    it('should tell a validation error from the others', () => {
        const validation = new EntityValidationError();

        expect(isEntityValidationError(validation)).toBe(true);
        expect(isEntityValidationError(new EntityConflictError())).toBe(false);
        expect(isEntityValidationError(new EntityNotFoundError())).toBe(false);
        expect(isEntityConflictError(validation)).toBe(false);
        expect(isEntityNotFoundError(validation)).toBe(false);
        expect(isEntityError(validation)).toBe(true);
        expect(isEntityValidationError({ code: 'ENTITY_VALIDATION' })).toBe(true);
        expect(isEntityError({ code: 'ENTITY_VALIDATION' })).toBe(true);
    });

    it('should tell a relation error from the other validation errors', () => {
        const relation = new EntityRelationError();

        expect(relation).toBeInstanceOf(EntityValidationError);
        expect(isEntityRelationError(relation)).toBe(true);
        expect(isEntityValidationError(relation)).toBe(true);
        expect(isEntityError(relation)).toBe(true);
        expect(isEntityConflictError(relation)).toBe(false);
        expect(isEntityNotFoundError(relation)).toBe(false);
        expect(isEntityRelationError(new EntityValidationError())).toBe(false);
        expect(isEntityRelationError(new EntityConflictError())).toBe(false);
        expect(isEntityRelationError({ code: 'ENTITY_RELATION' })).toBe(true);
        expect(isEntityValidationError({ code: 'ENTITY_RELATION' })).toBe(true);
        expect(isEntityError({ code: 'ENTITY_RELATION' })).toBe(true);
        expect(isEntityRelationError(JSON.parse(JSON.stringify(relation)))).toBe(true);
    });

    it('should tell a deadlock from the others', () => {
        const error = new EntityDeadlockError();

        expect(error.code).toEqual('ENTITY_DEADLOCK');
        expect(isEntityDeadlockError(error)).toBe(true);
        expect(isEntityError({ code: 'ENTITY_DEADLOCK' })).toBe(true);
        expect(isEntityConflictError(error)).toBe(false);
        expect(isEntityDeadlockError(new EntityConflictError())).toBe(false);
    });

    it('should name the property and the relation, also when serialised', () => {
        const validation = new EntityValidationError({ property: 'name' });
        const relation = new EntityRelationError({ relation: 'realm' });

        expect(validation.property).toBe('name');
        expect(JSON.parse(JSON.stringify(validation))).toMatchObject({ property: 'name' });
        expect(relation.relation).toBe('realm');
        expect(JSON.parse(JSON.stringify(relation))).toMatchObject({ relation: 'realm' });
        expect(new EntityValidationError('foo').property).toBeUndefined();
        expect(new EntityRelationError('foo').toJSON()).not.toHaveProperty('relation');
    });

    it('should recognise an error of another copy by its code', () => {
        const foreign = Object.assign(new Error('foreign'), { code: 'ENTITY_CONFLICT' });
        const plain = { code: 'ENTITY_NOT_FOUND', message: 'plain' };

        expect(isEntityConflictError(foreign)).toBe(true);
        expect(isEntityNotFoundError(foreign)).toBe(false);
        expect(isEntityError(foreign)).toBe(true);

        expect(isEntityNotFoundError(plain)).toBe(true);
        expect(isEntityConflictError(plain)).toBe(false);
        expect(isEntityError(plain)).toBe(true);
    });

    it('should recognise an entity error with a code of its own', () => {
        class EntityLockedError extends EntityError {}

        const error = new EntityLockedError({ code: 'ENTITY_LOCKED' });

        expect(isEntityError(error)).toBe(true);
        expect(isEntityError(JSON.parse(JSON.stringify(error)))).toBe(true);
        expect(isEntityConflictError(error)).toBe(false);
        expect(isEntityNotFoundError(error)).toBe(false);
    });

    it.each([
        [undefined],
        [null],
        ['ENTITY_CONFLICT'],
        [{}],
        [new Error('ENTITY_CONFLICT')],
        [new BaseError({ code: 'OTHER' })],
    ])('should refuse %s', (input) => {
        expect(isEntityError(input)).toBe(false);
        expect(isEntityConflictError(input)).toBe(false);
        expect(isEntityNotFoundError(input)).toBe(false);
        expect(isEntityValidationError(input)).toBe(false);
        expect(isEntityRelationError(input)).toBe(false);
    });
});
