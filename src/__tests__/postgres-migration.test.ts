import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

describe('PostgreSQL migration', () => {
  it('uses PostgreSQL for documents, sessions, and private proof bytes', () => {
    const source = readFileSync('postgres.ts', 'utf8');
    expect(source).toContain('CREATE TABLE IF NOT EXISTS app_documents');
    expect(source).toContain('CREATE TABLE IF NOT EXISTS private_proofs');
    expect(source).toContain('CREATE TABLE IF NOT EXISTS admin_sessions');
    expect(source).toContain('BYTEA');
  });

  it('does not ship Firebase or Netlify runtime configuration', () => {
    expect(existsSync('firebase.json')).toBe(false);
    expect(existsSync('firestore.rules')).toBe(false);
    expect(existsSync('storage.rules')).toBe(false);
    expect(existsSync('netlify.toml')).toBe(false);
    expect(existsSync('netlify/functions/api.ts')).toBe(false);
    const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(packageJson.dependencies.firebase).toBeUndefined();
    expect(packageJson.dependencies['serverless-http']).toBeUndefined();
  });

  it('keeps the Vercel API entry point and DATABASE_URL contract', () => {
    expect(existsSync('api/index.ts')).toBe(true);
    expect(readFileSync('.env.example', 'utf8')).toContain('DATABASE_URL=');
    expect(readFileSync('vercel.json', 'utf8')).toContain('postgres.ts');
  });
});
