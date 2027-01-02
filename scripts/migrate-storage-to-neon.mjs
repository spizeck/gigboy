#!/usr/bin/env node
// Supabase Storage -> Neon Object Storage migration helper.
//
//   node scripts/migrate-storage-to-neon.mjs inventory [DIR]
//   node scripts/migrate-storage-to-neon.mjs copy [DIR]
//   node scripts/migrate-storage-to-neon.mjs verify [DIR]
//   node scripts/migrate-storage-to-neon.mjs verify-db
//   node scripts/migrate-storage-to-neon.mjs copy-reverse [DIR]
//   node scripts/migrate-storage-to-neon.mjs verify-reverse [DIR]
//
// Required storage environment:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET
//   NEON_STORAGE_ENDPOINT, NEON_STORAGE_REGION, NEON_STORAGE_ACCESS_KEY_ID,
//   NEON_STORAGE_SECRET_ACCESS_KEY, NEON_STORAGE_BUCKET
// Optional verification environment: SOURCE_DATABASE_URL, TARGET_DATABASE_URL.
//
// The manifest contains object keys, sizes, content types and SHA-256 hashes — never credentials.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import pg from 'pg';

const command = process.argv[2];
const outDir = path.resolve(process.argv[3] ?? 'backups/neon-migration');
const inventoryPath = path.join(outDir, 'storage-inventory.json');
const manifestPath = path.join(outDir, 'storage-manifest.json');

function usage(exitCode = 1) {
  console.error('Usage: node scripts/migrate-storage-to-neon.mjs inventory|copy|verify|copy-reverse|verify-reverse [output-dir] | verify-db');
  process.exit(exitCode);
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function firstEnv(...names) {
  for (const name of names) {
    if (process.env[name]) return process.env[name];
  }
  return undefined;
}

function sourceConfig() {
  return {
    baseUrl: requireEnv('SUPABASE_URL').replace(/\/+$/, ''),
    serviceRoleKey: requireEnv('SUPABASE_SERVICE_ROLE_KEY'),
    bucket: requireEnv('SUPABASE_STORAGE_BUCKET'),
  };
}

function targetConfig() {
  const endpoint = firstEnv('NEON_STORAGE_ENDPOINT', 'AWS_ENDPOINT_URL_S3');
  const region = firstEnv('NEON_STORAGE_REGION', 'AWS_REGION');
  const accessKeyId = firstEnv('NEON_STORAGE_ACCESS_KEY_ID', 'AWS_ACCESS_KEY_ID');
  const secretAccessKey = firstEnv('NEON_STORAGE_SECRET_ACCESS_KEY', 'AWS_SECRET_ACCESS_KEY');
  const bucket = process.env.NEON_STORAGE_BUCKET;
  for (const [name, value] of Object.entries({ NEON_STORAGE_ENDPOINT: endpoint, NEON_STORAGE_REGION: region, NEON_STORAGE_ACCESS_KEY_ID: accessKeyId, NEON_STORAGE_SECRET_ACCESS_KEY: secretAccessKey, NEON_STORAGE_BUCKET: bucket })) {
    if (!value) throw new Error(`Missing required environment variable: ${name}`);
  }
  return { endpoint: endpoint.replace(/\/+$/, ''), region, accessKeyId, secretAccessKey, bucket };
}

function encodeKey(key) {
  return key.split('/').map(encodeURIComponent).join('/');
}

function authHeaders(cfg) {
  return {
    apikey: cfg.serviceRoleKey,
    Authorization: `Bearer ${cfg.serviceRoleKey}`,
  };
}

async function ensureOk(response, action) {
  if (response.ok) return;
  let detail = response.statusText;
  try {
    const body = await response.json();
    detail = body.message ?? body.error ?? detail;
  } catch {
    await response.arrayBuffer().catch(() => undefined);
  }
  throw new Error(`${action} failed (${response.status}): ${detail}`);
}

async function supabaseJson(cfg, url, init, action) {
  const response = await fetch(url, {
    ...init,
    headers: { ...authHeaders(cfg), ...(init?.headers ?? {}) },
  });
  await ensureOk(response, action);
  return response.json();
}

async function listSupabasePrefix(cfg, prefix) {
  const limit = 1000;
  const objects = [];
  for (let offset = 0; ; offset += limit) {
    const rows = await supabaseJson(
      cfg,
      `${cfg.baseUrl}/storage/v1/object/list/${encodeURIComponent(cfg.bucket)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prefix, limit, offset, sortBy: { column: 'name', order: 'asc' } }),
      },
      `list Supabase prefix ${prefix || '<root>'}`,
    );
    for (const row of rows) {
      if (row.name === '.emptyFolderPlaceholder') continue;
      if (row.id === null) {
        objects.push(...await listSupabasePrefix(cfg, `${prefix}${row.name}/`));
      } else {
        objects.push({
          key: `${prefix}${row.name}`,
          sizeBytes: row.metadata?.size ?? null,
          contentType: row.metadata?.mimetype ?? null,
          supabaseMetadata: row.metadata ?? {},
          userMetadata: row.user_metadata ?? {},
          updatedAt: row.updated_at ?? null,
        });
      }
    }
    if (rows.length < limit) return objects;
  }
}

async function inventorySource() {
  const cfg = sourceConfig();
  const objects = (await listSupabasePrefix(cfg, '')).sort((a, b) => a.key.localeCompare(b.key));
  return {
    createdAt: new Date().toISOString(),
    bucket: cfg.bucket,
    objectCount: objects.length,
    totalBytes: objects.reduce((sum, object) => sum + (object.sizeBytes ?? 0), 0),
    objects,
  };
}

async function objectInfo(cfg, key) {
  const response = await fetch(`${cfg.baseUrl}/storage/v1/object/info/${encodeURIComponent(cfg.bucket)}/${encodeKey(key)}`, {
    headers: authHeaders(cfg),
  });
  if (response.status === 404) return null;
  await ensureOk(response, `read Supabase object info for ${key}`);
  return response.json();
}

async function downloadSupabaseObject(cfg, key) {
  const response = await fetch(`${cfg.baseUrl}/storage/v1/object/authenticated/${encodeURIComponent(cfg.bucket)}/${encodeKey(key)}`, {
    headers: authHeaders(cfg),
  });
  await ensureOk(response, `download Supabase object ${key}`);
  return Buffer.from(await response.arrayBuffer());
}

function neonClient(cfg) {
  return new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: true,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
}

function isNotFound(err) {
  return err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound' || err?.name === 'NoSuchKey';
}

async function headNeonObject(client, bucket, key) {
  try {
    return await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

async function listNeonObjects(client, bucket) {
  const keys = [];
  let ContinuationToken;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken }));
    keys.push(...(page.Contents ?? []).map((object) => object.Key).filter(Boolean));
    ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return keys.sort();
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function metadataValue(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value == null) return undefined;
  return JSON.stringify(value);
}

function metadataKey(value) {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'metadata';
}

function copyMetadata(info, inventoryObject) {
  const sourceMetadata = {
    ...(inventoryObject?.supabaseMetadata ?? {}),
    ...(info?.metadata ?? {}),
  };
  const userMetadata = {
    ...(inventoryObject?.userMetadata ?? {}),
    ...(info?.user_metadata ?? {}),
  };
  const metadata = {};
  for (const [key, value] of Object.entries(userMetadata)) {
    const converted = metadataValue(value);
    if (converted !== undefined) metadata[metadataKey(`user-${key}`)] = converted;
  }
  for (const [key, value] of Object.entries(sourceMetadata)) {
    if (['size', 'contentlength', 'mimetype', 'cachecontrol', 'httpstatuscode'].includes(key.toLowerCase())) continue;
    const converted = metadataValue(value);
    if (converted !== undefined) metadata[metadataKey(`supabase-${key}`)] = converted;
  }
  return {
    ContentType: info?.content_type ?? sourceMetadata.mimetype ?? inventoryObject?.contentType ?? 'application/octet-stream',
    ...(typeof sourceMetadata.cacheControl === 'string' ? { CacheControl: sourceMetadata.cacheControl } : {}),
    ...(Object.keys(metadata).length ? { Metadata: metadata } : {}),
  };
}

function readJson(file, fallback = null) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function writeInventory() {
  const inventory = await inventorySource();
  writeJson(inventoryPath, inventory);
  console.log(`Inventoried ${inventory.objectCount} objects (${inventory.totalBytes} bytes) into ${inventoryPath}`);
}

function loadInventory() {
  const inventory = readJson(inventoryPath);
  if (!inventory) throw new Error(`Missing ${inventoryPath}; run the inventory command first`);
  return inventory;
}

function loadManifest() {
  return readJson(manifestPath, { objects: {} });
}

function saveManifest(manifest) {
  manifest.updatedAt = new Date().toISOString();
  writeJson(manifestPath, manifest);
}

async function copyObjects() {
  const inventory = loadInventory();
  const source = sourceConfig();
  const target = targetConfig();
  const client = neonClient(target);
  const manifest = loadManifest();
  manifest.sourceBucket ??= inventory.bucket;
  manifest.targetBucket = target.bucket;
  manifest.objects ??= {};

  let copied = 0;
  let skipped = 0;
  for (const object of inventory.objects) {
    const info = await objectInfo(source, object.key);
    if (!info) throw new Error(`Supabase object disappeared before copy: ${object.key}`);
    const body = await downloadSupabaseObject(source, object.key);
    const hash = sha256(body);
    const desired = copyMetadata(info, object);
    const head = await headNeonObject(client, target.bucket, object.key);
    const prior = manifest.objects[object.key];
    const headMetadata = Object.fromEntries(Object.entries(head?.Metadata ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
    const metadataAlreadyCopied = Object.entries(desired.Metadata ?? {})
      .every(([key, value]) => headMetadata[key.toLowerCase()] === value);
    let alreadyCopied = head
      && head.ContentLength === body.length
      && (head.ContentType ?? 'application/octet-stream') === desired.ContentType
      && metadataAlreadyCopied
      && prior?.sha256 === hash;
    if (alreadyCopied) {
      const copiedObject = await downloadNeonObject(client, target.bucket, object.key);
      alreadyCopied = sha256(copiedObject.body) === hash;
    }
    if (!alreadyCopied) {
      await client.send(new PutObjectCommand({
        Bucket: target.bucket,
        Key: object.key,
        Body: body,
        ...desired,
      }));
      copied += 1;
    } else {
      skipped += 1;
    }
    manifest.objects[object.key] = {
      sizeBytes: body.length,
      contentType: desired.ContentType,
      metadata: desired.Metadata ?? {},
      sha256: hash,
      copiedAt: alreadyCopied ? manifest.objects[object.key]?.copiedAt ?? new Date().toISOString() : new Date().toISOString(),
      verifiedAt: null,
    };
    saveManifest(manifest);
  }
  console.log(`Storage copy complete: ${copied} copied, ${skipped} already current, ${inventory.objects.length} total. Manifest: ${manifestPath}`);
}

async function bufferFromS3Body(body) {
  if (!body) throw new Error('Neon returned an empty object body');
  if (typeof body.transformToByteArray === 'function') return Buffer.from(await body.transformToByteArray());
  const chunks = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function databaseClient(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

async function tableCounts(client) {
  const tables = await client.query("select tablename from pg_tables where schemaname = 'public' order by tablename");
  const counts = {};
  for (const row of tables.rows) {
    const result = await client.query(`select count(*)::int as count from public."${row.tablename.replace(/"/g, '""')}"`);
    counts[row.tablename] = result.rows[0].count;
  }
  return counts;
}

async function migrationHashes(client) {
  const exists = await client.query("select count(*)::int as count from pg_tables where schemaname = 'drizzle' and tablename = '__drizzle_migrations'");
  if (!exists.rows[0].count) return [];
  const rows = await client.query('select hash from drizzle.__drizzle_migrations order by created_at, hash');
  return rows.rows.map((row) => row.hash);
}

function storageKeysFromTrashPayload(row) {
  const payload = row.payload ?? {};
  if (row.item_type === 'song') {
    const belongings = payload.belongings ?? {};
    return [...(belongings.recordings ?? []), ...(belongings.attachments ?? [])]
      .map((item) => item.storageKey)
      .filter((key) => typeof key === 'string' && key);
  }
  if (row.item_type === 'attachment' || row.item_type === 'pressKitImage') {
    return [payload.storageKey, payload.thumbStorageKey].filter((key) => typeof key === 'string' && key);
  }
  return [];
}

async function referencedStorageKeys(client) {
  const direct = await client.query(`
    select storage_key as key from song_recordings
    union all select storage_key from attachments
    union all select storage_key from press_kit_images
    union all select thumb_storage_key from press_kit_images
    union all select storage_key from band_logos
    union all select thumb_storage_key from band_logos
  `);
  const trash = await client.query('select item_type, payload from trash_items');
  return new Set([
    ...direct.rows.map((row) => row.key),
    ...trash.rows.flatMap(storageKeysFromTrashPayload),
  ].filter((key) => typeof key === 'string' && key));
}

async function verifyDatabases(errors) {
  if (!process.env.SOURCE_DATABASE_URL && !process.env.TARGET_DATABASE_URL) {
    return { checked: false };
  }
  if (!process.env.SOURCE_DATABASE_URL || !process.env.TARGET_DATABASE_URL) {
    errors.push('Set both SOURCE_DATABASE_URL and TARGET_DATABASE_URL for database reconciliation, or neither to skip it.');
    return { checked: false };
  }
  const source = await databaseClient(process.env.SOURCE_DATABASE_URL);
  const target = await databaseClient(process.env.TARGET_DATABASE_URL);
  try {
    const sourceCounts = await tableCounts(source);
    const targetCounts = await tableCounts(target);
    const sourceMigrations = await migrationHashes(source);
    const targetMigrations = await migrationHashes(target);
    const sourceKeys = await referencedStorageKeys(source);
    const targetKeys = await referencedStorageKeys(target);
    for (const table of new Set([...Object.keys(sourceCounts), ...Object.keys(targetCounts)])) {
      if (sourceCounts[table] !== targetCounts[table]) {
        errors.push(`Row count mismatch for public.${table}: source=${sourceCounts[table] ?? 'missing'} target=${targetCounts[table] ?? 'missing'}`);
      }
    }
    if (JSON.stringify(sourceMigrations) !== JSON.stringify(targetMigrations)) {
      errors.push(`Drizzle migration hash mismatch: source=${sourceMigrations.length} rows target=${targetMigrations.length} rows`);
    }
    for (const key of sourceKeys) {
      if (!targetKeys.has(key)) errors.push(`Storage reference missing in target database: ${key}`);
    }
    for (const key of targetKeys) {
      if (!sourceKeys.has(key)) errors.push(`Unexpected storage reference in target database: ${key}`);
    }
    return {
      checked: true,
      tableCount: Object.keys(sourceCounts).length,
      migrationCount: sourceMigrations.length,
      referencedStorageKeys: sourceKeys.size,
      referencedKeys: [...sourceKeys].sort(),
    };
  } finally {
    await Promise.all([source.end(), target.end()]);
  }
}

async function verifyDatabaseOnly() {
  const errors = [];
  const database = await verifyDatabases(errors);
  if (!database.checked) errors.push('Database verification was skipped; set SOURCE_DATABASE_URL and TARGET_DATABASE_URL.');
  if (errors.length) {
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log(`Database reconciliation passed: ${database.tableCount} public tables, ${database.migrationCount} Drizzle migrations, ${database.referencedStorageKeys} referenced storage keys.`);
}

async function downloadNeonObject(client, bucket, key) {
  const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  return {
    body: await bufferFromS3Body(result.Body),
    contentType: result.ContentType ?? 'application/octet-stream',
    metadata: result.Metadata ?? {},
  };
}

function rollbackUserMetadata(metadata) {
  const userMetadata = {};
  for (const [key, value] of Object.entries(metadata ?? {})) {
    const lower = key.toLowerCase();
    if (lower.startsWith('user-') && lower.length > 5) userMetadata[lower.slice(5)] = value;
  }
  return Object.keys(userMetadata).length ? userMetadata : undefined;
}

async function uploadSupabaseObject(cfg, key, body, contentType, userMetadata) {
  const headers = {
    ...authHeaders(cfg),
    'content-type': contentType || 'application/octet-stream',
    'x-upsert': 'true',
  };
  if (userMetadata) headers['x-metadata'] = Buffer.from(JSON.stringify(userMetadata)).toString('base64');
  const response = await fetch(`${cfg.baseUrl}/storage/v1/object/${encodeURIComponent(cfg.bucket)}/${encodeKey(key)}`, {
    method: 'POST',
    headers,
    body,
  });
  await ensureOk(response, `upload rollback object ${key} to Supabase`);
  await response.arrayBuffer().catch(() => undefined);
}

function rollbackManifestPath(dir) {
  return path.join(dir, 'storage-rollback-manifest.json');
}

async function copyReverseObjects() {
  const supabase = sourceConfig();
  const neon = targetConfig();
  const client = neonClient(neon);
  const file = rollbackManifestPath(outDir);
  const manifest = readJson(file, { objects: {} });
  manifest.direction = 'neon-to-supabase-rollback';
  manifest.neonBucket = neon.bucket;
  manifest.supabaseBucket = supabase.bucket;
  manifest.objects ??= {};
  const keys = await listNeonObjects(client, neon.bucket);
  manifest.neonKeys = keys;
  manifest.updatedAt = new Date().toISOString();
  writeJson(file, manifest);
  let copied = 0;
  let skipped = 0;
  for (const key of keys) {
    const object = await downloadNeonObject(client, neon.bucket, key);
    const hash = sha256(object.body);
    const existing = await objectInfo(supabase, key);
    const existingSize = typeof existing?.size === 'number' ? existing.size : existing?.metadata?.size;
    const existingType = existing?.content_type ?? existing?.metadata?.mimetype;
    const prior = manifest.objects[key];
    let alreadyCopied = existingSize === object.body.length && existingType === object.contentType && prior?.sha256 === hash;
    if (alreadyCopied) {
      const existingBody = await downloadSupabaseObject(supabase, key);
      alreadyCopied = sha256(existingBody) === hash;
    }
    if (alreadyCopied) {
      skipped += 1;
    } else {
      await uploadSupabaseObject(supabase, key, object.body, object.contentType, rollbackUserMetadata(object.metadata));
      copied += 1;
    }
    manifest.objects[key] = {
      sizeBytes: object.body.length,
      contentType: object.contentType,
      sha256: hash,
      copiedAt: manifest.objects[key]?.copiedAt ?? new Date().toISOString(),
    };
    manifest.updatedAt = new Date().toISOString();
    writeJson(file, manifest);
  }
  console.log(`Rollback storage copy complete: ${copied} copied, ${skipped} already current, ${keys.length} Neon objects. Manifest: ${file}`);
}

async function verifyReverseObjects() {
  const supabase = sourceConfig();
  const file = rollbackManifestPath(outDir);
  const manifest = readJson(file);
  if (!manifest) throw new Error(`Missing ${file}; run copy-reverse first`);
  const errors = [];
  const expectedKeys = Array.isArray(manifest.neonKeys) ? manifest.neonKeys : null;
  if (!expectedKeys) errors.push('Rollback manifest does not record the Neon object list; rerun copy-reverse before verifying.');
  let verifiedBytes = 0;
  for (const key of expectedKeys ?? []) {
    const expected = manifest.objects?.[key];
    if (!expected) {
      errors.push(`Rollback copy incomplete: ${key} was present in Neon but has no copied-object manifest entry`);
      continue;
    }
    try {
      const body = await downloadSupabaseObject(supabase, key);
      const hash = sha256(body);
      if (body.length !== expected.sizeBytes) errors.push(`Rollback size mismatch for ${key}: expected ${expected.sizeBytes}, got ${body.length}`);
      if (hash !== expected.sha256) errors.push(`Rollback SHA-256 mismatch for ${key}`);
      verifiedBytes += body.length;
    } catch (err) {
      errors.push(`Rollback object missing or unreadable in Supabase: ${key}`);
    }
  }
  if (errors.length) {
    for (const error of errors.slice(0, 20)) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log(`Rollback storage verification passed: ${(expectedKeys ?? []).length} objects, ${verifiedBytes} bytes.`);
}

async function verifyObjects() {
  const inventory = loadInventory();
  const manifest = loadManifest();
  const target = targetConfig();
  const client = neonClient(target);
  const errors = [];
  const targetKeys = await listNeonObjects(client, target.bucket);
  const sourceKeys = inventory.objects.map((object) => object.key).sort();
  const missingObjects = sourceKeys.filter((key) => !targetKeys.includes(key));
  const extraObjects = targetKeys.filter((key) => !sourceKeys.includes(key));
  if (missingObjects.length) errors.push(`Missing destination objects: ${missingObjects.slice(0, 10).join(', ')}${missingObjects.length > 10 ? ` (+${missingObjects.length - 10} more)` : ''}`);
  if (extraObjects.length && process.env.ALLOW_EXTRA_DESTINATION_OBJECTS !== '1') {
    errors.push(`Unexpected destination objects: ${extraObjects.slice(0, 10).join(', ')}${extraObjects.length > 10 ? ` (+${extraObjects.length - 10} more)` : ''}`);
  }

  let verifiedBytes = 0;
  for (const object of inventory.objects) {
    const expected = manifest.objects[object.key];
    if (!expected) {
      errors.push(`No manifest entry for ${object.key}`);
      continue;
    }
    let result;
    try {
      result = await client.send(new GetObjectCommand({ Bucket: target.bucket, Key: object.key }));
    } catch (err) {
      if (isNotFound(err)) {
        errors.push(`Destination object missing during checksum verification: ${object.key}`);
        continue;
      }
      throw err;
    }
    const body = await bufferFromS3Body(result.Body);
    const actualHash = sha256(body);
    if (body.length !== expected.sizeBytes) errors.push(`Size mismatch for ${object.key}: expected ${expected.sizeBytes}, got ${body.length}`);
    if ((result.ContentType ?? 'application/octet-stream') !== expected.contentType) errors.push(`Content-Type mismatch for ${object.key}: expected ${expected.contentType}, got ${result.ContentType ?? 'application/octet-stream'}`);
    if (actualHash !== expected.sha256) errors.push(`SHA-256 mismatch for ${object.key}`);
    const actualMetadata = Object.fromEntries(Object.entries(result.Metadata ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
    for (const [key, value] of Object.entries(expected.metadata ?? {})) {
      if (actualMetadata[key.toLowerCase()] !== value) {
        errors.push(`Metadata mismatch for ${object.key}: expected x-amz-meta-${key}=${JSON.stringify(value)}, got ${JSON.stringify(actualMetadata[key.toLowerCase()])}`);
      }
    }
    expected.verifiedAt = new Date().toISOString();
    verifiedBytes += body.length;
  }

  const database = await verifyDatabases(errors);
  if (database.checked) {
    const copiedKeys = new Set(sourceKeys);
    for (const key of database.referencedKeys) {
      if (!copiedKeys.has(key)) errors.push(`Database references a storage key absent from the copied inventory: ${key}`);
    }
    database.unreferencedSourceObjects = sourceKeys.filter((key) => !database.referencedKeys.includes(key)).length;
  }
  const summary = {
    verifiedAt: new Date().toISOString(),
    sourceObjects: sourceKeys.length,
    destinationObjects: targetKeys.length,
    verifiedBytes,
    database,
    errors,
  };
  writeJson(path.join(outDir, 'verification-summary.json'), summary);
  saveManifest(manifest);
  if (errors.length) {
    console.error(`Verification failed with ${errors.length} error(s); see ${path.join(outDir, 'verification-summary.json')}`);
    for (const error of errors.slice(0, 20)) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log(`Verification passed: ${sourceKeys.length} objects, ${verifiedBytes} bytes, database reconciliation ${database.checked ? 'passed' : 'skipped'}.`);
}

try {
  if (command === 'inventory') await writeInventory();
  else if (command === 'copy') await copyObjects();
  else if (command === 'verify') await verifyObjects();
  else if (command === 'verify-db') await verifyDatabaseOnly();
  else if (command === 'copy-reverse') await copyReverseObjects();
  else if (command === 'verify-reverse') await verifyReverseObjects();
  else usage();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
