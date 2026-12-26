/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineRelations, sql } from 'drizzle-orm';
import {
    integer,
    pgTable,
    primaryKey,
    text,
    timestamp,
    unique,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core';

export const records = pgTable('records', {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    // named unlike the property, as in most databases
    scopeId: text('scope_id'),
    value: text('value'),
}, (table) => [unique().on(table.name, table.scopeId)]);

export const codes = pgTable('codes', {
    code: uuid('code').primaryKey().defaultRandom(),
    name: text('name').notNull().unique(),
    value: text('value'),
});

export const assignments = pgTable('assignments', {
    accountId: text('account_id').notNull(),
    roleId: text('role_id').notNull(),
    value: text('value'),
}, (table) => [
    primaryKey({ columns: [table.accountId, table.roleId] }),
    uniqueIndex().on(table.value),
]);

export const groups = pgTable('groups', {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
});

export const members = pgTable('members', {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    upperName: text('upper_name').generatedAlwaysAs(sql`upper(name)`),
    // a reference without a foreign key
    ownerId: uuid('owner_id'),
    groupId: uuid('group_id').references(() => groups.id),
    updatedAt: timestamp('updated_at').notNull().defaultNow().$onUpdate(() => sql`clock_timestamp()`),
});

/** A unique key of columns with a default: a value, and an SQL expression. */
export const labels = pgTable('labels', {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    market: text('market').notNull().default('main'),
    zone: text('zone').notNull().default(sql`'a'`),
}, (table) => [unique().on(table.name, table.market, table.zone)]);

/** An identity the database always generates, and no other column but a renewed one. */
export const visits = pgTable('visits', {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    seenAt: timestamp('seen_at').notNull().defaultNow().$onUpdate(() => sql`clock_timestamp()`),
});

export const relations = defineRelations({
    records,
    codes,
    assignments,
    groups,
    members,
    labels,
    visits,
}, (r) => ({
    groups: { members: r.many.members({ from: r.groups.id, to: r.members.groupId }) },
    members: {
        group: r.one.groups({ from: r.members.groupId, to: r.groups.id }),
        owner: r.one.groups({ from: r.members.ownerId, to: r.groups.id }),
    },
}));

export const DDL = `
    drop table if exists visits, labels, members, groups, assignments, codes, records;
    create table records (
        id uuid primary key default gen_random_uuid(), name text not null, scope_id text, value text,
        unique (name, scope_id)
    );
    create table codes (code uuid primary key default gen_random_uuid(), name text not null unique, value text);
    create table assignments (
        account_id text not null, role_id text not null, value text unique,
        primary key (account_id, role_id)
    );
    create table groups (id uuid primary key default gen_random_uuid(), name text not null);
    create table visits (
        id integer primary key generated always as identity, seen_at timestamp not null default now()
    );
    create table labels (
        id uuid primary key default gen_random_uuid(), name text not null, market text not null default 'main',
        zone text not null default 'a', unique (name, market, zone)
    );
    create table members (
        id uuid primary key default gen_random_uuid(), name text not null,
        upper_name text generated always as (upper(name)) stored, owner_id uuid,
        group_id uuid constraint members_group_id_groups_id_fk references groups (id), updated_at timestamp not null default now()
    );
`;
