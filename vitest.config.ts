import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.mjs'],
    // Тесты сами собирают и разбирают исходники системы: под нагрузкой первый
    // тест файла не укладывается в обычные пять секунд
    testTimeout: 30_000,
  },
});
