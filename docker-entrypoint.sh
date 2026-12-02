#!/bin/sh
set -e

npx prisma migrate deploy --config=prisma7.config.ts
exec "$@"