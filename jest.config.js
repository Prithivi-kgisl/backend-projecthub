export default {
  testEnvironment: 'node',
  transform: {},
  testMatch: ['**/tests/api/**/*.test.js'],
  setupFilesAfterEnv: ['<rootDir>/tests/api/setup.js'],
  testTimeout: 60000,
  verbose: true,
};
