import { defineConfig } from 'vitest/config';

const databaseType = process.env.DB_TYPE;

export default defineConfig({
    test: {
        include: ['test/unit/**/*.{test,spec}.{js,ts}'],
        // a database server is shared by every spec file, and each test drops the schema
        fileParallelism: !databaseType || databaseType === 'better-sqlite3',
        coverage: {
            provider: 'v8',
            include: ['src/**/*.{ts,tsx,js,jsx}'],
        },
    },
});
