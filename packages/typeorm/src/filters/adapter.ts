/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { FiltersAdapter } from '@rapiq/adapter-typeorm';

/**
 * The filters adapter of rapiq, binding a value as typeorm does in its find
 * options: in the form its transformer stores, and else as it is, so that the
 * driver writes it like the value of an entity.
 *
 * Upstream: `FiltersAdapter` of `@rapiq/adapter-typeorm` could replace this
 * class, once its `child()` builds from `this.constructor` and it has options
 * to apply a column transformer, to bind a `Date` as it is, and to keep the
 * case of a uuid.
 */
export class WhereFiltersAdapter extends FiltersAdapter {
    override bindValue(field: string, value: unknown): unknown {
        const column = this.resolveColumn(field);

        if (column?.transformer) {
            return [column.transformer].flat().reduce((current, transformer) => transformer.to(current), value);
        }

        // rapiq writes the UTC digits of a date, while the driver of postgres
        // and mysql stores the local ones in a column without a time zone
        if (value instanceof Date && column?.type !== 'date') {
            return value;
        }

        const bound = super.bindValue(field, value);

        // checked by rapiq, but not lowercased: sqlite compares an id by its case
        return column?.type === 'uuid' ? value : bound;
    }

    /** The body of the parent class, which names its own constructor. */
    override child(): this {
        const child = new WhereFiltersAdapter(this.queryBuilder, this.relations);

        this.setChildAttributes(child);
        child.paramNamespace = this.paramNamespace;

        return child as this;
    }
}
