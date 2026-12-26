/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { EntityDeadlockError } from 'repoly';
import type { LockMode } from './constants';
import { LOCK_CONFLICTS } from './constants';
import type { MemoryTransaction } from './transaction';
import type { Lock, LockWaiter, TransactionScope } from './types';

/**
 * The locks of a store, each held until its transaction ends.
 *
 * A transaction waits for the holders of a lock alone, never for others that
 * wait: as in postgres, a request that conflicts with no holder is granted
 * past the queue. So a wait begins with a request, or with a grant to
 * another transaction. Both look for a cycle, and no wait lasts forever
 * unless a transaction does.
 */
export class LockTable {
    private readonly locks = new Map<string, Lock>();

    /** Take a lock that is free for the transaction, and answer whether it was. */
    acquire(transaction: MemoryTransaction, name: string, mode: LockMode): boolean {
        const lock = this.locks.get(name) ?? {
            name, 
            holders: new Map(), 
            queue: [], 
        };

        if (this.findBlockers(lock, transaction, mode).length > 0) {
            return false;
        }

        this.locks.set(name, lock);
        this.grant(lock, transaction, mode);

        if (transaction.aborted) {
            throw transaction.aborted;
        }

        return true;
    }

    /**
     * Wait for a lock `acquire` refused.
     *
     * @throws EntityDeadlockError when a holder waits for the transaction,
     * which is aborted by it.
     */
    async wait(scope: TransactionScope, name: string, mode: LockMode): Promise<void> {
        const { transaction } = scope;
        const lock = this.locks.get(name)!;
        const {
            promise, 
            resolve, 
            reject, 
        } = Promise.withResolvers<void>();
        const waiter: LockWaiter = {
            transaction,
            scope,
            lock,
            mode,
            resolve,
            reject,
        };

        lock.queue.push(waiter);
        transaction.waiters.add(waiter);
        this.abortDeadlocked(transaction);

        return promise;
    }

    /** Give up what the transaction waits for, then hand on what it holds. */
    release(transaction: MemoryTransaction, reason: unknown): void {
        this.rejectWaiters(transaction, reason);

        for (const lock of transaction.locks) {
            lock.holders.delete(transaction);
            this.grantWaiters(lock);

            if (lock.holders.size === 0) {
                this.locks.delete(lock.name);
            }
        }

        transaction.locks.clear();
    }

    /**
     * Give up what the calls of an ended savepoint still wait for: the
     * transaction goes on without them, and would seem to wait. It keeps the
     * locks it holds.
     */
    abandon(scope: TransactionScope, reason: unknown): void {
        const isWithin = (current: TransactionScope | undefined): boolean => (
            !!current && (current === scope || isWithin(current.parent))
        );

        this.rejectWaiters(scope.transaction, reason, (waiter) => isWithin(waiter.scope));
    }

    private grantWaiters(lock: Lock): void {
        for (const waiter of [...lock.queue]) {
            const { transaction, mode } = waiter;

            // a grant before it may have aborted its transaction, or taken the lock
            if (!transaction.waiters.has(waiter) || this.findBlockers(lock, transaction, mode).length > 0) {
                continue;
            }

            this.dequeue(waiter);
            this.grant(lock, transaction, mode);

            if (transaction.aborted) {
                waiter.reject(transaction.aborted);
            } else {
                waiter.resolve();
            }
        }
    }

    private grant(lock: Lock, transaction: MemoryTransaction, mode: LockMode): void {
        lock.holders.set(transaction, Math.max(mode, lock.holders.get(transaction) ?? mode));
        transaction.locks.add(lock);

        // others may wait for it now, while a parallel call of it waits for them
        this.abortDeadlocked(transaction);
    }

    private abortDeadlocked(transaction: MemoryTransaction): void {
        if (!this.isDeadlocked(transaction)) {
            return;
        }

        transaction.aborted = new EntityDeadlockError({ entity: transaction.entity });
        this.rejectWaiters(transaction, transaction.aborted);
    }

    /** Whether the transaction waits for itself, through what the ones it waits for wait for. */
    private isDeadlocked(transaction: MemoryTransaction): boolean {
        const seen = new Set<MemoryTransaction>();
        const stack = [transaction];

        for (let current = stack.pop(); current; current = stack.pop()) {
            const blockers = [...current.waiters].flatMap((waiter) => (
                this.findBlockers(waiter.lock, waiter.transaction, waiter.mode)
            ));

            if (blockers.includes(transaction)) {
                return true;
            }

            stack.push(...blockers.filter((blocker) => !seen.has(blocker)));
            blockers.forEach((blocker) => seen.add(blocker));
        }

        return false;
    }

    private findBlockers(lock: Lock, transaction: MemoryTransaction, mode: LockMode): MemoryTransaction[] {
        return [...lock.holders]
            .filter(([holder, held]) => holder !== transaction && LOCK_CONFLICTS[mode].includes(held))
            .map(([holder]) => holder);
    }

    private rejectWaiters(
        transaction: MemoryTransaction,
        reason: unknown,
        filter: (waiter: LockWaiter) => boolean = () => true,
    ): void {
        for (const waiter of [...transaction.waiters].filter(filter)) {
            this.dequeue(waiter);
            waiter.reject(reason);
        }
    }

    private dequeue(waiter: LockWaiter): void {
        waiter.lock.queue.splice(waiter.lock.queue.indexOf(waiter), 1);
        waiter.transaction.waiters.delete(waiter);
    }
}
