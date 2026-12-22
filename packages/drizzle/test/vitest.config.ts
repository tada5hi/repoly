import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['test/unit/**/*.{test,spec}.{js,ts}'],
        // a database server is shared by every spec file, and each test drops the tables
        fileParallelism: process.env.DB_TYPE !== 'postgres',
        coverage: {
            provider: 'v8',
            include: ['src/**/*.{ts,tsx,js,jsx}'],
        },
    },
});
