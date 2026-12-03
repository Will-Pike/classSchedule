import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

export const BACKEND_DIR = path.resolve(here, '..', '..', 'backend')
export const PYTHON =
  process.platform === 'win32'
    ? path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe')
    : path.join(BACKEND_DIR, '.venv', 'bin', 'python')
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://schedule:schedule@localhost:5432/schedule_e2e'
export const API_URL = 'http://localhost:8000'
